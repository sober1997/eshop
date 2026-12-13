import { AppError, NotFoundError } from '@packages/error-handler';
import {
  envelope,
  topics,
  type PaymentEventType,
  type PaymentFailed,
  type PaymentSucceeded,
} from '@packages/libs/events';
import { processOnce } from '@packages/libs/kafka';
import { outboxRecord } from '@packages/libs/kafka/outbox';
import prisma from '@packages/libs/prisma';
import type { Tx } from '@packages/libs/prisma/transaction';
import type { Logger } from 'pino';
import type { Intent, PaymentGateway, WebhookEvent } from './gateway';

export const SOURCE = 'payment-service';
// processed_events name for Stripe webhook deliveries.
export const WEBHOOK_CONSUMER = 'stripe-webhook';

// Statuses from which a payment can still succeed, fail or be cancelled.
const OPEN = ['requires_payment', 'failed'];

const paymentEvent = <T>(orderId: string, type: PaymentEventType, data: T) =>
  outboxRecord(SOURCE, topics.payments, orderId, envelope(type, data));

export type PaymentView = {
  orderId: string;
  paymentIntentId: string;
  clientSecret: string;
  amountCents: number;
  currency: string;
  status: string;
};

const view = (
  orderId: string,
  intent: Intent,
  status: string
): PaymentView => ({
  orderId,
  paymentIntentId: intent.id,
  clientSecret: intent.clientSecret,
  amountCents: intent.amountCents,
  currency: intent.currency,
  status,
});

const notPayable = (message: string, code: string) =>
  new AppError(message, 409, code);

// Starts (or resumes) paying for an order: returns the PaymentIntent the
// browser confirms with Stripe.js. One intent per order, however often
// this is called: the payments collection is unique on orderId, and the
// Stripe idempotency key is derived from the order, so even two requests
// racing (or a crash between Stripe and the insert) end with one intent.
export const startPayment = async (
  gateway: PaymentGateway,
  userId: string,
  orderId: string,
  now = new Date()
): Promise<{ created: boolean; payment: PaymentView }> => {
  const order = await prisma.orders.findUnique({
    where: { id: orderId },
    select: {
      userId: true,
      status: true,
      totalCents: true,
      currency: true,
      expiresAt: true,
    },
  });
  // Someone else's order is "not found", so ids cannot be probed.
  if (!order || order.userId !== userId)
    throw new NotFoundError('Order not found');
  if (order.status !== 'PENDING') {
    throw order.status === 'CANCELLED'
      ? notPayable('This order was cancelled', 'ORDER_NOT_PAYABLE')
      : notPayable('This order is already paid', 'ALREADY_PAID');
  }
  if (order.expiresAt <= now) {
    throw notPayable(
      'The payment window for this order has closed',
      'ORDER_NOT_PAYABLE'
    );
  }

  const existing = await prisma.payments.findUnique({ where: { orderId } });
  if (existing) {
    const intent = await gateway.retrieveIntent(existing.intentId);
    return { created: false, payment: view(orderId, intent, existing.status) };
  }

  const intent = await gateway.createIntent(
    {
      amountCents: order.totalCents,
      currency: order.currency,
      transferGroup: orderId,
      metadata: { orderId, userId },
    },
    `order-${orderId}-payment`
  );
  try {
    await prisma.payments.create({
      data: {
        orderId,
        userId,
        intentId: intent.id,
        amountCents: intent.amountCents,
        currency: intent.currency,
        status: 'requires_payment',
      },
    });
  } catch (error) {
    // A concurrent request inserted it first, with the same intent.
    if ((error as { code?: string }).code !== 'P2002') throw error;
    return {
      created: false,
      payment: view(orderId, intent, 'requires_payment'),
    };
  }
  return { created: true, payment: view(orderId, intent, 'requires_payment') };
};

// Applies one verified Stripe webhook event. Stripe delivers at least once
// and not necessarily in order, so:
// - the event id is recorded in the same transaction as the change
//   (a redelivered event changes nothing), and
// - each change is conditional on the payment still being open, so a late
//   "failed" cannot undo a "succeeded".
// Returns what happened, for the log.
export const applyWebhookEvent = async (
  event: WebhookEvent,
  logger: Logger
): Promise<string> => {
  const intent = event.intent;
  if (!intent) return 'ignored';
  const handle = handlers[event.type];
  if (!handle) return 'ignored';

  let outcome = 'duplicate';
  await processOnce(WEBHOOK_CONSUMER, event.id, async (tx) => {
    const payment = await tx.payments.findUnique({
      where: { intentId: intent.id },
    });
    if (!payment) {
      // Not ours: another integration on the same Stripe account.
      outcome = 'unknown-intent';
      logger.warn(
        { intentId: intent.id, eventId: event.id },
        'webhook for an unknown payment intent'
      );
      return;
    }
    outcome = await handle(tx, payment, intent);
  });
  return outcome;
};

type Payment = NonNullable<
  Awaited<ReturnType<typeof prisma.payments.findUnique>>
>;
type WebhookIntent = NonNullable<WebhookEvent['intent']>;

const handlers: Record<
  string,
  (tx: Tx, payment: Payment, intent: WebhookIntent) => Promise<string>
> = {
  'payment_intent.succeeded': async (tx, payment, intent) => {
    if (!intent.chargeId) throw new Error('succeeded intent has no charge');
    const paidAt = new Date();
    const { count } = await tx.payments.updateMany({
      where: { id: payment.id, status: { in: OPEN } },
      data: { status: 'succeeded', chargeId: intent.chargeId, paidAt },
    });
    if (count === 0) return 'stale';
    const data: PaymentSucceeded = {
      orderId: payment.orderId,
      userId: payment.userId,
      paymentIntentId: intent.id,
      chargeId: intent.chargeId,
      amountCents: intent.amountCents,
      currency: intent.currency,
      paidAt: paidAt.toISOString(),
    };
    await tx.outbox_events.create({
      data: paymentEvent(payment.orderId, 'PaymentSucceeded', data),
    });
    return 'succeeded';
  },

  'payment_intent.payment_failed': async (tx, payment, intent) => {
    const reason = intent.failureReason ?? 'Payment failed';
    const { count } = await tx.payments.updateMany({
      where: { id: payment.id, status: { in: OPEN } },
      data: { status: 'failed', failureReason: reason },
    });
    if (count === 0) return 'stale';
    const data: PaymentFailed = {
      orderId: payment.orderId,
      userId: payment.userId,
      paymentIntentId: intent.id,
      reason,
    };
    await tx.outbox_events.create({
      data: paymentEvent(payment.orderId, 'PaymentFailed', data),
    });
    return 'failed';
  },

  'payment_intent.canceled': async (tx, payment) => {
    const { count } = await tx.payments.updateMany({
      where: { id: payment.id, status: { in: OPEN } },
      data: { status: 'cancelled' },
    });
    return count === 0 ? 'stale' : 'cancelled';
  },
};

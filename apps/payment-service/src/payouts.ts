import type {
  OrderCancelled,
  OrderPaid,
  OrderPaymentRejected,
} from '@packages/libs/events';
import type { EventHandler } from '@packages/libs/kafka';
import prisma from '@packages/libs/prisma';
import { splitShare } from './fees';
import { PermanentPaymentError, type PaymentGateway } from './gateway';

export const CONSUMER = 'payments';

export type Accounts = {
  // The vendor's Stripe connected account, if they finished onboarding.
  connectedAccount(shopId: string): Promise<string | undefined>;
};

// Reacts to order events:
// - OrderPaid: pays each vendor their share (separate charges and
//   transfers: the customer is charged once by the platform, then one
//   transfer per vendor, funded from that charge).
// - OrderPaymentRejected: the order was cancelled while the customer paid;
//   refund the payment.
// - OrderCancelled: stop the order's unpaid PaymentIntent, so the customer
//   cannot pay for a cancelled order.
//
// Each Stripe call has an idempotency key derived from what it is for
// (transfer-<shopOrderId>, refund-<intentId>), and each result is written
// to the payment document, so a redelivered event neither pays a vendor
// twice nor refunds twice.
export const createPaymentHandlers = ({
  gateway,
  accounts,
  feeBps,
}: {
  gateway: PaymentGateway;
  accounts: Accounts;
  feeBps: number;
}): Record<string, EventHandler> => ({
  OrderPaid: async (event, { logger }) => {
    const order = event.data as OrderPaid;
    const payment = await prisma.payments.findUnique({
      where: { orderId: order.orderId },
    });
    if (!payment?.chargeId || payment.status !== 'succeeded') {
      // Paid by other means (e.g. seeded data): nothing to transfer.
      logger.warn(
        { orderId: order.orderId },
        'order paid without a Stripe charge; no transfers made'
      );
      return;
    }
    const done = new Set(payment.transfers.map((t) => t.shopOrderId));
    // Transfers are in the currency the charge settled in. If that differs
    // from the order's, each share is converted at the charge's own rate
    // (settled / charged), rounded down: the platform absorbs the
    // fraction of a cent rather than over-paying.
    const settled = await gateway.settlement(payment.chargeId);
    const toSettled = (cents: number) =>
      settled.currency === payment.currency
        ? cents
        : Math.floor((cents * settled.amountCents) / payment.amountCents);

    for (const share of order.shopOrders) {
      if (done.has(share.shopOrderId)) continue;
      const { feeCents, amountCents } = splitShare(share.totalCents, feeBps);
      const destination = await accounts.connectedAccount(share.shopId);
      const base = {
        shopOrderId: share.shopOrderId,
        shopId: share.shopId,
        amountCents,
        feeCents,
        destination,
        transferCurrency: settled.currency,
        transferAmountCents: toSettled(amountCents),
        at: new Date(),
      };

      let record;
      if (!destination) {
        // The platform holds the money until the vendor onboards.
        record = {
          ...base,
          status: 'skipped',
          reason: 'Vendor has no connected Stripe account',
        };
      } else if (base.transferAmountCents === 0) {
        record = { ...base, status: 'skipped', reason: 'Nothing to transfer' };
      } else {
        try {
          const transfer = await gateway.transfer(
            {
              amountCents: base.transferAmountCents,
              currency: settled.currency,
              destination,
              sourceChargeId: payment.chargeId,
              transferGroup: order.orderId,
              metadata: {
                orderId: order.orderId,
                shopOrderId: share.shopOrderId,
              },
            },
            `transfer-${share.shopOrderId}`
          );
          record = { ...base, status: 'paid', transferId: transfer.id };
        } catch (error) {
          // Retrying cannot fix a refused transfer (say, the vendor's
          // account cannot receive transfers yet): record it for an
          // operator and pay the other vendors. Anything else is thrown,
          // so the event is retried.
          if (!(error instanceof PermanentPaymentError)) throw error;
          record = { ...base, status: 'failed', reason: error.message };
        }
      }
      await prisma.payments.update({
        where: { id: payment.id },
        data: { transfers: { push: record } },
      });
      logger.info(
        {
          orderId: order.orderId,
          shopOrderId: share.shopOrderId,
          status: record.status,
          amountCents,
          feeCents,
        },
        'vendor transfer'
      );
    }
  },

  OrderPaymentRejected: async (event, { logger }) => {
    const { orderId, paymentIntentId } = event.data as OrderPaymentRejected;
    const payment = await prisma.payments.findUnique({ where: { orderId } });
    if (!payment || payment.status === 'refunded') return;
    const refund = await gateway.refund(
      paymentIntentId,
      `refund-${paymentIntentId}`
    );
    await prisma.payments.update({
      where: { id: payment.id },
      data: { status: 'refunded', refundId: refund.id },
    });
    logger.info({ orderId, refundId: refund.id }, 'payment refunded');
  },

  OrderCancelled: async (event, { logger }) => {
    const { orderId } = event.data as OrderCancelled;
    const payment = await prisma.payments.findUnique({ where: { orderId } });
    if (!payment || !['requires_payment', 'failed'].includes(payment.status))
      return;
    // False when the customer paid meanwhile: the succeeded webhook then
    // leads to OrderPaymentRejected and a refund.
    if (await gateway.cancelIntent(payment.intentId)) {
      await prisma.payments.updateMany({
        where: {
          id: payment.id,
          status: { in: ['requires_payment', 'failed'] },
        },
        data: { status: 'cancelled' },
      });
      logger.info({ orderId }, 'payment intent cancelled');
    }
  },
});

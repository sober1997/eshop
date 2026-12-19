import express, { type Request } from 'express';
import { z } from 'zod';
import { AppError, NotFoundError } from '@packages/error-handler';
import prisma from '@packages/libs/prisma';
import redis from '@packages/libs/redis';
import { buildOpenApi, createApi, serveDocs } from '@packages/libs/service/api';
import { createServiceApp, finishServiceApp } from '@packages/libs/service/app';
import { dataOf } from '@packages/libs/service/openapi-schemas';
import { idempotent } from '@packages/middleware/idempotency';
import { asyncHandler } from '@packages/utils/async-handler';
import type { PaymentGateway } from './gateway';
import { applyWebhookEvent, startPayment } from './payments.service';

type Authed = Request & {
  auth: { sub: string };
  role: 'customer' | 'seller' | 'admin';
};

const objectId = z.string().regex(/^[a-f0-9]{24}$/, 'Invalid id');

const paymentDoc = z.object({
  orderId: z.string(),
  paymentIntentId: z.string(),
  clientSecret: z
    .string()
    .meta({ description: 'Confirm the payment in the browser with Stripe.js' }),
  amountCents: z.number().int(),
  currency: z.string(),
  status: z.string(),
});

const transferDoc = z.object({
  shopOrderId: z.string(),
  shopId: z.string(),
  amountCents: z.number().int(),
  feeCents: z.number().int(),
  status: z.enum(['paid', 'skipped', 'failed']),
  transferId: z.string().nullable().optional(),
  reason: z.string().nullable().optional(),
});

const paymentStatusDoc = z.object({
  orderId: z.string(),
  status: z.string(),
  amountCents: z.number().int(),
  currency: z.string(),
  failureReason: z.string().nullable().optional(),
  paidAt: z.string().nullable().optional(),
  transfers: z.array(transferDoc),
});

const unavailable = () =>
  new AppError('Payments are not configured', 503, 'PAYMENTS_UNAVAILABLE');

// Builds the HTTP app; main.ts starts it and the tests drive it directly.
// `gateway` is undefined when no Stripe key is configured: the service
// still starts (and its consumers run), and payment requests get 503.
export const createPaymentApp = ({
  corsOrigins,
  gateway,
}: {
  corsOrigins: string[];
  gateway?: PaymentGateway;
}) => {
  const { app, logger, registry } = createServiceApp({
    service: 'payment-service',
    corsOrigins,
    // The webhook needs the raw bytes to check Stripe's signature, so the
    // JSON parser is added below, after the webhook route.
    parseBody: false,
    readinessChecks: {
      mongodb: () => prisma.$runCommandRaw({ ping: 1 }),
      redis: () => redis.ping(),
    },
  });

  // Stripe -> us. Not in the OpenAPI document: only Stripe calls it, and
  // only a request signed with the webhook secret is accepted.
  app.post(
    '/api/v1/payments/webhooks/stripe',
    express.raw({ type: 'application/json', limit: '512kb' }),
    asyncHandler(async (req, res) => {
      if (!gateway) throw unavailable();
      const signature = req.get('stripe-signature');
      let event;
      try {
        if (!signature || !Buffer.isBuffer(req.body)) throw new Error();
        event = gateway.verifyWebhook(req.body, signature);
      } catch {
        throw new AppError(
          'Invalid webhook signature',
          400,
          'INVALID_SIGNATURE'
        );
      }
      // An error here answers 500, and Stripe redelivers the event later.
      const outcome = await applyWebhookEvent(event, req.log);
      req.log.info(
        { eventId: event.id, type: event.type, outcome },
        'stripe webhook'
      );
      res.json({ received: true });
    })
  );

  app.use(express.json({ limit: '100kb' }));

  const router = express.Router();
  const api = createApi(router);
  api.route({
    method: 'post',
    path: '/payments',
    tags: ['Payments'],
    summary: 'Start paying for an order',
    description:
      'Returns the Stripe PaymentIntent for the order (creating it the first time) for ' +
      'the browser to confirm with Stripe.js. The platform charges the customer once; ' +
      "after payment each vendor's share, less the platform fee, is transferred to " +
      'their connected account. An order has one PaymentIntent however often this is ' +
      'called. The order becomes PAID when Stripe confirms the payment (webhook).',
    auth: ['customer'],
    headers: {
      'Idempotency-Key': {
        description: 'A UUID generated once per payment attempt',
        required: true,
      },
    },
    before: [
      idempotent({
        redis,
        scope: 'payment',
        principal: (req) => (req as Authed).auth.sub,
        logger,
      }),
    ],
    body: z.object({ orderId: objectId }),
    responses: {
      201: { description: 'Payment started', schema: dataOf(paymentDoc) },
      200: {
        description: 'The order already has a payment; here it is',
        schema: dataOf(paymentDoc),
      },
      404: { description: 'No such order' },
      409: { description: 'The order is paid, cancelled or expired' },
      503: { description: 'Payments are not configured' },
    },
    handler: asyncHandler(async (req, res) => {
      if (!gateway) throw unavailable();
      const { created, payment } = await startPayment(
        gateway,
        (req as Authed).auth.sub,
        req.body.orderId
      );
      res.status(created ? 201 : 200).json({ data: payment });
    }),
  });
  api.route({
    method: 'get',
    path: '/payments/:orderId',
    tags: ['Payments'],
    summary: "An order's payment and vendor transfers",
    auth: ['customer', 'admin'],
    params: z.object({ orderId: objectId }),
    responses: {
      200: { description: 'The payment', schema: dataOf(paymentStatusDoc) },
      404: { description: 'The order has no payment' },
    },
    handler: asyncHandler(async (req, res) => {
      const authed = req as Authed;
      const payment = await prisma.payments.findUnique({
        where: { orderId: req.params.orderId },
      });
      if (
        !payment ||
        (authed.role !== 'admin' && payment.userId !== authed.auth.sub)
      ) {
        throw new NotFoundError('Payment not found');
      }
      res.json({
        data: {
          orderId: payment.orderId,
          status: payment.status,
          amountCents: payment.amountCents,
          currency: payment.currency,
          failureReason: payment.failureReason,
          paidAt: payment.paidAt?.toISOString() ?? null,
          transfers: payment.transfers.map((t) => ({
            shopOrderId: t.shopOrderId,
            shopId: t.shopId,
            amountCents: t.amountCents,
            feeCents: t.feeCents,
            status: t.status as 'paid' | 'skipped' | 'failed',
            transferId: t.transferId,
            reason: t.reason,
          })),
        },
      });
    }),
  });

  serveDocs(
    app,
    buildOpenApi(api, {
      title: 'eshop payment API',
      version: '1.0.0',
      description:
        'Stripe Connect payments: one charge per order, transfers to each vendor.',
      basePath: '/api/v1',
      tags: [{ name: 'Payments' }],
    })
  );
  app.use('/api/v1', router);
  finishServiceApp(app);
  return { app, logger, registry };
};

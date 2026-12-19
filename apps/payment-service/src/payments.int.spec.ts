import { ObjectId, type Db, type MongoClient } from 'mongodb';
import pino from 'pino';
import Stripe from 'stripe';
import request from 'supertest';
import {
  connectMongo,
  migrate,
  mongoUrl,
  startMongo,
  startRedis,
  type StartedMongoDBContainer,
  type StartedRedisContainer,
} from '@packages/testing/containers';
import * as fixtures from '@packages/testing/fixtures';
import type { EventEnvelope } from '@packages/libs/events';
import type { HandlerContext } from '@packages/libs/kafka';
import type { Intent, PaymentGateway } from './gateway';

// The payment flow against a real MongoDB replica set and Redis. Stripe's
// API is faked (no network), but webhook signatures are checked by the
// real Stripe library, with payloads signed the way Stripe signs them.

const WEBHOOK_SECRET = 'whsec_test_secret';
const stripe = new Stripe('sk_test_unused');

let mongo: StartedMongoDBContainer;
let redisContainer: StartedRedisContainer;
let client: MongoClient;
let db: Db;
let gatewayModule: typeof import('./gateway');
let createPaymentApp: typeof import('./app').createPaymentApp;
let createPaymentHandlers: typeof import('./payouts').createPaymentHandlers;
let prisma: typeof import('@packages/libs/prisma').default;
let redis: typeof import('@packages/libs/redis').default;

// An in-memory Stripe: records calls and answers like Stripe does for a
// repeated idempotency key (the first result again).
const fakeStripe = () => {
  const byKey = new Map<string, unknown>();
  const intents = new Map<string, Intent>();
  const calls: { method: string; key?: string; input?: unknown }[] = [];
  let failTransfersTo: string | undefined;
  // The platform's settlement currency and the rate it converts at.
  let settleAs = { currency: 'usd', rate: 1 };
  const once = <T>(key: string, make: () => T): T => {
    if (!byKey.has(key)) byKey.set(key, make());
    return byKey.get(key) as T;
  };
  const verifier = gatewayModule.createStripeGateway({
    secretKey: 'sk_test_unused',
    webhookSecret: WEBHOOK_SECRET,
  });
  const gateway: PaymentGateway = {
    async createIntent(input, key) {
      calls.push({ method: 'createIntent', key, input });
      return once(key, () => {
        const id = `pi_${new ObjectId()}`;
        const intent = {
          id,
          clientSecret: `${id}_secret`,
          status: 'requires_payment_method',
          amountCents: input.amountCents,
          currency: input.currency,
        };
        intents.set(id, intent);
        return intent;
      });
    },
    async retrieveIntent(id) {
      calls.push({ method: 'retrieveIntent', input: id });
      const intent = intents.get(id);
      if (!intent) throw new Error('no such intent');
      return intent;
    },
    async cancelIntent(id) {
      calls.push({ method: 'cancelIntent', input: id });
      return intents.get(id)?.status !== 'succeeded';
    },
    async refund(intentId, key) {
      calls.push({ method: 'refund', key, input: intentId });
      return once(key, () => ({ id: `re_${new ObjectId()}` }));
    },
    async settlement(chargeId) {
      calls.push({ method: 'settlement', input: chargeId });
      const intent = intents.get(chargeId.replace(/^ch_/, ''));
      if (!intent) throw new Error('no such charge');
      return {
        currency: settleAs.currency,
        amountCents: Math.round(intent.amountCents * settleAs.rate),
      };
    },
    async transfer(input, key) {
      calls.push({ method: 'transfer', key, input });
      if (input.destination === failTransfersTo) {
        throw new gatewayModule.PermanentPaymentError(
          'Destination cannot receive transfers'
        );
      }
      return once(key, () => ({ id: `tr_${new ObjectId()}` }));
    },
    verifyWebhook: verifier.verifyWebhook,
  };
  return {
    gateway,
    calls,
    intents,
    count: (method: string) => calls.filter((c) => c.method === method).length,
    failTransfersTo: (account: string) => {
      failTransfersTo = account;
    },
    settleAs: (currency: string, rate: number) => {
      settleAs = { currency, rate };
    },
  };
};

beforeAll(async () => {
  [mongo, redisContainer] = await Promise.all([startMongo(), startRedis()]);
  process.env.DATABASE_URL = mongoUrl(mongo, 'eshop_test');
  process.env.REDIS_DATABASE_URI = redisContainer.getConnectionUrl();
  process.env.ACCESS_TOKEN_SECRET = 'test-access-secret-at-least-32-characters';
  process.env.REFRESH_TOKEN_SECRET =
    'test-refresh-secret-at-least-32-characters';
  process.env.LOG_LEVEL = 'silent';

  ({ client, db } = await connectMongo(process.env.DATABASE_URL));
  await migrate(db);

  gatewayModule = await import('./gateway');
  ({ createPaymentApp } = await import('./app'));
  ({ createPaymentHandlers } = await import('./payouts'));
  prisma = (await import('@packages/libs/prisma')).default;
  redis = (await import('@packages/libs/redis')).default;
}, 180_000);

afterAll(async () => {
  await prisma?.$disconnect();
  redis?.disconnect();
  await client?.close();
  await Promise.all([mongo?.stop(), redisContainer?.stop()]);
});

const tokenFor = async (userId: string) => {
  const { signAccessToken, newSessionId } = await import(
    '@packages/libs/auth/tokens'
  );
  return signAccessToken({
    sub: userId,
    role: 'customer',
    sid: newSessionId(),
  });
};

const setup = async () => {
  const fake = fakeStripe();
  const { app } = createPaymentApp({ corsOrigins: [], gateway: fake.gateway });
  const [userId] = await fixtures.createCustomers(db, 1);
  const token = await tokenFor(userId);
  return { fake, app, userId, token };
};

const pay = (
  app: Parameters<typeof request>[0],
  token: string,
  orderId: string,
  key = `pay-${orderId}`
) =>
  request(app)
    .post('/api/v1/payments')
    .set('Authorization', `Bearer ${token}`)
    .set('Idempotency-Key', key)
    .send({ orderId });

// A webhook delivery signed with the webhook secret, as Stripe sends it.
const deliver = (
  app: Parameters<typeof request>[0],
  type: string,
  intent: Intent,
  {
    eventId = `evt_${new ObjectId()}`,
    secret = WEBHOOK_SECRET,
    failure,
  }: { eventId?: string; secret?: string; failure?: string } = {}
) => {
  const payload = JSON.stringify({
    id: eventId,
    object: 'event',
    type,
    data: {
      object: {
        id: intent.id,
        object: 'payment_intent',
        amount: intent.amountCents,
        currency: intent.currency,
        client_secret: intent.clientSecret,
        status:
          type === 'payment_intent.succeeded'
            ? 'succeeded'
            : 'requires_payment_method',
        latest_charge:
          type === 'payment_intent.succeeded' ? `ch_${intent.id}` : null,
        metadata: {},
        last_payment_error: failure ? { message: failure } : null,
      },
    },
  });
  const signature = stripe.webhooks.generateTestHeaderString({
    payload,
    secret,
  });
  return request(app)
    .post('/api/v1/payments/webhooks/stripe')
    .set('Content-Type', 'application/json')
    .set('Stripe-Signature', signature)
    .send(payload);
};

const outboxFor = (orderId: string, type: string) =>
  db
    .collection('outbox_events')
    .find({ key: orderId, type, source: 'payment-service' })
    .toArray();

const paymentOf = (orderId: string) =>
  db.collection('payments').findOne({ orderId: new ObjectId(orderId) });

const ctx = {
  topic: 'order-events',
  partition: 0,
  offset: '0',
  key: undefined,
  logger: pino({ level: 'silent' }),
} satisfies HandlerContext;

const event = <T>(type: string, data: T): EventEnvelope<T> => ({
  id: new ObjectId().toString(),
  type: type as EventEnvelope['type'],
  version: 1,
  occurredAt: new Date().toISOString(),
  data,
});

describe('starting a payment', () => {
  it('creates one PaymentIntent per order, however often it is asked', async () => {
    const { fake, app, userId, token } = await setup();
    const shopId = await fixtures.createShop(db);
    const order = await fixtures.createOrder(db, {
      userId,
      shops: [{ shopId, totalCents: 4_200 }],
    });

    // Different idempotency keys, racing: still one intent and one row.
    const responses = await Promise.all(
      [1, 2, 3, 4, 5].map((i) =>
        pay(app, token, order.orderId, `k${i}-${order.orderId}`)
      )
    );
    expect(responses.map((r) => r.status).sort()).toEqual(
      expect.arrayContaining([201])
    );
    for (const r of responses) expect([200, 201]).toContain(r.status);
    const intentIds = new Set(
      responses.map((r) => r.body.data.paymentIntentId)
    );
    expect(intentIds.size).toBe(1);
    expect(responses[0].body.data).toMatchObject({
      orderId: order.orderId,
      amountCents: 4_200,
      currency: 'usd',
    });
    expect(
      await db
        .collection('payments')
        .countDocuments({ orderId: new ObjectId(order.orderId) })
    ).toBe(1);
    // Every createIntent call used the same Stripe idempotency key.
    const keys = new Set(
      fake.calls.filter((c) => c.method === 'createIntent').map((c) => c.key)
    );
    expect(keys).toEqual(new Set([`order-${order.orderId}-payment`]));
  });

  it("refuses someone else's, cancelled and expired orders", async () => {
    const { app, userId, token } = await setup();
    const [otherUser] = await fixtures.createCustomers(db, 1);
    const shopId = await fixtures.createShop(db);
    const shops = [{ shopId, totalCents: 1_000 }];
    const others = await fixtures.createOrder(db, { userId: otherUser, shops });
    expect((await pay(app, token, others.orderId)).status).toBe(404);

    const cancelled = await fixtures.createOrder(db, {
      userId,
      shops,
      status: 'CANCELLED',
    });
    const expired = await fixtures.createOrder(db, {
      userId,
      shops,
      expiresAt: new Date(Date.now() - 1000),
    });
    const r1 = await pay(app, token, cancelled.orderId);
    const r2 = await pay(app, token, expired.orderId);
    expect([r1.status, r1.body.error.code]).toEqual([409, 'ORDER_NOT_PAYABLE']);
    expect([r2.status, r2.body.error.code]).toEqual([409, 'ORDER_NOT_PAYABLE']);
  });
});

describe('Stripe webhooks', () => {
  it('rejects a payload not signed with the webhook secret', async () => {
    const { app } = await setup();
    const intent = {
      id: 'pi_forged',
      clientSecret: 'x',
      status: 'succeeded',
      amountCents: 1,
      currency: 'usd',
    };
    const forged = await deliver(app, 'payment_intent.succeeded', intent, {
      secret: 'whsec_attacker',
    });
    expect([forged.status, forged.body.error.code]).toEqual([
      400,
      'INVALID_SIGNATURE',
    ]);
    const unsigned = await request(app)
      .post('/api/v1/payments/webhooks/stripe')
      .set('Content-Type', 'application/json')
      .send('{}');
    expect(unsigned.status).toBe(400);
  });

  it('records a success once, even when Stripe redelivers it', async () => {
    const { fake, app, userId, token } = await setup();
    const shopId = await fixtures.createShop(db);
    const order = await fixtures.createOrder(db, {
      userId,
      shops: [{ shopId, totalCents: 2_500 }],
    });
    const started = await pay(app, token, order.orderId);
    const intent = fake.intents.get(started.body.data.paymentIntentId)!;

    const eventId = `evt_${new ObjectId()}`;
    const first = await deliver(app, 'payment_intent.succeeded', intent, {
      eventId,
    });
    const again = await deliver(app, 'payment_intent.succeeded', intent, {
      eventId,
    });
    expect([first.status, again.status]).toEqual([200, 200]);

    const payment = await paymentOf(order.orderId);
    expect(payment).toMatchObject({
      status: 'succeeded',
      chargeId: `ch_${intent.id}`,
    });
    const events = await outboxFor(order.orderId, 'PaymentSucceeded');
    expect(events).toHaveLength(1);
    expect(events[0].payload.data).toMatchObject({
      orderId: order.orderId,
      paymentIntentId: intent.id,
      amountCents: 2_500,
    });

    // A late, out-of-order failure cannot undo the success.
    const late = await deliver(app, 'payment_intent.payment_failed', intent, {
      failure: 'card declined',
    });
    expect(late.status).toBe(200);
    expect((await paymentOf(order.orderId))?.status).toBe('succeeded');
    expect(await outboxFor(order.orderId, 'PaymentFailed')).toHaveLength(0);
  });

  it('keeps a failed payment open so the customer can try again', async () => {
    const { fake, app, userId, token } = await setup();
    const shopId = await fixtures.createShop(db);
    const order = await fixtures.createOrder(db, {
      userId,
      shops: [{ shopId, totalCents: 900 }],
    });
    const started = await pay(app, token, order.orderId);
    const intent = fake.intents.get(started.body.data.paymentIntentId)!;

    await deliver(app, 'payment_intent.payment_failed', intent, {
      failure: 'Your card was declined.',
    });
    expect(await paymentOf(order.orderId)).toMatchObject({
      status: 'failed',
      failureReason: 'Your card was declined.',
    });
    expect(await outboxFor(order.orderId, 'PaymentFailed')).toHaveLength(1);

    await deliver(app, 'payment_intent.succeeded', intent);
    expect((await paymentOf(order.orderId))?.status).toBe('succeeded');
  });
});

describe('after the order is paid', () => {
  const paidOrder = async (shopCount: number) => {
    const { fake, app, userId, token } = await setup();
    const shops = [];
    for (let i = 0; i < shopCount; i++) {
      shops.push({
        shopId: await fixtures.createShop(db),
        totalCents: 1_000 * (i + 1) + 5,
      });
    }
    const order = await fixtures.createOrder(db, { userId, shops });
    const started = await pay(app, token, order.orderId);
    const intent = fake.intents.get(started.body.data.paymentIntentId)!;
    await deliver(app, 'payment_intent.succeeded', intent);
    return { fake, order, intent };
  };

  const connect = async (shopId: string, account: string) => {
    const shop = await db
      .collection('shops')
      .findOne({ _id: new ObjectId(shopId) });
    await db
      .collection('sellers')
      .updateOne({ _id: shop?.sellerId }, { $set: { stripeId: account } });
  };

  it("transfers each vendor's share less the platform fee, once", async () => {
    const { fake, order } = await paidOrder(3);
    const [a, b, c] = order.shopOrders;
    await connect(a.shopId, 'acct_a');
    await connect(b.shopId, 'acct_b');
    // Shop c never connected a Stripe account.

    const handlers = createPaymentHandlers({
      gateway: fake.gateway,
      feeBps: 1_000,
      accounts: {
        connectedAccount: async (shopId) =>
          (
            await prisma.shops.findUnique({
              where: { id: shopId },
              select: { sellers: { select: { stripeId: true } } },
            })
          )?.sellers.stripeId ?? undefined,
      },
    });
    const paid = event('OrderPaid', {
      orderId: order.orderId,
      shopOrders: order.shopOrders,
    });
    await handlers.OrderPaid(paid, ctx);
    await handlers.OrderPaid(paid, ctx); // redelivered

    const transfers = (await paymentOf(order.orderId))?.transfers;
    expect(transfers).toHaveLength(3);
    // 1,005 cents at 10%: fee 101 (rounded), vendor 904.
    expect(transfers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          shopId: new ObjectId(a.shopId),
          status: 'paid',
          amountCents: 904,
          feeCents: 101,
          destination: 'acct_a',
        }),
        expect.objectContaining({
          shopId: new ObjectId(b.shopId),
          status: 'paid',
          amountCents: 1_804,
          feeCents: 201,
        }),
        expect.objectContaining({
          shopId: new ObjectId(c.shopId),
          status: 'skipped',
        }),
      ])
    );
    // Two Stripe transfers, each funded from the order's charge.
    const calls = fake.calls.filter((x) => x.method === 'transfer');
    expect(calls).toHaveLength(2);
    expect(calls[0].input).toMatchObject({
      sourceChargeId: `ch_${(await paymentOf(order.orderId))?.intentId}`,
      transferGroup: order.orderId,
    });
  });

  it('transfers in the currency the charge settled in', async () => {
    const { fake, order } = await paidOrder(2);
    // A CAD platform charging USD: the charge settles in CAD.
    fake.settleAs('cad', 1.37);
    const handlers = createPaymentHandlers({
      gateway: fake.gateway,
      feeBps: 1_000,
      accounts: { connectedAccount: async () => 'acct_cad' },
    });
    await handlers.OrderPaid(
      event('OrderPaid', {
        orderId: order.orderId,
        shopOrders: order.shopOrders,
      }),
      ctx
    );
    const transfers = (await paymentOf(order.orderId))?.transfers ?? [];
    // Shares 1,005 and 2,005 USD cents; vendors get 904 and 1,804 USD
    // cents, sent as CAD at the charge's rate, rounded down.
    expect(
      transfers.map((t) => [
        t.amountCents,
        t.transferCurrency,
        t.transferAmountCents,
      ])
    ).toEqual([
      [904, 'cad', 1_238],
      [1_804, 'cad', 2_471],
    ]);
    const sent = fake.calls.filter((c) => c.method === 'transfer');
    expect(sent.map((c) => (c.input as { currency: string }).currency)).toEqual(
      ['cad', 'cad']
    );
  });

  it('records a refused transfer and still pays the other vendors', async () => {
    const { fake, order } = await paidOrder(2);
    const [a, b] = order.shopOrders;
    await connect(a.shopId, 'acct_restricted');
    await connect(b.shopId, 'acct_ok');
    fake.failTransfersTo('acct_restricted');
    const handlers = createPaymentHandlers({
      gateway: fake.gateway,
      feeBps: 500,
      accounts: {
        connectedAccount: async (shopId) =>
          shopId === a.shopId ? 'acct_restricted' : 'acct_ok',
      },
    });
    await handlers.OrderPaid(
      event('OrderPaid', {
        orderId: order.orderId,
        shopOrders: order.shopOrders,
      }),
      ctx
    );
    const transfers = (await paymentOf(order.orderId))?.transfers ?? [];
    expect(transfers.map((t) => t.status).sort()).toEqual(['failed', 'paid']);
    expect(transfers.find((t) => t.status === 'failed')?.reason).toMatch(
      /cannot receive/
    );
  });

  it('refunds a payment the order rejected, once', async () => {
    const { fake, order, intent } = await paidOrder(1);
    const handlers = createPaymentHandlers({
      gateway: fake.gateway,
      feeBps: 1_000,
      accounts: { connectedAccount: async () => undefined },
    });
    const rejected = event('OrderPaymentRejected', {
      orderId: order.orderId,
      paymentIntentId: intent.id,
    });
    await handlers.OrderPaymentRejected(rejected, ctx);
    await handlers.OrderPaymentRejected(rejected, ctx);

    expect(await paymentOf(order.orderId)).toMatchObject({
      status: 'refunded',
    });
    expect(fake.count('refund')).toBe(1);
  });

  it('cancels the intent of an order cancelled before payment', async () => {
    const { fake, app, userId, token } = await setup();
    const shopId = await fixtures.createShop(db);
    const order = await fixtures.createOrder(db, {
      userId,
      shops: [{ shopId, totalCents: 700 }],
    });
    await pay(app, token, order.orderId);
    const handlers = createPaymentHandlers({
      gateway: fake.gateway,
      feeBps: 1_000,
      accounts: { connectedAccount: async () => undefined },
    });
    await handlers.OrderCancelled(
      event('OrderCancelled', { orderId: order.orderId }),
      ctx
    );
    expect((await paymentOf(order.orderId))?.status).toBe('cancelled');
    expect(fake.count('cancelIntent')).toBe(1);
  });
});

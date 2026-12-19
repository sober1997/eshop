import pino from 'pino';
import { envelope, type OrderPlaced } from '@packages/libs/events';
import type { Email } from '@packages/libs/mail';
import { createNotificationHandlers, type Directory } from './handlers';
import { money, orderRef } from './templates';

const ctx = {
  topic: 'order-events',
  partition: 0,
  offset: '0',
  key: undefined,
  logger: pino({ level: 'silent' }),
};
const links = {
  storefrontUrl: 'http://shop.test',
  sellerUrl: 'http://seller.test',
};

const directory: Directory = {
  customer: async (id) =>
    id === 'ghost' ? undefined : { email: `${id}@mail.test`, name: 'Ada' },
  shop: async (id) => ({
    email: `seller-${id}@mail.test`,
    name: 'Sam',
    shopName: `<Shop ${id}>`,
  }),
};

// `done` is the dedupe store; pass one in to share it between runs.
const setup = (failFor?: string, done = new Set<string>()) => {
  const sent: Email[] = [];
  const handlers = createNotificationHandlers({
    directory,
    links,
    mailer: {
      send: async (email) => {
        if (email.to === failFor) throw new Error('smtp down');
        sent.push(email);
      },
    },
    // In-memory stand-in for processOnceAfter.
    once: async (key, send) => {
      if (done.has(key)) return false;
      await send();
      done.add(key);
      return true;
    },
  });
  return { handlers, sent, done };
};

const placed: OrderPlaced = {
  orderId: '665f00000000000000abcdef',
  userId: 'u1',
  totalCents: 4550,
  currency: 'usd',
  expiresAt: '2026-12-12T10:30:00.000Z',
  shopOrders: [
    { shopOrderId: 'so1', shopId: 'A', totalCents: 3000 },
    { shopOrderId: 'so2', shopId: 'B', totalCents: 1550 },
  ],
  lines: [
    {
      productId: 'p1',
      shopId: 'A',
      title: 'Rain <Jacket>',
      category: 'Fashion',
      quantity: 2,
      totalCents: 3000,
    },
    {
      productId: 'p2',
      shopId: 'B',
      title: 'Kettle',
      category: 'Home',
      quantity: 1,
      totalCents: 1550,
    },
  ],
};

describe('notification handlers', () => {
  it('emails the customer and each vendor, each vendor about its own items only', async () => {
    const { handlers, sent } = setup();
    await handlers.OrderPlaced(envelope('OrderPlaced', placed), ctx);

    expect(sent.map((e) => e.to)).toEqual([
      'u1@mail.test',
      'seller-A@mail.test',
      'seller-B@mail.test',
    ]);
    const [customer, vendorA] = sent;
    expect(customer.subject).toBe(
      `Order ${orderRef(placed.orderId)} received: please complete payment`
    );
    expect(customer.text).toContain('$45.50');
    expect(vendorA.text).toContain('Rain <Jacket>');
    expect(vendorA.text).not.toContain('Kettle');
    // Vendor-written text is escaped in HTML.
    expect(vendorA.html).toContain('Rain &lt;Jacket&gt;');
    expect(vendorA.html).not.toContain('<Jacket>');
  });

  it('sends nothing twice when an event is redelivered', async () => {
    const { handlers, sent } = setup();
    const event = envelope('OrderPlaced', placed);
    await handlers.OrderPlaced(event, ctx);
    await handlers.OrderPlaced(event, ctx);
    expect(sent).toHaveLength(3);
  });

  it('on retry after a failure, sends only the emails still missing', async () => {
    const event = envelope('OrderPlaced', placed);
    const first = setup('seller-B@mail.test');
    await expect(first.handlers.OrderPlaced(event, ctx)).rejects.toThrow(
      'smtp down'
    );
    expect(first.sent.map((e) => e.to)).toEqual([
      'u1@mail.test',
      'seller-A@mail.test',
    ]);

    // The consumer retries the event with the same dedupe records.
    const retry = setup(undefined, first.done);
    await retry.handlers.OrderPlaced(event, ctx);
    expect(retry.sent.map((e) => e.to)).toEqual(['seller-B@mail.test']);
  });

  it('handles events written before order lines had titles', async () => {
    const { handlers, sent } = setup();
    const old = {
      ...placed,
      lines: placed.lines.map(({ title: _title, ...line }) => line),
    };
    await handlers.OrderPlaced(envelope('OrderPlaced', old), ctx);
    expect(sent).toHaveLength(3);
    expect(sent[0].text).toContain('2 x Item');
  });

  it('skips recipients that no longer exist', async () => {
    const { handlers, sent } = setup();
    await handlers.OrderCancelled(
      envelope('OrderCancelled', {
        orderId: 'o',
        userId: 'ghost',
        reason: 'x',
        by: 'admin',
        lines: [],
      }),
      ctx
    );
    expect(sent).toEqual([]);
  });

  it('tells the customer when a shop ships or delivers, not on other changes', async () => {
    const { handlers, sent } = setup();
    const change = (to: string) =>
      envelope('ShopOrderStatusChanged', {
        orderId: placed.orderId,
        shopOrderId: 'so1',
        shopId: 'A',
        userId: 'u1',
        from: 'PAID',
        to,
      });
    await handlers.ShopOrderStatusChanged(change('SHIPPED'), ctx);
    await handlers.ShopOrderStatusChanged(change('DELIVERED'), ctx);
    await handlers.ShopOrderStatusChanged(change('CANCELLED'), ctx);
    expect(sent.map((e) => e.subject)).toEqual([
      `Order ${orderRef(placed.orderId)}: items from <Shop A> have shipped`,
      `Order ${orderRef(
        placed.orderId
      )}: items from <Shop A> have been delivered`,
    ]);
  });

  it('formats money in the order currency', () => {
    expect(money(123456)).toBe('$1,234.56');
    expect(money(500, 'eur')).toBe('€5.00');
  });
});

import { envelope } from '@packages/libs/events';
import { route } from './routing';

const line = (shopId: string) => ({
  productId: 'p',
  shopId,
  category: 'Fashion',
  quantity: 1,
  totalCents: 100,
});

describe('route', () => {
  it('tells the customer, the admins and each vendor about a new order', () => {
    const emits = route(
      envelope('OrderPlaced', {
        orderId: 'o1',
        userId: 'u1',
        totalCents: 300,
        currency: 'usd',
        expiresAt: '',
        shopOrders: [
          { shopOrderId: 's1', shopId: 'A', totalCents: 100 },
          { shopOrderId: 's2', shopId: 'B', totalCents: 200 },
        ],
        lines: [line('A'), line('B')],
      })
    );
    expect(emits.map((e) => [e.room, e.name])).toEqual([
      ['user:u1', 'order:updated'],
      ['admins', 'order:updated'],
      ['shop:A', 'shop:order'],
      ['shop:B', 'shop:order'],
    ]);
    // A vendor sees only its own part of the order.
    expect(emits[3].payload).toMatchObject({
      kind: 'placed',
      shopOrderId: 's2',
      totalCents: 200,
    });
  });

  it('sends a cancellation once to each shop in the order', () => {
    const emits = route(
      envelope('OrderCancelled', {
        orderId: 'o1',
        userId: 'u1',
        reason: 'timeout',
        by: 'system',
        lines: [line('A'), line('A'), line('B')],
      })
    );
    expect(
      emits.filter((e) => e.name === 'shop:order').map((e) => e.room)
    ).toEqual(['shop:A', 'shop:B']);
  });

  it("pushes a shop's new totals to that shop only, without the cause", () => {
    const [emit, ...rest] = route(
      envelope('ShopStatsUpdated', {
        shopId: 'A',
        day: '2026-12-12',
        ordersPlaced: 3,
        unitsOrdered: 4,
        grossCents: 500,
        ordersPaid: 2,
        revenueCents: 400,
        ordersCancelled: 0,
        cause: { eventId: 'e', type: 'OrderPaid', orderId: 'o1' },
      })
    );
    expect(rest).toHaveLength(0);
    expect(emit).toEqual({
      room: 'shop:A',
      name: 'shop:stats',
      payload: {
        day: '2026-12-12',
        ordersPlaced: 3,
        unitsOrdered: 4,
        grossCents: 500,
        ordersPaid: 2,
        revenueCents: 400,
        ordersCancelled: 0,
      },
    });
  });

  it('tells only the customer that a payment failed', () => {
    expect(
      route(
        envelope('PaymentFailed', {
          orderId: 'o1',
          userId: 'u1',
          paymentIntentId: 'pi',
          reason: 'declined',
        })
      )
    ).toEqual([
      {
        room: 'user:u1',
        name: 'payment:failed',
        payload: { orderId: 'o1', reason: 'declined' },
      },
    ]);
  });

  it('ignores events it has no message for', () => {
    expect(
      route(
        envelope('LowStock', {
          productId: 'p',
          shopId: 'A',
          title: 't',
          stock: 1,
          threshold: 5,
        })
      )
    ).toEqual([]);
  });
});

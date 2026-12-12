import { allocate, priceOrder, toCents, type CartLine } from './pricing';
import { canTransition, rollUp, sourcesOf } from './status';

const product = (
  id: string,
  shopId: string,
  salePrice: number,
  codes: string[] = []
) => ({
  id,
  shopId,
  title: id,
  slug: id,
  category: 'Fashion',
  image: null,
  salePrice,
  discountCodeIds: codes,
});

describe('toCents', () => {
  it('avoids floating-point drift', () => {
    expect(toCents(19.99)).toBe(1999);
    expect(toCents(0.1 + 0.2)).toBe(30);
  });
});

describe('allocate', () => {
  it('splits an amount exactly', () => {
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocate(1000, [2999, 1, 0])).toEqual([1000, 0, 0]);
    expect(allocate(7, [0, 0])).toEqual([0, 0]);
  });
});

describe('priceOrder', () => {
  const lines: CartLine[] = [
    { product: product('jacket', 'shopA', 49.99, ['c1']), quantity: 2 },
    { product: product('boots', 'shopA', 80, []), quantity: 1 },
    { product: product('tent', 'shopB', 120.5, ['c1']), quantity: 1 },
  ];

  it('splits the order per shop and totals in cents', () => {
    const order = priceOrder(lines);
    expect(order.shopOrders.map((s) => [s.shopId, s.totalCents])).toEqual([
      ['shopA', 17998],
      ['shopB', 12050],
    ]);
    expect(order).toMatchObject({
      subtotalCents: 30048,
      discountCents: 0,
      totalCents: 30048,
      itemCount: 4,
    });
  });

  it("applies a percentage coupon only to its shop's listed products", () => {
    const order = priceOrder(lines, {
      id: 'c1',
      code: 'TEN',
      shopId: 'shopA',
      type: 'percentage',
      value: 10,
    });
    const [shopA, shopB] = order.shopOrders;
    expect(shopA.items.map((i) => i.discountCents)).toEqual([1000, 0]);
    expect(shopB.discountCents).toBe(0); // listed the code, but another shop's coupon
    expect(order.totalCents).toBe(30048 - 1000);
  });

  it('caps a flat coupon at the eligible amount', () => {
    const order = priceOrder(lines, {
      id: 'c1',
      code: 'BIG',
      shopId: 'shopA',
      type: 'flat',
      value: 500,
    });
    expect(order.discountCents).toBe(9998);
    expect(order.shopOrders[0].items[0].totalCents).toBe(0);
  });

  it('keeps every total equal to the sum of its parts', () => {
    const order = priceOrder(lines, {
      id: 'c1',
      code: 'X',
      shopId: 'shopA',
      type: 'flat',
      value: 3.33,
    });
    for (const shop of order.shopOrders) {
      expect(shop.totalCents).toBe(
        shop.items.reduce((sum, i) => sum + i.totalCents, 0)
      );
    }
    expect(order.totalCents).toBe(order.subtotalCents - order.discountCents);
  });
});

describe('status', () => {
  it('allows only the lifecycle transitions', () => {
    expect(canTransition('PENDING', 'PAID')).toBe(true);
    expect(canTransition('PENDING', 'SHIPPED')).toBe(false);
    expect(canTransition('DELIVERED', 'CANCELLED')).toBe(false);
    expect(sourcesOf('CANCELLED')).toEqual(['PENDING', 'PAID']);
  });

  it('rolls shop orders up into the order status', () => {
    expect(rollUp('PAID', ['SHIPPED', 'PAID'])).toBe('PAID');
    expect(rollUp('PAID', ['SHIPPED', 'DELIVERED'])).toBe('SHIPPED');
    expect(rollUp('SHIPPED', ['DELIVERED', 'CANCELLED'])).toBe('DELIVERED');
    expect(rollUp('PAID', ['CANCELLED'])).toBe('CANCELLED');
  });
});

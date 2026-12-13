import { resolveUpstream } from './routes';

describe('resolveUpstream', () => {
  it.each([
    ['/api/v1/products', 'product'],
    ['/api/v1/products/red-jacket', 'product'],
    ['/api/v1/categories', 'product'],
    ['/api/v1/admin/products', 'product'],
    ['/api/v1/sellers/me/products', 'product'],
    ['/api/v1/sellers/me/discount-codes/abc', 'product'],
    ['/api/v1/sellers/me', 'auth'],
    ['/api/v1/sellers/me/shop', 'auth'],
    ['/api/v1/auth/refresh', 'auth'],
    ['/api/v1/users/me', 'auth'],
    ['/api/v1/cart/items/abc', 'order'],
    ['/api/v1/orders', 'order'],
    ['/api/v1/sellers/me/orders/abc', 'order'],
    ['/api/v1/admin/reports/sales-by-category', 'order'],
    ['/api/v1/payments', 'payment'],
    ['/api/v1/payments/webhooks/stripe', 'payment'],
  ])('routes %s to %s', (path, upstream) => {
    expect(resolveUpstream(path)).toBe(upstream);
  });

  it('matches whole path segments only', () => {
    expect(resolveUpstream('/api/v1/productsX')).toBeUndefined();
    expect(resolveUpstream('/api/v1/sellers/me/productsX')).toBe('auth');
  });

  it('owns nothing outside the table', () => {
    expect(resolveUpstream('/api/v1/unknown')).toBeUndefined();
    expect(resolveUpstream('/')).toBeUndefined();
  });
});

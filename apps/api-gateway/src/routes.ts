// Which service owns each public path. The gateway is the only entry
// point: clients see one origin, and services can be split or moved
// without the frontends noticing.
export type Upstream = 'auth' | 'product' | 'order' | 'payment';

export const routeTable: ReadonlyArray<{ prefix: string; upstream: Upstream }> = [
  // The signed-in seller's catalog data lives with the catalog; the rest
  // of /sellers (profile, shop, payment onboarding) is in auth-service.
  { prefix: '/api/v1/sellers/me/products', upstream: 'product' },
  { prefix: '/api/v1/sellers/me/discount-codes', upstream: 'product' },
  { prefix: '/api/v1/products', upstream: 'product' },
  { prefix: '/api/v1/categories', upstream: 'product' },
  { prefix: '/api/v1/shops', upstream: 'product' },
  { prefix: '/api/v1/images', upstream: 'product' },
  { prefix: '/api/v1/admin/products', upstream: 'product' },
  { prefix: '/api/v1/admin/categories', upstream: 'product' },
  { prefix: '/api/v1/cart', upstream: 'order' },
  { prefix: '/api/v1/orders', upstream: 'order' },
  { prefix: '/api/v1/sellers/me/orders', upstream: 'order' },
  { prefix: '/api/v1/admin/orders', upstream: 'order' },
  { prefix: '/api/v1/admin/shop-orders', upstream: 'order' },
  { prefix: '/api/v1/admin/reports', upstream: 'order' },
  // Includes Stripe's webhook, /api/v1/payments/webhooks/stripe.
  { prefix: '/api/v1/payments', upstream: 'payment' },
  { prefix: '/api/v1/auth', upstream: 'auth' },
  { prefix: '/api/v1/users', upstream: 'auth' },
  { prefix: '/api/v1/sellers', upstream: 'auth' },
];

// Longest prefix wins, matched on whole path segments, so
// /api/v1/sellers/me/products goes to the catalog while /api/v1/sellers/me
// goes to auth, and /api/v1/productsX matches nothing.
export const resolveUpstream = (path: string): Upstream | undefined => {
  let best: { prefix: string; upstream: Upstream } | undefined;
  for (const route of routeTable) {
    const matches =
      path === route.prefix || path.startsWith(`${route.prefix}/`);
    if (matches && (!best || route.prefix.length > best.prefix.length)) {
      best = route;
    }
  }
  return best?.upstream;
};

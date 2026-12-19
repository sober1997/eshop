// What an order response includes: its shop orders with the shop's name.
export const orderInclude = {
  shopOrders: { include: { shop: { select: { id: true, name: true } } } },
} as const;

export const shopOrderInclude = {
  shop: { select: { id: true, name: true } },
  order: { select: { id: true, shippingAddress: true, status: true } },
} as const;

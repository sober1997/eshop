import { z } from 'zod';
import { orderStatuses } from './domain/status';

// Response shapes for the OpenAPI document.

const id = z.string().meta({ example: '6b1c007e002870c008cce088' });
const timestamp = z.string().meta({ format: 'date-time' });
const cents = z.number().int().meta({ description: 'Amount in cents' });
const status = z.enum(orderStatuses);
const change = z.object({
  status,
  at: timestamp,
  by: z.string(),
  reason: z.string().nullable(),
});

const item = z.object({
  productId: id,
  title: z.string(),
  slug: z.string(),
  category: z.string(),
  image: z.string().nullable(),
  unitPriceCents: cents,
  quantity: z.number().int(),
  discountCents: cents,
  totalCents: cents,
  color: z.string().nullable(),
  size: z.string().nullable(),
});

export const shopOrder = z.object({
  id,
  orderId: id,
  shopId: id,
  shop: z.object({ id, name: z.string() }),
  userId: id,
  status,
  items: z.array(item),
  subtotalCents: cents,
  discountCents: cents,
  totalCents: cents,
  history: z.array(change),
  createdAt: timestamp,
  updatedAt: timestamp,
});

const address = z.object({
  name: z.string(),
  line1: z.string(),
  line2: z.string().nullable(),
  city: z.string(),
  postalCode: z.string(),
  country: z.string(),
  phone: z.string().nullable(),
});

export const order = z.object({
  id,
  userId: id,
  status,
  currency: z.string(),
  subtotalCents: cents,
  discountCents: cents,
  totalCents: cents,
  itemCount: z.number().int(),
  couponCode: z.string().nullable(),
  shippingAddress: address,
  expiresAt: timestamp.meta({
    description: 'Cancelled automatically if unpaid by then',
  }),
  paidAt: timestamp.nullable(),
  cancelledAt: timestamp.nullable(),
  history: z.array(change),
  shopOrders: z.array(shopOrder.omit({ userId: true })),
  createdAt: timestamp,
  updatedAt: timestamp,
});

export const sellerShopOrder = shopOrder.extend({
  order: z.object({ id, status, shippingAddress: address }),
});

export const cart = z.object({
  lines: z.array(
    z.object({
      productId: id,
      quantity: z.number().int(),
      color: z.string().nullable(),
      size: z.string().nullable(),
      product: z
        .object({
          title: z.string(),
          slug: z.string(),
          image: z.string().nullable(),
          unitPriceCents: cents,
          stock: z.number().int(),
          shopId: id,
          shopName: z.string(),
        })
        .nullable(),
      lineTotalCents: cents,
      problem: z.enum(['UNAVAILABLE', 'INSUFFICIENT_STOCK']).nullable(),
    })
  ),
  itemCount: z.number().int(),
  subtotalCents: cents,
  canCheckout: z.boolean(),
});

export const salesReport = z.object({
  from: timestamp,
  to: timestamp,
  categories: z.array(
    z.object({
      category: z.string(),
      revenueCents: cents,
      units: z.number().int(),
      orderCount: z.number().int(),
    })
  ),
});

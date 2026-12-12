import { z } from 'zod';
import { paginationQuery } from '@packages/utils/pagination';
import { orderStatuses } from './domain/status';

const objectId = z.string().regex(/^[a-f0-9]{24}$/i, 'Must be an ObjectId');

export const idParams = z.object({ id: objectId });
export const productParams = z.object({ productId: objectId });

export const cartLineBody = z.object({
  quantity: z.coerce.number().int().min(1).max(99),
  color: z.string().trim().min(1).max(30).optional(),
  size: z.string().trim().min(1).max(20).optional(),
});

const text = (max: number) => z.string().trim().min(1).max(max);

export const checkoutBody = z.object({
  shippingAddress: z.object({
    name: text(100),
    line1: text(200),
    line2: z.string().trim().max(200).optional(),
    city: text(100),
    postalCode: text(20),
    country: z
      .string()
      .trim()
      .regex(/^[A-Za-z]{2}$/, 'Two-letter country code')
      .toUpperCase(),
    phone: z
      .string()
      .trim()
      .regex(/^\+?[0-9 ()-]{6,20}$/)
      .optional(),
  }),
  couponCode: z.string().trim().min(3).max(32).optional(),
});

export const orderListQuery = paginationQuery.extend({
  status: z.enum(orderStatuses).optional(),
});

export const shopOrderStatusBody = z.object({
  status: z.enum(['SHIPPED', 'DELIVERED']),
});

const day = 24 * 60 * 60 * 1000;
export const reportQuery = z
  .object({
    from: z.coerce.date().default(() => new Date(Date.now() - 30 * day)),
    to: z.coerce.date().default(() => new Date()),
  })
  .refine((q) => q.from < q.to, {
    path: ['from'],
    message: 'from must be before to',
  })
  .refine((q) => q.to.getTime() - q.from.getTime() <= 366 * day, {
    path: ['to'],
    message: 'At most one year per report',
  });

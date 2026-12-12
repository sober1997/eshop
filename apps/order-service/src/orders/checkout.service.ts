import prisma from '@packages/libs/prisma';
import { AppError, ValidationError } from '@packages/error-handler';
import type { OrderPlaced } from '@packages/libs/events';
import { loadProducts, type CatalogProduct } from '../catalog';
import { cartStore } from '../cart/cart.service';
import { priceOrder, type CartLine, type Coupon } from '../domain/pricing';
import { inTransaction } from '@packages/libs/prisma/transaction';
import { orderEvent } from './events';
import { orderInclude } from './order.view';

export type ShippingAddress = {
  name: string;
  line1: string;
  line2?: string;
  city: string;
  postalCode: string;
  country: string;
  phone?: string;
};

export type PlaceOrderInput = {
  userId: string;
  idempotencyKey: string;
  shippingAddress: ShippingAddress;
  couponCode?: string;
  paymentTimeoutMs: number;
};

// Thrown inside the transaction when a conditional stock update matches
// nothing; aborting the transaction undoes the decrements already made.
class StockChanged extends Error {
  constructor(readonly productId: string) {
    super('stock changed');
  }
}

const findExisting = (userId: string, idempotencyKey: string) =>
  prisma.orders.findUnique({
    where: { userId_idempotencyKey: { userId, idempotencyKey } },
    include: orderInclude,
  });

const loadCoupon = async (code: string): Promise<Coupon> => {
  const row = await prisma.discount_codes.findUnique({
    where: { discountCode: code.trim().toUpperCase() },
  });
  const shop = row
    ? await prisma.shops.findUnique({
        where: { sellerId: row.sellerId },
        select: { id: true },
      })
    : null;
  if (!row || !shop)
    throw new AppError('Unknown coupon code', 400, 'INVALID_COUPON');
  return {
    id: row.id,
    code: row.discountCode,
    shopId: shop.id,
    type: row.discountType === 'flat' ? 'flat' : 'percentage',
    value: row.discountValue,
  };
};

// Why a conditional update matched nothing: the stock ran out, the
// product was deleted, or its price changed since it was priced.
const stockError = async (productId: string, quantity: number) => {
  const current = (await loadProducts([productId])).get(productId);
  if (!current || current.isDeleted) {
    return new AppError(
      'A product in your cart is no longer available',
      409,
      'PRODUCT_UNAVAILABLE',
      { productId }
    );
  }
  if (current.stock < quantity) {
    return new AppError(
      'Not enough stock for a product in your cart',
      409,
      'INSUFFICIENT_STOCK',
      {
        productId,
        available: current.stock,
      }
    );
  }
  return new AppError(
    'A price changed; review your cart and try again',
    409,
    'PRICE_CHANGED',
    { productId }
  );
};

// Places an order from the customer's cart.
//
// Overselling is prevented by the stock update itself: each product's
// stock is decremented only if it is still at least the quantity bought
// ({ stock: { $gte: qty } } + $inc in one atomic update). Two buyers of
// the last item both send that update; MongoDB applies them one after the
// other, and the second matches nothing. No read-then-write gap exists.
//
// The decrements, the order, its shop orders and the OrderPlaced outbox
// event are written in one multi-document transaction: either all of
// them happen or none does, so stock is never taken for an order that
// does not exist and no event announces an order that rolled back.
export const placeOrder = async (input: PlaceOrderInput) => {
  const { userId, idempotencyKey } = input;

  // A retry of a checkout that already succeeded returns that order.
  const existing = await findExisting(userId, idempotencyKey);
  if (existing) return { order: existing, created: false };

  const entries = await cartStore.list(userId);
  if (entries.length === 0)
    throw new AppError('Your cart is empty', 409, 'CART_EMPTY');

  const products = await loadProducts(entries.map((e) => e.productId));
  const unavailable = entries.filter((e) => {
    const product = products.get(e.productId);
    return !product || product.isDeleted || product.stock < e.quantity;
  });
  if (unavailable.length > 0) {
    throw new AppError(
      'Some products in your cart cannot be bought',
      409,
      'CART_INVALID',
      {
        productIds: unavailable.map((e) => e.productId),
      }
    );
  }

  const lines: CartLine[] = entries.map((e) => ({
    product: products.get(e.productId) as CatalogProduct,
    quantity: e.quantity,
    color: e.color,
    size: e.size,
  }));
  const coupon = input.couponCode
    ? await loadCoupon(input.couponCode)
    : undefined;
  const priced = priceOrder(lines, coupon);
  if (coupon && !priced.couponApplied) {
    throw new ValidationError(
      'The coupon does not apply to anything in your cart'
    );
  }

  const now = new Date();
  const expiresAt = new Date(now.getTime() + input.paymentTimeoutMs);

  let order;
  try {
    order = await inTransaction(async (tx) => {
      for (const line of lines) {
        const { count } = await tx.products.updateMany({
          where: {
            id: line.product.id,
            isDeleted: false,
            stock: { gte: line.quantity },
            // The price the order was computed with must still hold.
            sale_price: line.product.salePrice,
          },
          data: { stock: { decrement: line.quantity } },
        });
        if (count === 0) throw new StockChanged(line.product.id);
      }

      const created = await tx.orders.create({
        data: {
          userId,
          idempotencyKey,
          status: 'PENDING',
          subtotalCents: priced.subtotalCents,
          discountCents: priced.discountCents,
          totalCents: priced.totalCents,
          itemCount: priced.itemCount,
          couponCode: coupon?.code,
          shippingAddress: input.shippingAddress,
          expiresAt,
          history: [{ status: 'PENDING', at: now, by: 'customer' }],
          shopOrders: {
            create: priced.shopOrders.map((shop) => ({
              shopId: shop.shopId,
              userId,
              status: 'PENDING' as const,
              items: shop.items,
              subtotalCents: shop.subtotalCents,
              discountCents: shop.discountCents,
              totalCents: shop.totalCents,
              history: [
                { status: 'PENDING' as const, at: now, by: 'customer' },
              ],
            })),
          },
        },
        include: orderInclude,
      });

      const event: OrderPlaced = {
        orderId: created.id,
        userId,
        totalCents: created.totalCents,
        currency: created.currency,
        expiresAt: expiresAt.toISOString(),
        shopOrders: created.shopOrders.map((s) => ({
          shopOrderId: s.id,
          shopId: s.shopId,
          totalCents: s.totalCents,
        })),
        lines: created.shopOrders.flatMap((s) =>
          s.items.map((i) => ({
            productId: i.productId,
            shopId: s.shopId,
            category: i.category,
            quantity: i.quantity,
            totalCents: i.totalCents,
          }))
        ),
      };
      await tx.outbox_events.create({
        data: orderEvent(created.id, 'OrderPlaced', event),
      });
      return created;
    });
  } catch (error) {
    if (error instanceof StockChanged) {
      const line = lines.find((l) => l.product.id === error.productId);
      throw await stockError(error.productId, line?.quantity ?? 1);
    }
    // Two requests with one key raced past the check above; the unique
    // index let one through. Return the order it created.
    if ((error as { code?: string }).code === 'P2002') {
      const raced = await findExisting(userId, idempotencyKey);
      if (raced) return { order: raced, created: false };
    }
    throw error;
  }

  // The order is committed; an emptied cart is cosmetic, so a failure here
  // must not fail the checkout.
  await cartStore.clear(userId).catch(() => undefined);
  return { order, created: true };
};

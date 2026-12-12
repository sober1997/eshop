import type { Request, Response } from 'express';
import prisma from '@packages/libs/prisma';
import { NotFoundError } from '@packages/error-handler';
import { asyncHandler } from '@packages/utils/async-handler';
import { paginated, skipFor } from '@packages/utils/pagination';
import type { IdempotentRequest } from '@packages/middleware/idempotency';
import { cartStore, setCartLine, viewCart } from './cart/cart.service';
import { placeOrder } from './orders/checkout.service';
import {
  assertCanSee,
  cancelOrder,
  transitionShopOrder,
} from './orders/lifecycle.service';
import { orderInclude, shopOrderInclude } from './orders/order.view';
import { salesByCategory } from './orders/reports.service';
import type { OrderStatus } from './domain/status';

type Authed = Request & {
  auth: { sub: string };
  role: 'customer' | 'seller' | 'admin';
  seller?: { shop?: { id: string } | null };
};

const userIdOf = (req: Request) => (req as Authed).auth.sub;
const shopIdOf = (req: Request) => {
  const shopId = (req as Authed).seller?.shop?.id;
  if (!shopId) throw new NotFoundError('Create your shop first');
  return shopId;
};

type ListQuery = { page: number; limit: number; status?: OrderStatus };

// --- Cart ------------------------------------------------------------------

export const getCart = asyncHandler(async (req, res) => {
  res.json({ data: await viewCart(userIdOf(req)) });
});

export const putCartLine = asyncHandler(async (req, res) => {
  res.json({
    data: await setCartLine(userIdOf(req), {
      productId: req.params.productId,
      ...req.body,
    }),
  });
});

export const deleteCartLine = asyncHandler(async (req, res) => {
  await cartStore.remove(userIdOf(req), req.params.productId);
  res.json({ data: await viewCart(userIdOf(req)) });
});

export const clearCart = asyncHandler(async (req, res) => {
  await cartStore.clear(userIdOf(req));
  res.status(204).end();
});

// --- Orders (customer) -----------------------------------------------------

export const createCheckoutHandler = (paymentTimeoutMs: number) =>
  asyncHandler(async (req: IdempotentRequest, res: Response) => {
    const { order, created } = await placeOrder({
      userId: userIdOf(req),
      idempotencyKey: req.idempotencyKey as string,
      shippingAddress: req.body.shippingAddress,
      couponCode: req.body.couponCode,
      paymentTimeoutMs,
    });
    res.status(created ? 201 : 200).location(`/api/v1/orders/${order.id}`);
    res.json({ data: order });
  });

const listOrders = async (where: object, { page, limit }: ListQuery) => {
  const [rows, total] = await Promise.all([
    prisma.orders.findMany({
      where,
      include: orderInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: skipFor(page, limit),
      take: limit,
    }),
    prisma.orders.count({ where }),
  ]);
  return paginated(rows, { page, limit, total });
};

export const listMyOrders = asyncHandler(async (req, res) => {
  const query = req.query as unknown as ListQuery;
  res.json(
    await listOrders(
      { userId: userIdOf(req), ...(query.status && { status: query.status }) },
      query
    )
  );
});

export const getOrder = asyncHandler(async (req, res) => {
  const order = await prisma.orders.findUnique({
    where: { id: req.params.id },
    include: orderInclude,
  });
  if (!order) throw new NotFoundError('Order not found');
  const { role } = req as Authed;
  assertCanSee(
    order,
    role === 'admin' ? { role } : { role: 'customer', userId: userIdOf(req) }
  );
  res.json({ data: order });
});

export const cancelMyOrder = asyncHandler(async (req, res) => {
  const order = await cancelOrder(
    req.params.id,
    { role: 'customer', userId: userIdOf(req) },
    'Cancelled by the customer'
  );
  res.json({ data: order });
});

// --- Shop orders (seller) --------------------------------------------------

const listShopOrders = async (where: object, { page, limit }: ListQuery) => {
  const [rows, total] = await Promise.all([
    prisma.shop_orders.findMany({
      where,
      include: shopOrderInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: skipFor(page, limit),
      take: limit,
    }),
    prisma.shop_orders.count({ where }),
  ]);
  return paginated(rows, { page, limit, total });
};

export const listMyShopOrders = asyncHandler(async (req, res) => {
  const query = req.query as unknown as ListQuery;
  res.json(
    await listShopOrders(
      { shopId: shopIdOf(req), ...(query.status && { status: query.status }) },
      query
    )
  );
});

export const getMyShopOrder = asyncHandler(async (req, res) => {
  const shopOrder = await prisma.shop_orders.findUnique({
    where: { id: req.params.id },
    include: shopOrderInclude,
  });
  if (!shopOrder || shopOrder.shopId !== shopIdOf(req))
    throw new NotFoundError('Order not found');
  res.json({ data: shopOrder });
});

export const updateMyShopOrder = asyncHandler(async (req, res) => {
  res.json({
    data: await transitionShopOrder(req.params.id, req.body.status, {
      role: 'seller',
      shopId: shopIdOf(req),
    }),
  });
});

// --- Admin -----------------------------------------------------------------

export const listAllOrders = asyncHandler(async (req, res) => {
  const query = req.query as unknown as ListQuery;
  res.json(
    await listOrders(query.status ? { status: query.status } : {}, query)
  );
});

export const updateShopOrder = asyncHandler(async (req, res) => {
  res.json({
    data: await transitionShopOrder(req.params.id, req.body.status, {
      role: 'admin',
    }),
  });
});

export const salesByCategoryReport = asyncHandler(
  async (req: Request, res: Response) => {
    const { from, to } = req.query as unknown as { from: Date; to: Date };
    res.json({
      data: {
        from: from.toISOString(),
        to: to.toISOString(),
        categories: await salesByCategory(from, to),
      },
    });
  }
);

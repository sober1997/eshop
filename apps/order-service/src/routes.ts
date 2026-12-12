import express, { type Router } from 'express';
import type { Logger } from 'pino';
import redis from '@packages/libs/redis';
import { createApi } from '@packages/libs/service/api';
import { dataOf, paginatedOf } from '@packages/libs/service/openapi-schemas';
import { idempotent } from '@packages/middleware/idempotency';
import * as c from './controllers';
import * as schemas from './schemas';
import * as docs from './docs';

// Mounted at /api/v1. Resources: /cart (the signed-in customer's cart),
// /orders (their orders), /sellers/me/orders (a vendor's part of orders)
// and /admin/... (operators).
export const createRoutes = ({
  paymentTimeoutMs,
  logger,
}: {
  paymentTimeoutMs: number;
  logger: Logger;
}) => {
  const router: Router = express.Router();
  const api = createApi(router);
  const { route } = api;

  const conflict = (description: string) => ({ description });
  const notFound = { description: 'Not found' };

  // Cart
  route({
    method: 'get',
    path: '/cart',
    tags: ['Cart'],
    summary: 'The cart with current prices and stock',
    auth: ['customer'],
    responses: { 200: { description: 'The cart', schema: dataOf(docs.cart) } },
    handler: c.getCart,
  });
  route({
    method: 'put',
    path: '/cart/items/:productId',
    tags: ['Cart'],
    summary: "Set a product's quantity in the cart",
    description:
      'Sets (does not add to) the quantity, so repeating the request is harmless.',
    auth: ['customer'],
    params: schemas.productParams,
    body: schemas.cartLineBody,
    responses: {
      200: { description: 'The updated cart', schema: dataOf(docs.cart) },
      404: notFound,
      409: conflict('Not enough stock'),
    },
    handler: c.putCartLine,
  });
  route({
    method: 'delete',
    path: '/cart/items/:productId',
    tags: ['Cart'],
    summary: 'Remove a product from the cart',
    auth: ['customer'],
    params: schemas.productParams,
    responses: {
      200: { description: 'The updated cart', schema: dataOf(docs.cart) },
    },
    handler: c.deleteCartLine,
  });
  route({
    method: 'delete',
    path: '/cart',
    tags: ['Cart'],
    summary: 'Empty the cart',
    auth: ['customer'],
    responses: { 204: { description: 'Emptied' } },
    handler: c.clearCart,
  });

  // Orders
  route({
    method: 'post',
    path: '/orders',
    tags: ['Orders'],
    summary: 'Place an order from the cart',
    description:
      'Reserves stock and creates the order, split into one shop order per vendor, in one ' +
      'transaction. Unpaid orders are cancelled after the payment window and their stock ' +
      'released. Send a unique Idempotency-Key per checkout and reuse it on retries: a ' +
      'retry returns the same order instead of placing a second one.',
    auth: ['customer'],
    headers: {
      'Idempotency-Key': {
        description: 'A UUID generated once per checkout attempt',
        required: true,
      },
    },
    before: [
      idempotent({
        redis,
        scope: 'checkout',
        principal: (req) =>
          (req as never as { auth: { sub: string } }).auth.sub,
        logger,
      }),
    ],
    body: schemas.checkoutBody,
    responses: {
      201: {
        description: 'Order placed',
        schema: dataOf(docs.order),
        headers: { Location: 'URL of the order' },
      },
      200: {
        description: 'This key already placed an order; here it is',
        schema: dataOf(docs.order),
      },
      409: conflict(
        'Cart empty or invalid, not enough stock, a price changed, or the same key is still being processed'
      ),
      422: {
        description: 'The Idempotency-Key was used for a different request',
      },
    },
    handler: c.createCheckoutHandler(paymentTimeoutMs),
  });
  route({
    method: 'get',
    path: '/orders',
    tags: ['Orders'],
    summary: "The customer's orders, newest first",
    auth: ['customer'],
    query: schemas.orderListQuery,
    responses: {
      200: { description: 'A page of orders', schema: paginatedOf(docs.order) },
    },
    handler: c.listMyOrders,
  });
  route({
    method: 'get',
    path: '/orders/:id',
    tags: ['Orders'],
    summary: 'An order (its customer or an admin)',
    auth: ['customer', 'admin'],
    params: schemas.idParams,
    responses: {
      200: { description: 'The order', schema: dataOf(docs.order) },
      404: notFound,
    },
    handler: c.getOrder,
  });
  route({
    method: 'post',
    path: '/orders/:id/cancel',
    tags: ['Orders'],
    summary: 'Cancel an unpaid order',
    description:
      'Releases the reserved stock. Cancelling a cancelled order returns it unchanged.',
    auth: ['customer'],
    params: schemas.idParams,
    responses: {
      200: { description: 'Cancelled', schema: dataOf(docs.order) },
      404: notFound,
      409: conflict('The order is already paid'),
    },
    handler: c.cancelMyOrder,
  });

  // Seller
  route({
    method: 'get',
    path: '/sellers/me/orders',
    tags: ['Seller orders'],
    summary: "The shop's part of each order, newest first",
    auth: ['seller'],
    query: schemas.orderListQuery,
    responses: {
      200: {
        description: 'A page of shop orders',
        schema: paginatedOf(docs.sellerShopOrder),
      },
    },
    handler: c.listMyShopOrders,
  });
  route({
    method: 'get',
    path: '/sellers/me/orders/:id',
    tags: ['Seller orders'],
    summary: 'A shop order',
    auth: ['seller'],
    params: schemas.idParams,
    responses: {
      200: {
        description: 'The shop order',
        schema: dataOf(docs.sellerShopOrder),
      },
      404: notFound,
    },
    handler: c.getMyShopOrder,
  });
  route({
    method: 'patch',
    path: '/sellers/me/orders/:id',
    tags: ['Seller orders'],
    summary: 'Mark a shop order shipped or delivered',
    auth: ['seller'],
    params: schemas.idParams,
    body: schemas.shopOrderStatusBody,
    responses: {
      200: { description: 'Updated', schema: dataOf(docs.sellerShopOrder) },
      404: notFound,
      409: conflict(
        'Not allowed from the current status (e.g. shipping an unpaid order)'
      ),
    },
    handler: c.updateMyShopOrder,
  });

  // Admin
  route({
    method: 'get',
    path: '/admin/orders',
    tags: ['Admin'],
    summary: 'All orders, newest first',
    auth: ['admin'],
    query: schemas.orderListQuery,
    responses: {
      200: { description: 'A page of orders', schema: paginatedOf(docs.order) },
    },
    handler: c.listAllOrders,
  });
  route({
    method: 'patch',
    path: '/admin/shop-orders/:id',
    tags: ['Admin'],
    summary: 'Mark any shop order shipped or delivered',
    auth: ['admin'],
    params: schemas.idParams,
    body: schemas.shopOrderStatusBody,
    responses: {
      200: { description: 'Updated', schema: dataOf(docs.sellerShopOrder) },
      404: notFound,
      409: conflict('Not allowed from the current status'),
    },
    handler: c.updateShopOrder,
  });
  route({
    method: 'get',
    path: '/admin/reports/sales-by-category',
    tags: ['Admin'],
    summary: 'Revenue, units and orders per category',
    description:
      'Counts paid, shipped and delivered orders created in [from, to). Defaults to the last 30 days.',
    auth: ['admin'],
    query: schemas.reportQuery,
    responses: {
      200: { description: 'The report', schema: dataOf(docs.salesReport) },
    },
    handler: c.salesByCategoryReport,
  });

  return { router, api };
};

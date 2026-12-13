import prisma from '@packages/libs/prisma';
import { AppError, NotFoundError } from '@packages/error-handler';
import type {
  OrderCancelled,
  OrderPaid,
  OrderPaymentRejected,
  PaymentSucceeded,
  ShopOrderStatusChanged,
} from '@packages/libs/events';
import { processOnce } from '@packages/libs/kafka/dedupe';
import {
  canTransition,
  rollUp,
  sourcesOf,
  type OrderStatus,
} from '../domain/status';
import { inTransaction } from '@packages/libs/prisma/transaction';
import { orderEvent, orderLines } from './events';
import { orderInclude, shopOrderInclude } from './order.view';

export type Actor =
  | { role: 'customer'; userId: string }
  | { role: 'seller'; shopId: string }
  | { role: 'admin' }
  | { role: 'system' };

const invalidTransition = (from: string, to: string) =>
  new AppError(
    `An order that is ${from} cannot become ${to}`,
    409,
    'INVALID_TRANSITION',
    { from, to }
  );

// Cancels an unpaid order and puts its stock back, in one transaction.
//
// Every status change is a conditional update ("set CANCELLED where status
// is PENDING"). If a payment confirmation and the timeout race, MongoDB
// applies one; the other matches nothing and is reported, never applied
// on top. Cancelling an already cancelled order is a no-op, so the timeout
// job and a customer can both try safely.
export const cancelOrder = async (
  orderId: string,
  actor: Actor,
  reason: string
) => {
  const order = await prisma.orders.findUnique({
    where: { id: orderId },
    include: orderInclude,
  });
  if (!order) throw new NotFoundError('Order not found');
  if (actor.role === 'customer' && order.userId !== actor.userId) {
    throw new NotFoundError('Order not found');
  }
  if (order.status === 'CANCELLED') return order;
  // A paid order is cancelled through a refund (payment-service).
  if (order.status !== 'PENDING')
    throw invalidTransition(order.status, 'CANCELLED');

  const now = new Date();
  const change = {
    status: 'CANCELLED' as const,
    at: now,
    by: actor.role,
    reason,
  };

  await inTransaction(async (tx) => {
    const { count } = await tx.orders.updateMany({
      where: { id: orderId, status: 'PENDING' },
      data: {
        status: 'CANCELLED',
        cancelledAt: now,
        history: { push: change },
      },
    });
    if (count === 0) return; // changed meanwhile; re-read below

    await tx.shop_orders.updateMany({
      where: { orderId, status: 'PENDING' },
      data: { status: 'CANCELLED', history: { push: change } },
    });
    const lines = orderLines(order.shopOrders);
    for (const line of lines) {
      // A product removed since checkout has nothing to restock.
      await tx.products.updateMany({
        where: { id: line.productId },
        data: { stock: { increment: line.quantity } },
      });
    }
    const event: OrderCancelled = {
      orderId,
      userId: order.userId,
      reason,
      by: actor.role,
      lines,
    };
    await tx.outbox_events.create({
      data: orderEvent(orderId, 'OrderCancelled', event),
    });
  });

  const updated = await prisma.orders.findUniqueOrThrow({
    where: { id: orderId },
    include: orderInclude,
  });
  if (updated.status !== 'CANCELLED')
    throw invalidTransition(updated.status, 'CANCELLED');
  return updated;
};

// processed_events name for payment events.
export const PAYMENTS_CONSUMER = 'order-payments';

// Applies a confirmed payment (PaymentSucceeded from payment-service):
// PENDING -> PAID for the order and its shop orders, plus OrderPaid, in
// one transaction that also records the event id (a redelivery is a
// no-op).
//
// The update is conditional on the order still being PENDING. If the
// payment timeout cancelled it first (the customer paid in the last
// seconds), or the amount does not match, the order is not touched and
// OrderPaymentRejected asks payment-service to refund instead: money is
// never kept for an order that will not be fulfilled.
export const applyPayment = (eventId: string, payment: PaymentSucceeded) =>
  processOnce(PAYMENTS_CONSUMER, eventId, async (tx) => {
    const order = await tx.orders.findUnique({
      where: { id: payment.orderId },
      include: orderInclude,
    });
    if (!order) throw new Error(`payment for unknown order ${payment.orderId}`);
    if (order.status === 'PAID') return; // already applied

    const paidAt = new Date(payment.paidAt);
    const change = {
      status: 'PAID' as const,
      at: paidAt,
      by: 'system',
      reason: `Payment ${payment.paymentIntentId}`,
    };
    const { count } =
      payment.amountCents === order.totalCents
        ? await tx.orders.updateMany({
            where: { id: order.id, status: 'PENDING' },
            data: { status: 'PAID', paidAt, history: { push: change } },
          })
        : { count: 0 };

    if (count === 0) {
      const rejected: OrderPaymentRejected = {
        orderId: order.id,
        userId: order.userId,
        paymentIntentId: payment.paymentIntentId,
        amountCents: payment.amountCents,
        orderStatus: order.status,
      };
      await tx.outbox_events.create({
        data: orderEvent(order.id, 'OrderPaymentRejected', rejected),
      });
      return;
    }

    await tx.shop_orders.updateMany({
      where: { orderId: order.id, status: 'PENDING' },
      data: { status: 'PAID', history: { push: change } },
    });
    const paid: OrderPaid = {
      orderId: order.id,
      userId: order.userId,
      totalCents: order.totalCents,
      currency: order.currency,
      paidAt: paidAt.toISOString(),
      shopOrders: order.shopOrders.map((s) => ({
        shopOrderId: s.id,
        shopId: s.shopId,
        totalCents: s.totalCents,
      })),
      lines: orderLines(order.shopOrders),
    };
    await tx.outbox_events.create({
      data: orderEvent(order.id, 'OrderPaid', paid),
    });
  });

// Moves one vendor's part of an order along (SHIPPED, then DELIVERED) and
// updates the parent order's overall status in the same transaction.
export const transitionShopOrder = async (
  shopOrderId: string,
  to: Extract<OrderStatus, 'SHIPPED' | 'DELIVERED'>,
  actor: Extract<Actor, { role: 'seller' } | { role: 'admin' }>
) => {
  const current = await prisma.shop_orders.findUnique({
    where: { id: shopOrderId },
  });
  if (!current) throw new NotFoundError('Order not found');
  if (actor.role === 'seller' && current.shopId !== actor.shopId) {
    // Same answer as a missing order: do not reveal other shops' orders.
    throw new NotFoundError('Order not found');
  }
  if (!canTransition(current.status, to))
    throw invalidTransition(current.status, to);

  const now = new Date();
  await inTransaction(async (tx) => {
    const { count } = await tx.shop_orders.updateMany({
      where: { id: shopOrderId, status: { in: sourcesOf(to) } },
      data: {
        status: to,
        history: { push: { status: to, at: now, by: actor.role } },
      },
    });
    if (count === 0) throw invalidTransition('changed', to);

    const [order, siblings] = await Promise.all([
      tx.orders.findUniqueOrThrow({
        where: { id: current.orderId },
        select: { status: true },
      }),
      tx.shop_orders.findMany({
        where: { orderId: current.orderId },
        select: { status: true },
      }),
    ]);
    const next = rollUp(
      order.status,
      siblings.map((s) => s.status)
    );
    if (next !== order.status) {
      await tx.orders.update({
        where: { id: current.orderId },
        data: {
          status: next,
          history: { push: { status: next, at: now, by: 'system' } },
        },
      });
    }
    const event: ShopOrderStatusChanged = {
      orderId: current.orderId,
      shopOrderId,
      shopId: current.shopId,
      userId: current.userId,
      from: current.status,
      to,
    };
    await tx.outbox_events.create({
      data: orderEvent(current.orderId, 'ShopOrderStatusChanged', event),
    });
  });

  return prisma.shop_orders.findUniqueOrThrow({
    where: { id: shopOrderId },
    include: shopOrderInclude,
  });
};

// Cancels unpaid orders whose payment window has passed, oldest first.
// Run on a schedule; each cancellation is independent and idempotent.
export const expireOverdueOrders = async (now = new Date(), batch = 100) => {
  const overdue = await prisma.orders.findMany({
    where: { status: 'PENDING', expiresAt: { lte: now } },
    select: { id: true },
    orderBy: { expiresAt: 'asc' },
    take: batch,
  });
  let cancelled = 0;
  for (const { id } of overdue) {
    try {
      await cancelOrder(id, { role: 'system' }, 'Payment not received in time');
      cancelled++;
    } catch (error) {
      // Paid meanwhile: INVALID_TRANSITION is the expected outcome.
      if ((error as AppError).code !== 'INVALID_TRANSITION') throw error;
    }
  }
  return { found: overdue.length, cancelled };
};

export const assertCanSee = (
  order: { userId: string },
  actor: Extract<Actor, { role: 'customer' } | { role: 'admin' }>
) => {
  if (actor.role === 'customer' && order.userId !== actor.userId) {
    throw new NotFoundError('Order not found');
  }
};

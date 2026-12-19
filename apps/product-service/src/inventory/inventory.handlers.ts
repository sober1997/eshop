import type Redis from 'ioredis';
import {
  envelope,
  topics,
  type LowStock,
  type OrderCancelled,
  type OrderLine,
  type OrderPaid,
  type OrderPlaced,
} from '@packages/libs/events';
import {
  processOnce,
  type EventHandler,
  type EventProducer,
} from '@packages/libs/kafka';
import prisma from '@packages/libs/prisma';
import { productCache } from '../services/product-cache';

// What the catalog does after an order changes stock. Checkout reserves
// stock itself, synchronously and atomically (order-service); these are
// the follow-up effects that may lag by a moment:
//
// - product pages show stock from a 5-minute cache, so the products in an
//   order or a cancellation are evicted and the next view reads MongoDB;
// - vendors are alerted (LowStock event) when a sale leaves a product at
//   or below the threshold, once per product per day;
// - paid orders add to each product's totalSales (the "best sellers"
//   sort), exactly once per event.

export const CONSUMER = 'product-inventory';
const ALERT_TTL_SECONDS = 24 * 60 * 60;

const alertKey = (productId: string) => `lowstock:${productId}`;

const productsIn = (lines: OrderLine[]) =>
  prisma.products.findMany({
    where: { id: { in: [...new Set(lines.map((l) => l.productId))] } },
    select: { id: true, slug: true, title: true, stock: true, shopId: true },
  });

export const createInventoryHandlers = ({
  producer,
  redis,
  lowStockThreshold,
}: {
  producer: Pick<EventProducer, 'send'>;
  redis: Redis;
  lowStockThreshold: number;
}): Record<string, EventHandler> => {
  const alertIfLow = async (
    product: Awaited<ReturnType<typeof productsIn>>[number]
  ) => {
    if (product.stock > lowStockThreshold) return false;
    // One alert per product per day, however many orders follow; the key
    // is cleared when stock comes back above the threshold.
    const first = await redis.set(
      alertKey(product.id),
      '1',
      'EX',
      ALERT_TTL_SECONDS,
      'NX'
    );
    if (!first) return false;
    const alert: LowStock = {
      productId: product.id,
      shopId: product.shopId,
      title: product.title,
      stock: product.stock,
      threshold: lowStockThreshold,
    };
    try {
      await producer.send(topics.inventory, [
        { key: product.id, value: JSON.stringify(envelope('LowStock', alert)) },
      ]);
    } catch (error) {
      // Not sent: free the key so the retry of this event alerts.
      await redis.del(alertKey(product.id));
      throw error;
    }
    return true;
  };

  return {
    OrderPlaced: async (event, { logger }) => {
      const { lines } = event.data as OrderPlaced;
      const products = await productsIn(lines);
      await productCache.invalidate(...products.map((p) => p.slug));
      for (const product of products) {
        if (await alertIfLow(product)) {
          logger.info(
            { productId: product.id, stock: product.stock },
            'low stock alert sent'
          );
        }
      }
    },

    OrderCancelled: async (event) => {
      const { lines } = event.data as OrderCancelled;
      const products = await productsIn(lines);
      await productCache.invalidate(...products.map((p) => p.slug));
      const restocked = products
        .filter((p) => p.stock > lowStockThreshold)
        .map((p) => alertKey(p.id));
      if (restocked.length) await redis.del(...restocked);
    },

    OrderPaid: async (event, { logger }) => {
      const { lines } = event.data as OrderPaid;
      const applied = await processOnce(CONSUMER, event.id, async (tx) => {
        for (const line of lines) {
          // A product deleted since the order has nothing to update.
          await tx.products.updateMany({
            where: { id: line.productId },
            data: { totalSales: { increment: line.quantity } },
          });
        }
      });
      if (!applied) logger.debug('event already processed');
    },
  };
};

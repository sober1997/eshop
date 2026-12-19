import type { Redis } from 'ioredis';

// The cart lives in Redis, one hash per customer: field = product id,
// value = { quantity, color, size }. A cart is written on every click,
// read on every page and thrown away at checkout, so it suits an
// in-memory store; MongoDB holds orders, which must last. The hash is
// kept for 30 days after the last change, then expires on its own.

export type CartEntry = {
  productId: string;
  quantity: number;
  color?: string;
  size?: string;
  addedAt: string;
};

export const MAX_CART_LINES = 50;
export const CART_TTL_SECONDS = 30 * 24 * 60 * 60;

const keyOf = (userId: string) => `cart:${userId}`;

export const createCartStore = (redis: Redis) => ({
  async list(userId: string): Promise<CartEntry[]> {
    const fields = await redis.hgetall(keyOf(userId));
    return Object.entries(fields)
      .map(([productId, value]) => ({ productId, ...JSON.parse(value) }))
      .sort((a, b) => a.addedAt.localeCompare(b.addedAt));
  },

  // Sets the line's quantity (not adds to it), so repeating the request
  // gives the same cart: PUT is idempotent.
  async set(userId: string, entry: Omit<CartEntry, 'addedAt'>) {
    const key = keyOf(userId);
    const existing = await redis.hget(key, entry.productId);
    if (!existing && (await redis.hlen(key)) >= MAX_CART_LINES) {
      return { ok: false as const, reason: 'CART_FULL' as const };
    }
    const addedAt = existing
      ? JSON.parse(existing).addedAt
      : new Date().toISOString();
    const { productId, ...value } = entry;
    await redis
      .multi()
      .hset(key, productId, JSON.stringify({ ...value, addedAt }))
      .expire(key, CART_TTL_SECONDS)
      .exec();
    return { ok: true as const };
  },

  async remove(userId: string, productId: string) {
    return (await redis.hdel(keyOf(userId), productId)) > 0;
  },

  async clear(userId: string) {
    await redis.del(keyOf(userId));
  },
});

export type CartStore = ReturnType<typeof createCartStore>;

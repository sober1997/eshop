import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Redis } from 'ioredis';
import pino from 'pino';
import { Registry } from 'prom-client';
import { io as connect, type Socket } from 'socket.io-client';
import {
  startRedis,
  type StartedRedisContainer,
} from '@packages/testing/containers';
import { envelope } from '@packages/libs/events';
import { createRealtimeServer, type Identity } from './server';

// Two realtime replicas sharing one Redis, as in production: an event
// handled by one replica must reach a client connected to the other.

let redisContainer: StartedRedisContainer;
const cleanup: (() => Promise<unknown> | void)[] = [];

// Tokens are just names here; authentication itself is tested with the
// HTTP middleware it reuses.
const identities: Record<string, Identity> = {
  'seller-a': { role: 'seller', sellerId: 's1', shopId: 'A' },
  'seller-b': { role: 'seller', sellerId: 's2', shopId: 'B' },
  'customer-1': { role: 'customer', userId: 'u1' },
  admin: { role: 'admin', userId: 'x' },
};

const replica = async () => {
  const http: HttpServer = createServer();
  const pub = new Redis(redisContainer.getConnectionUrl());
  const sub = pub.duplicate();
  const realtime = createRealtimeServer(http, {
    authenticate: async (token) => {
      const identity = token && identities[token];
      if (!identity) throw new Error('Access token expired or invalid');
      return identity;
    },
    recentStats: async (shopId) => [
      {
        day: '2026-12-12',
        ordersPlaced: shopId === 'A' ? 7 : 1,
        unitsOrdered: 0,
        grossCents: 0,
        ordersPaid: 0,
        revenueCents: 0,
        ordersCancelled: 0,
      },
    ],
    logger: pino({ level: 'silent' }),
    registry: new Registry(),
    redis: { pub, sub },
    corsOrigins: [],
  });
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  cleanup.push(async () => {
    await realtime.io.close();
    pub.disconnect();
    sub.disconnect();
  });
  const { port } = http.address() as AddressInfo;
  return { ...realtime, url: `http://127.0.0.1:${port}` };
};

const client = (url: string, token?: string) => {
  const socket = connect(url, {
    auth: token ? { token } : {},
    transports: ['websocket'],
    reconnection: false,
  });
  cleanup.push(() => socket.close());
  return socket;
};

// Resolves with the client's joined rooms, or rejects with the refusal.
const ready = (socket: Socket) =>
  new Promise<{ rooms: string[] }>((resolve, reject) => {
    socket.once('ready', resolve);
    socket.once('connect_error', reject);
  });

const next = <T>(socket: Socket, name: string, ms = 3000) =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no ${name}`)), ms);
    socket.once(name, (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });

const received = (socket: Socket, name: string) => {
  const messages: unknown[] = [];
  socket.on(name, (m) => messages.push(m));
  return messages;
};

beforeAll(async () => {
  redisContainer = await startRedis();
}, 120_000);

afterEach(async () => {
  while (cleanup.length) await cleanup.pop()?.();
});

afterAll(async () => {
  await redisContainer?.stop();
});

const placed = envelope('OrderPlaced', {
  orderId: 'o1',
  userId: 'u1',
  totalCents: 300,
  currency: 'usd',
  expiresAt: '',
  shopOrders: [{ shopOrderId: 's1', shopId: 'A', totalCents: 300 }],
  lines: [],
});

describe('realtime-service', () => {
  it('refuses a connection without a valid token', async () => {
    const { url } = await replica();
    await expect(ready(client(url))).rejects.toThrow('unauthorized');
    await expect(ready(client(url, 'forged'))).rejects.toThrow('unauthorized');
  });

  it("joins each account to its own rooms and sends a vendor its shop's stats", async () => {
    const { url } = await replica();
    const seller = client(url, 'seller-a');
    const snapshot = next<{ days: { ordersPlaced: number }[] }>(
      seller,
      'shop:snapshot'
    );
    expect(await ready(seller)).toEqual({ rooms: ['shop:A'] });
    expect((await snapshot).days[0].ordersPlaced).toBe(7);
    expect(await ready(client(url, 'customer-1'))).toEqual({
      rooms: ['user:u1'],
    });
    expect(await ready(client(url, 'admin'))).toEqual({ rooms: ['admins'] });
  });

  it('delivers an event handled by one replica to clients on another', async () => {
    const one = await replica();
    const two = await replica();
    const sellerA = client(two.url, 'seller-a');
    const sellerB = client(two.url, 'seller-b');
    const customer = client(one.url, 'customer-1');
    const admin = client(two.url, 'admin');
    await Promise.all([sellerA, sellerB, customer, admin].map(ready));
    const leakedToB = received(sellerB, 'shop:order');

    const forA = next(sellerA, 'shop:order');
    const forCustomer = next(customer, 'order:updated');
    const forAdmin = next(admin, 'order:updated');
    // Replica one consumes the event; seller A and the admin are on two.
    expect(one.publish(placed)).toBe(3);

    expect(await forA).toMatchObject({ kind: 'placed', orderId: 'o1' });
    expect(await forCustomer).toMatchObject({
      orderId: 'o1',
      status: 'PENDING',
    });
    expect(await forAdmin).toMatchObject({ orderId: 'o1' });
    // Give a wrongly routed message time to arrive before checking.
    await new Promise((r) => setTimeout(r, 200));
    expect(leakedToB).toHaveLength(0);
  });
});

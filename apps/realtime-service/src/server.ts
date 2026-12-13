import type { Server as HttpServer } from 'node:http';
import { createAdapter } from '@socket.io/redis-adapter';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { Counter, Gauge, Histogram, type Registry } from 'prom-client';
import { Server, type Socket } from 'socket.io';
import type { EventEnvelope } from '@packages/libs/events';
import { route, rooms, type ShopStats } from './routing';

export type Identity =
  | { role: 'customer' | 'admin'; userId: string }
  | { role: 'seller'; sellerId: string; shopId?: string };

export type RealtimeDeps = {
  // Checks the access token the way HTTP requests are checked; throws if
  // it is missing, expired, revoked or out of date.
  authenticate(token: string | undefined): Promise<Identity>;
  // A shop's recent daily totals, sent when a vendor connects so the
  // dashboard has numbers before the first push.
  recentStats(shopId: string): Promise<ShopStats[]>;
  logger: Logger;
  registry: Registry;
  // Pub/sub connections for the Redis adapter. With them, an emit on one
  // replica reaches sockets connected to every replica.
  redis?: { pub: Redis; sub: Redis };
  corsOrigins: string[];
};

const ACCESS_COOKIES = ['access_token', 'seller_access_token'];

// The token from the handshake: `auth: { token }` (Socket.IO clients), or
// the access cookie the browser sends with the upgrade request.
const tokenOf = (socket: Socket): string | undefined => {
  const fromAuth = (socket.handshake.auth as { token?: unknown })?.token;
  if (typeof fromAuth === 'string' && fromAuth) return fromAuth;
  const cookies = socket.handshake.headers.cookie ?? '';
  for (const part of cookies.split(';')) {
    const [name, ...value] = part.trim().split('=');
    if (ACCESS_COOKIES.includes(name) && value.length)
      return decodeURIComponent(value.join('='));
  }
  return undefined;
};

const roomsFor = (identity: Identity): string[] => {
  switch (identity.role) {
    case 'customer':
      return [rooms.user(identity.userId)];
    case 'admin':
      return [rooms.admins];
    case 'seller':
      return identity.shopId ? [rooms.shop(identity.shopId)] : [];
  }
};

export const createRealtimeServer = (
  httpServer: HttpServer,
  deps: RealtimeDeps
) => {
  const io = new Server(httpServer, {
    cors: { origin: deps.corsOrigins, credentials: true },
    // Browsers that cannot upgrade fall back to long polling; with several
    // replicas that needs sticky sessions at the load balancer (see the
    // Ingress annotations).
    transports: ['websocket', 'polling'],
  });
  // The adapter subscribes to Redis asynchronously. Until that is done
  // this replica would miss what other replicas broadcast, so handshakes
  // wait for it, and readiness reports it. A PING queued after the
  // adapter's PSUBSCRIBE is answered only once the subscription is active.
  let subscribed: Promise<unknown> = Promise.resolve();
  if (deps.redis) {
    io.adapter(createAdapter(deps.redis.pub, deps.redis.sub));
    subscribed = deps.redis.sub.ping();
  }

  const connections = new Gauge({
    name: 'realtime_connections',
    help: 'Open Socket.IO connections on this replica',
    registers: [deps.registry],
    labelNames: ['role'],
  });
  const emitted = new Counter({
    name: 'realtime_messages_emitted_total',
    help: 'Messages emitted to rooms, by message name',
    registers: [deps.registry],
    labelNames: ['name'],
  });
  const delay = new Histogram({
    name: 'realtime_event_delay_seconds',
    help: 'From the event occurring to its message being emitted',
    registers: [deps.registry],
    buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  });

  // Authentication happens once, in the handshake: an unauthenticated
  // client never gets a connection. Clients cannot choose rooms; the
  // server joins them to the rooms their account allows.
  io.use(async (socket, next) => {
    try {
      await subscribed;
      socket.data.identity = await deps.authenticate(tokenOf(socket));
      next();
    } catch (error) {
      const err = new Error('unauthorized') as Error & { data?: unknown };
      err.data = { message: (error as Error).message };
      next(err);
    }
  });

  io.on('connection', async (socket) => {
    const identity = socket.data.identity as Identity;
    const joined = roomsFor(identity);
    await socket.join(joined);
    connections.inc({ role: identity.role });
    socket.on('disconnect', () => connections.dec({ role: identity.role }));

    if (identity.role === 'seller' && identity.shopId) {
      try {
        socket.emit('shop:snapshot', {
          days: await deps.recentStats(identity.shopId),
        });
      } catch (error) {
        deps.logger.warn({ err: error }, 'could not load the stats snapshot');
      }
    }
    socket.emit('ready', { rooms: joined });
  });

  // Called by the Kafka consumer for every event.
  const publish = (event: EventEnvelope) => {
    const messages = route(event);
    for (const m of messages) {
      io.to(m.room).emit(m.name, m.payload);
      emitted.inc({ name: m.name });
    }
    if (messages.length) {
      delay.observe((Date.now() - Date.parse(event.occurredAt)) / 1000);
    }
    return messages.length;
  };

  // Resolves once this replica receives other replicas' broadcasts.
  const ready = () => subscribed;

  return { io, publish, ready };
};

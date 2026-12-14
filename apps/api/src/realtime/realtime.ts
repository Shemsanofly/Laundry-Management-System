import type { Server as HttpServer } from 'node:http';
import { createAdapter } from '@socket.io/postgres-adapter';
import pg from 'pg';
import { Server } from 'socket.io';
import { env } from '../config/env.js';
import { resolvePrincipal } from '../middleware/authenticate.js';
import { logger } from '../lib/logger.js';

let io: Server | null = null;
let adapterPool: pg.Pool | null = null;

const rooms = {
  tenant: (tenantId: string) => `tenant:${tenantId}`,
  user: (userId: string) => `user:${userId}`,
  session: (sessionId: string) => `session:${sessionId}`,
  customer: (tenantId: string, customerId: string) => `customer:${tenantId}:${customerId}`,
};

/** Socket.IO adapter relaying events between API instances through PostgreSQL. */
export function postgresAdapter(pool: pg.Pool) {
  return createAdapter(pool, {
    tableName: 'socket_io_attachments',
    channelPrefix: 'linenflow_realtime',
    errorHandler: (err) => logger.error({ err }, 'realtime adapter error'),
  });
}

/**
 * Socket.IO server. Clients authenticate with their access token in the handshake
 * (`auth: { token }`). Rooms are joined server-side from the verified principal, so a client can
 * never subscribe to another tenant's events.
 */
export function initRealtime(server: HttpServer): Server {
  io = new Server(server, {
    path: '/api/v1/realtime',
    cors: { origin: env.corsOrigins, credentials: true },
    serveClient: false,
  });

  // With several API instances, events must reach sockets connected to the other instances.
  // REALTIME_ADAPTER=postgres relays them through PostgreSQL LISTEN/NOTIFY (one listening
  // connection per instance; large payloads go through the socket_io_attachments table).
  if (env.REALTIME_ADAPTER === 'postgres') {
    adapterPool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 2 });
    adapterPool.on('error', (err) => logger.error({ err }, 'realtime adapter pool error'));
    io.adapter(postgresAdapter(adapterPool));
    logger.info('realtime: PostgreSQL adapter enabled');
  }

  io.use(async (socket, next) => {
    try {
      const token = (socket.handshake.auth as { token?: unknown }).token;
      if (typeof token !== 'string') return next(new Error('UNAUTHENTICATED'));
      const principal = await resolvePrincipal(token);
      socket.data.userId = principal.userId;
      socket.data.tenantId = principal.tenantId;
      socket.data.sessionId = principal.sessionId;
      socket.data.customerId = principal.customerId;
      next();
    } catch {
      next(new Error('UNAUTHENTICATED'));
    }
  });

  io.on('connection', (socket) => {
    const { tenantId, userId, sessionId, customerId } = socket.data as Record<
      string,
      string | null
    >;
    // Portal accounts never join the workspace room: staff events carry data about every
    // customer. They join their own organisation's room instead.
    const scope = customerId ? rooms.customer(tenantId!, customerId) : rooms.tenant(tenantId!);
    void socket.join([scope, rooms.user(userId!), rooms.session(sessionId!)]);
    logger.debug({ userId, tenantId }, 'realtime client connected');
  });

  return io;
}

export const realtime = {
  toTenant(tenantId: string, event: string, payload: unknown) {
    io?.to(rooms.tenant(tenantId)).emit(event, payload);
  },
  /** Events for the portal users of one customer organisation. */
  toCustomer(tenantId: string, customerId: string, event: string, payload: unknown) {
    io?.to(rooms.customer(tenantId, customerId)).emit(event, payload);
  },
  toUser(userId: string, event: string, payload: unknown) {
    io?.to(rooms.user(userId)).emit(event, payload);
  },
  /** Forcefully disconnects sockets of revoked sessions. */
  disconnectSession(sessionId: string) {
    io?.in(rooms.session(sessionId)).disconnectSockets(true);
  },
  disconnectUser(userId: string) {
    io?.in(rooms.user(userId)).disconnectSockets(true);
  },
  async close() {
    await io?.close();
    io = null;
    await adapterPool?.end();
    adapterPool = null;
  },
};

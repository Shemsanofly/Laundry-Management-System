import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { env } from '../config/env.js';
import { resolvePrincipal } from '../middleware/authenticate.js';
import { logger } from '../lib/logger.js';

let io: Server | null = null;

const rooms = {
  tenant: (tenantId: string) => `tenant:${tenantId}`,
  user: (userId: string) => `user:${userId}`,
  session: (sessionId: string) => `session:${sessionId}`,
  customer: (tenantId: string, customerId: string) => `customer:${tenantId}:${customerId}`,
};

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
  },
};

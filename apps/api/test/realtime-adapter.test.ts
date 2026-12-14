import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import pg from 'pg';
import { Server } from 'socket.io';
import { io as connect, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { postgresAdapter } from '../src/realtime/realtime.js';

/**
 * Two Socket.IO servers stand for two API instances. With the PostgreSQL adapter, an event
 * emitted on one reaches a client connected to the other, including a payload too large for a
 * NOTIFY message (relayed through socket_io_attachments), and disconnecting a room's sockets
 * works across instances (used when a session is revoked).
 */
describe('realtime PostgreSQL adapter', () => {
  const pools: pg.Pool[] = [];
  const servers: { http: HttpServer; io: Server; port: number }[] = [];
  let client: Socket;

  beforeAll(async () => {
    for (let i = 0; i < 2; i++) {
      const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
      pools.push(pool);
      const http = createServer();
      const io = new Server(http);
      io.adapter(postgresAdapter(pool));
      io.on('connection', (socket) => void socket.join('tenant:t-1'));
      await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
      servers.push({ http, io, port: (http.address() as AddressInfo).port });
    }
    client = connect(`http://127.0.0.1:${servers[1]!.port}`, { transports: ['websocket'] });
    await new Promise<void>((resolve) => client.on('connect', resolve));
    // Wait until the first instance knows about the second one.
    await new Promise((resolve) => setTimeout(resolve, 500));
  });

  afterAll(async () => {
    client?.close();
    for (const s of servers) await s.io.close();
    for (const p of pools) await p.end();
  });

  it('delivers an event emitted on another instance', async () => {
    const received = new Promise((resolve) => client.once('order:changed', resolve));
    servers[0]!.io.to('tenant:t-1').emit('order:changed', { id: 'o-1' });
    await expect(received).resolves.toEqual({ id: 'o-1' });
  });

  it('relays payloads larger than a NOTIFY message', async () => {
    const big = { notes: 'x'.repeat(20_000) };
    const received = new Promise((resolve) => client.once('big', resolve));
    servers[0]!.io.to('tenant:t-1').emit('big', big);
    await expect(received).resolves.toEqual(big);
  });

  it('does not deliver to other rooms', async () => {
    let got = false;
    client.once('other', () => (got = true));
    servers[0]!.io.to('tenant:t-2').emit('other', {});
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(got).toBe(false);
  });

  it('disconnects sockets connected to another instance', async () => {
    const disconnected = new Promise((resolve) => client.once('disconnect', resolve));
    servers[0]!.io.in('tenant:t-1').disconnectSockets(true);
    await expect(disconnected).resolves.toBe('io server disconnect');
  });
});

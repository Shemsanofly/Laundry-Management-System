/**
 * Offline sync and conflict handling (Phase 4 exit criterion).
 *
 * Phones queue actions while offline and replay them later, possibly more than once (a lost
 * response), possibly after someone else has acted on the same record. These tests replay what the
 * web outbox sends: an `Idempotency-Key` per action, `fromStatus` instead of a version for order
 * moves, device times, and signatures/photos as data URLs.
 */
import { randomUUID } from 'node:crypto';
import type request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { purgeIdempotencyRecords } from '../src/lib/idempotency.js';
import { prisma } from '../src/lib/prisma.js';
import { api, createTenant, createUser, login, type Session } from './helpers.js';
import { countsFor, createOrder, expectStatus, seedOps, type OpsFixture } from './ops-fixtures.js';

const PNG_1PX =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const SIGNATURE = `data:image/png;base64,${PNG_1PX}`;
const NOT_AN_IMAGE = `data:image/png;base64,${Buffer.from('definitely not a png file').toString('base64')}`;

let t: Awaited<ReturnType<typeof createTenant>>;
let owner: Session;
let driver: Session;
let otherDriver: Session;
let driverId: string;
let otherDriverId: string;
let f: OpsFixture;

const key = () => randomUUID();
const today = () => new Date().toISOString().slice(0, 10);

function withKey(r: request.Test, k: string) {
  return r.set('Idempotency-Key', k);
}

beforeAll(async () => {
  t = await createTenant('offline');
  owner = await login(t.slug, t.email);
  const d = await createUser(t.tenant.id, 'driver');
  driverId = d.id;
  driver = await login(t.slug, d.email);
  const d2 = await createUser(t.tenant.id, 'driver');
  otherDriverId = d2.id;
  otherDriver = await login(t.slug, d2.email);
  f = await seedOps(owner);
});

/** A started collection run for a new order, driven by `driverUserId`. */
async function startedCollection(driverUserId = driverId, as: Session = driver, extraStops = 0) {
  const order = await createOrder(owner, f, t.branch.id, { sheets: 10, towels: 5 });
  const extra = [];
  for (let i = 0; i < extraStops; i++) extra.push(await createOrder(owner, f, t.branch.id));
  const run = expectStatus(
    await owner.auth(api().post('/api/v1/runs')).send({
      branchId: t.branch.id,
      scheduledDate: today(),
      driverId: driverUserId,
      stops: [order, ...extra].map((o) => ({ orderId: o.id, type: 'COLLECTION' })),
    }),
    201,
  );
  expectStatus(await as.auth(api().post(`/api/v1/runs/${run.id}/start`)), 200);
  const stop = run.stops.find((s: any) => s.order.id === order.id);
  return { order, run, stop, url: `/api/v1/runs/${run.id}/stops/${stop.id}/complete` };
}

describe('replayed actions', () => {
  it('a stop completion replayed with the same key returns the first result and acts once', async () => {
    const { order, run, stop, url } = await startedCollection();
    // The run started an hour ago; the phone captured the hand-over ten minutes ago, offline.
    await prisma.deliveryRun.update({
      where: { id: run.id },
      data: { startedAt: new Date(Date.now() - 3_600_000) },
    });
    const capturedAt = new Date(Date.now() - 600_000).toISOString();
    const k = key();
    const body = {
      outcome: 'COMPLETED',
      recipientName: 'Juma (store keeper)',
      counts: countsFor(order, [10, 5]),
      signature: SIGNATURE,
      photos: [SIGNATURE],
      capturedAt,
    };
    const first = await withKey(driver.auth(api().post(url)), k).send(body);
    expectStatus(first, 200);
    expect(first.headers['idempotent-replayed']).toBeUndefined();
    const second = await withKey(driver.auth(api().post(url)), k).send(body);
    expectStatus(second, 200);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(second.body).toEqual(first.body);

    const history = await prisma.orderStatusHistory.count({
      where: { orderId: order.id, toStatus: 'COLLECTED' },
    });
    expect(history).toBe(1);
    expect(
      await prisma.linenCountEvent.count({ where: { orderId: order.id, checkpoint: 'COLLECTED' } }),
    ).toBe(2);
    const done = first.body.stops.find((s: any) => s.id === stop.id);
    expect(done.signatureUrl).toMatch(/^\/api\/v1\/files\//);
    expect(done.photos).toHaveLength(1);
    expect(done.signedAt).toBe(done.completedAt);
    // The device time is kept: the capture happened before it synced.
    expect(done.completedAt).toBe(capturedAt);

    // The signature link works without a bearer token (it is signed and expires).
    const img = await api().get(done.signatureUrl);
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toBe('image/png');
  });

  it('refuses a key reused for a different request', async () => {
    const { order, url } = await startedCollection();
    const k = key();
    expectStatus(
      await withKey(driver.auth(api().post(url)), k).send({
        outcome: 'COMPLETED',
        counts: countsFor(order, [10, 5]),
      }),
      200,
    );
    const reused = await withKey(driver.auth(api().post(url)), k).send({
      outcome: 'COMPLETED',
      counts: countsFor(order, [9, 5]),
    });
    expect(reused.status).toBe(422);
    expect(reused.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('keys are per user: the same key from two people does not collide', async () => {
    const receptionist = await createUser(t.tenant.id, 'receptionist');
    const r = await login(t.slug, receptionist.email);
    const a = await createOrder(owner, f, t.branch.id, { initialStatus: 'RECEIVED' });
    const b = await createOrder(owner, f, t.branch.id, { initialStatus: 'RECEIVED' });
    const k = key();
    const one = await withKey(owner.auth(api().post(`/api/v1/orders/${a.id}/transition`)), k).send({
      to: 'COUNTED_SORTED',
      fromStatus: 'RECEIVED',
    });
    const two = await withKey(r.auth(api().post(`/api/v1/orders/${b.id}/transition`)), k).send({
      to: 'COUNTED_SORTED',
      fromStatus: 'RECEIVED',
    });
    expect(expectStatus(one, 200).status).toBe('COUNTED_SORTED');
    expect(expectStatus(two, 200).id).toBe(b.id);
    expect(two.headers['idempotent-replayed']).toBeUndefined();
  });

  it('rejects malformed keys', async () => {
    const a = await createOrder(owner, f, t.branch.id, { initialStatus: 'RECEIVED' });
    const res = await withKey(
      owner.auth(api().post(`/api/v1/orders/${a.id}/transition`)),
      'bad key!',
    ).send({
      to: 'COUNTED_SORTED',
      fromStatus: 'RECEIVED',
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('IDEMPOTENCY_KEY_INVALID');
  });

  it('purges records past the retention period', async () => {
    const old = await prisma.idempotencyRecord.create({
      data: {
        tenantId: t.tenant.id,
        userId: t.owner.id,
        key: `old-${randomUUID()}`,
        method: 'POST',
        path: '/x',
        requestHash: '0'.repeat(64),
        status: 'COMPLETED',
        createdAt: new Date(Date.now() - 8 * 86_400_000),
      },
    });
    const fresh = await prisma.idempotencyRecord.create({
      data: {
        tenantId: t.tenant.id,
        userId: t.owner.id,
        key: `new-${randomUUID()}`,
        method: 'POST',
        path: '/x',
        requestHash: '0'.repeat(64),
        status: 'COMPLETED',
      },
    });
    expect(await purgeIdempotencyRecords()).toBeGreaterThanOrEqual(1);
    expect(await prisma.idempotencyRecord.findUnique({ where: { id: old.id } })).toBeNull();
    expect(await prisma.idempotencyRecord.findUnique({ where: { id: fresh.id } })).not.toBeNull();
  });
});

describe('conflicts between devices', () => {
  it('two devices completing the same stop: the second gets STOP_DONE and nothing doubles', async () => {
    const { order, url } = await startedCollection(driverId, driver, 1);
    const body = { outcome: 'COMPLETED', counts: countsFor(order, [10, 5]) };
    // Phone A (the driver) syncs first; the dispatcher recorded it from the office too.
    expectStatus(await withKey(driver.auth(api().post(url)), key()).send(body), 200);
    const late = await withKey(owner.auth(api().post(url)), key()).send(body);
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('STOP_DONE');
    expect(
      await prisma.orderStatusHistory.count({
        where: { orderId: order.id, toStatus: 'COLLECTED' },
      }),
    ).toBe(1);
  });

  it('a late record of a stop on a run that has since closed still reads STOP_DONE', async () => {
    // A one-stop run closes itself when its stop is recorded.
    const { order, run, url } = await startedCollection();
    const body = { outcome: 'COMPLETED', counts: countsFor(order, [10, 5]) };
    expectStatus(await withKey(owner.auth(api().post(url)), key()).send(body), 200);
    expect((await prisma.deliveryRun.findUniqueOrThrow({ where: { id: run.id } })).status).toBe(
      'COMPLETED',
    );
    const late = await withKey(driver.auth(api().post(url)), key()).send(body);
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('STOP_DONE');
  });

  it('order moves captured offline apply in order using fromStatus', async () => {
    const o = await createOrder(owner, f, t.branch.id, { initialStatus: 'RECEIVED' });
    const steps = [
      ['RECEIVED', 'COUNTED_SORTED'],
      ['COUNTED_SORTED', 'WASHING'],
      ['WASHING', 'DRYING'],
    ] as const;
    let last: any;
    for (const [from, to] of steps) {
      last = expectStatus(
        await withKey(owner.auth(api().post(`/api/v1/orders/${o.id}/transition`)), key()).send({
          to,
          fromStatus: from,
        }),
        200,
      );
    }
    expect(last.status).toBe('DRYING');
    expect(last.version).toBe(o.version + 3);
  });

  it('a stale fromStatus is a conflict that reports the current status and changes nothing', async () => {
    const o = await createOrder(owner, f, t.branch.id, { initialStatus: 'RECEIVED' });
    // Someone else sorted it while the phone was offline.
    expectStatus(
      await owner
        .auth(api().post(`/api/v1/orders/${o.id}/transition`))
        .send({ to: 'COUNTED_SORTED', version: o.version }),
      200,
    );
    const stale = await withKey(
      owner.auth(api().post(`/api/v1/orders/${o.id}/transition`)),
      key(),
    ).send({
      to: 'COUNTED_SORTED',
      fromStatus: 'RECEIVED',
    });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('ORDER_STATE_CONFLICT');
    expect(stale.body.error.details[0]).toMatchObject({
      path: 'status',
      message: 'COUNTED_SORTED',
    });
    const now = expectStatus(await owner.auth(api().get(`/api/v1/orders/${o.id}`)), 200);
    expect(now.version).toBe(o.version + 1);
    // The conflict is stored like any 4xx: replaying it gives the same answer.
    const k = key();
    const a = await withKey(owner.auth(api().post(`/api/v1/orders/${o.id}/transition`)), k).send({
      to: 'WASHING',
      fromStatus: 'RECEIVED',
    });
    const b = await withKey(owner.auth(api().post(`/api/v1/orders/${o.id}/transition`)), k).send({
      to: 'WASHING',
      fromStatus: 'RECEIVED',
    });
    expect(a.status).toBe(409);
    expect(b.status).toBe(409);
    expect(b.headers['idempotent-replayed']).toBe('true');
  });

  it('requires exactly one of version and fromStatus', async () => {
    const o = await createOrder(owner, f, t.branch.id, { initialStatus: 'RECEIVED' });
    const both = await owner
      .auth(api().post(`/api/v1/orders/${o.id}/transition`))
      .send({ to: 'COUNTED_SORTED', version: o.version, fromStatus: 'RECEIVED' });
    const neither = await owner
      .auth(api().post(`/api/v1/orders/${o.id}/transition`))
      .send({ to: 'COUNTED_SORTED' });
    expect(both.status).toBe(422);
    expect(neither.status).toBe(422);
  });
});

describe('proof of hand-over validation', () => {
  it('rejects signatures and photos that are not real images, and leaves the stop pending', async () => {
    const { order, run, url } = await startedCollection();
    const base = { outcome: 'COMPLETED', counts: countsFor(order, [10, 5]) };
    const badSignature = await driver
      .auth(api().post(url))
      .send({ ...base, signature: NOT_AN_IMAGE });
    expect(badSignature.status).toBe(415);
    expect(badSignature.body.error.code).toBe('SIGNATURE_INVALID');
    const badPhoto = await driver.auth(api().post(url)).send({
      ...base,
      photos: [`data:image/jpeg;base64,${Buffer.from('nope').toString('base64')}`],
    });
    expect(badPhoto.status).toBe(415);
    expect(badPhoto.body.error.code).toBe('PHOTO_INVALID');
    const huge = `data:image/png;base64,${Buffer.concat([
      Buffer.from(PNG_1PX, 'base64'),
      Buffer.alloc(320_000),
    ]).toString('base64')}`;
    const tooBig = await driver.auth(api().post(url)).send({ ...base, signature: huge });
    expect([413, 422]).toContain(tooBig.status);
    const fourPhotos = await driver
      .auth(api().post(url))
      .send({ ...base, photos: [SIGNATURE, SIGNATURE, SIGNATURE, SIGNATURE] });
    expect(fourPhotos.status).toBe(422);
    const r = expectStatus(await driver.auth(api().get(`/api/v1/runs/${run.id}`)), 200);
    expect(r.stops[0].status).toBe('PENDING');
    expect(await prisma.attachment.count({ where: { entityId: r.stops[0].id } })).toBe(0);
  });

  it('a failed stop cannot carry a signature', async () => {
    const { url } = await startedCollection();
    const res = await driver
      .auth(api().post(url))
      .send({ outcome: 'FAILED', failureReason: 'Gate closed', signature: SIGNATURE });
    expect(res.status).toBe(400);
  });
});

describe('labels and scans', () => {
  let order: any;
  let bags: any[];

  beforeAll(async () => {
    order = await createOrder(owner, f, t.branch.id, { initialStatus: 'RECEIVED' });
    order = expectStatus(
      await owner
        .auth(api().post(`/api/v1/orders/${order.id}/bags`))
        .send({ count: 3, label: 'Towels' }),
      201,
    );
    bags = order.bags;
  });

  it('numbers bags after the order and prints tags', async () => {
    expect(bags.map((b) => b.code)).toEqual([
      `${order.orderNumber}-B01`,
      `${order.orderNumber}-B02`,
      `${order.orderNumber}-B03`,
    ]);
    for (const path of ['labels.pdf', 'collection-receipt.pdf']) {
      const res = await owner
        .auth(api().get(`/api/v1/orders/${order.id}/${path}`))
        .buffer(true)
        .parse((r, cb) => {
          const chunks: Buffer[] = [];
          r.on('data', (c: Buffer) => chunks.push(c));
          r.on('end', () => cb(null, Buffer.concat(chunks)));
        });
      expect(res.status).toBe(200);
      expect((res.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    }
  });

  it('resolves bag, order and lower-case codes with the moves the user may make', async () => {
    const bag = expectStatus(
      await owner.auth(
        api().get('/api/v1/scan/resolve').query({ code: bags[1].code.toLowerCase() }),
      ),
      200,
    );
    expect(bag.kind).toBe('BAG');
    expect(bag.bag.sequence).toBe(2);
    expect(bag.order.nextStatuses).toEqual(['COUNTED_SORTED']);
    expect(bag.order.suggestedCheckpoint).toBe('SORTED');
    const o = expectStatus(
      await owner.auth(api().get('/api/v1/scan/resolve').query({ code: order.orderNumber })),
      200,
    );
    expect(o.kind).toBe('ORDER');
    expect(o.order.bags).toHaveLength(3);
    const none = await owner.auth(api().get('/api/v1/scan/resolve').query({ code: 'NOPE-123' }));
    expect(none.status).toBe(404);
  });

  it('stores a replayed scan once and keeps the latest checkpoint on the bag', async () => {
    const clientEventId = randomUUID();
    const body = {
      code: bags[0].code,
      checkpoint: 'RECEIVED',
      scannedAt: new Date(Date.now() - 120_000).toISOString(),
      clientEventId,
    };
    const a = expectStatus(await owner.auth(api().post('/api/v1/scan-events')).send(body), 201);
    const b = expectStatus(await owner.auth(api().post('/api/v1/scan-events')).send(body), 201);
    expect(b.id).toBe(a.id);
    expect(await prisma.scanEvent.count({ where: { clientEventId } })).toBe(1);
    // An older scan that syncs later does not overwrite the newer state.
    expectStatus(
      await owner.auth(api().post('/api/v1/scan-events')).send({
        ...body,
        checkpoint: 'COLLECTED',
        scannedAt: new Date(Date.now() - 3_600_000).toISOString(),
        clientEventId: randomUUID(),
      }),
      201,
    );
    const now = expectStatus(await owner.auth(api().get(`/api/v1/orders/${order.id}`)), 200);
    expect(now.bags[0].lastCheckpoint).toBe('RECEIVED');
    const trail = expectStatus(
      await owner.auth(api().get(`/api/v1/orders/${order.id}/scans`)),
      200,
    );
    expect(trail.data).toHaveLength(2);
    expect(trail.data[0].bag.code).toBe(bags[0].code);
  });

  it('clamps future device times and refuses scans older than a week', async () => {
    const future = expectStatus(
      await owner.auth(api().post('/api/v1/scan-events')).send({
        code: order.orderNumber,
        checkpoint: 'SORTED',
        scannedAt: new Date(Date.now() + 3_600_000).toISOString(),
        clientEventId: randomUUID(),
      }),
      201,
    );
    expect(Date.parse(future.scannedAt)).toBeLessThanOrEqual(Date.now());
    const old = await owner.auth(api().post('/api/v1/scan-events')).send({
      code: order.orderNumber,
      checkpoint: 'SORTED',
      scannedAt: new Date(Date.now() - 8 * 86_400_000).toISOString(),
      clientEventId: randomUUID(),
    });
    expect(old.status).toBe(422);
    expect(old.body.error.code).toBe('SCAN_TOO_OLD');
  });

  it('keeps the history of scanned bags', async () => {
    const res = await owner.auth(api().delete(`/api/v1/orders/${order.id}/bags/${bags[0].id}`));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('BAG_SCANNED');
    const ok = expectStatus(
      await owner.auth(api().delete(`/api/v1/orders/${order.id}/bags/${bags[2].id}`)),
      200,
    );
    expect(ok.bags).toHaveLength(2);
  });

  it('drivers resolve and scan only orders on their own runs', async () => {
    const { order: mine } = await startedCollection();
    const res = expectStatus(
      await driver.auth(api().get('/api/v1/scan/resolve').query({ code: mine.orderNumber })),
      200,
    );
    expect(res.order.nextStatuses).toEqual([]); // drivers move orders from the run screen
    const theirs = await otherDriver.auth(
      api().get('/api/v1/scan/resolve').query({ code: mine.orderNumber }),
    );
    expect(theirs.status).toBe(404);
    const unrelated = await driver.auth(
      api().get('/api/v1/scan/resolve').query({ code: bags[0].code }),
    );
    expect(unrelated.status).toBe(404);
    const scan = await otherDriver.auth(api().post('/api/v1/scan-events')).send({
      code: mine.orderNumber,
      checkpoint: 'COLLECTED',
      scannedAt: new Date().toISOString(),
      clientEventId: randomUUID(),
    });
    expect(scan.status).toBe(404);
    expect(otherDriverId).not.toBe(driverId);
  });

  it('resolves a batch code and prints its tag', async () => {
    const batch = await prisma.productionBatch.create({
      data: {
        tenantId: t.tenant.id,
        branchId: t.branch.id,
        batchNumber: `BAT-TEST-${randomUUID().slice(0, 6).toUpperCase()}`,
        stage: 'WASH',
      },
    });
    await prisma.productionBatchOrder.create({
      data: { tenantId: t.tenant.id, batchId: batch.id, orderId: order.id },
    });
    const res = expectStatus(
      await owner.auth(api().get('/api/v1/scan/resolve').query({ code: batch.batchNumber })),
      200,
    );
    expect(res.kind).toBe('BATCH');
    expect(res.batch.orders.map((o: any) => o.id)).toEqual([order.id]);
    const label = await owner
      .auth(api().get(`/api/v1/batches/${batch.id}/label.pdf`))
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(label.status).toBe(200);
    expect((label.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('codes from another workspace read as not found', async () => {
    const other = await createTenant('offline-x');
    const s = await login(other.slug, other.email);
    const res = await s.auth(api().get('/api/v1/scan/resolve').query({ code: bags[0].code }));
    expect(res.status).toBe(404);
    const scan = await s.auth(api().post('/api/v1/scan-events')).send({
      code: bags[0].code,
      checkpoint: 'RECEIVED',
      scannedAt: new Date().toISOString(),
      clientEventId: randomUUID(),
    });
    expect(scan.status).toBe(404);
    const bagEdit = await s.auth(api().post(`/api/v1/orders/${order.id}/bags`)).send({ count: 1 });
    expect(bagEdit.status).toBe(404);
  });
});

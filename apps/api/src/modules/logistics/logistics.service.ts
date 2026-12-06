import {
  SIGNATURE_MAX_BYTES,
  STOP_PHOTO_MAX_BYTES,
  type OrderStatus,
  type runCreateSchema,
  type runUpdateSchema,
  type stopCompleteSchema,
  type vehicleInputSchema,
  type vehicleUpdateSchema,
} from '@linenflow/shared';
import type { Prisma, Vehicle } from '@prisma/client';
import type { z } from 'zod';
import { auditByUser, diff } from '../../lib/audit.js';
import { formatDateOnly, parseDateOnly } from '../../lib/dates.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { weightOrNull } from '../../lib/money.js';
import { nextDocumentNumber } from '../../lib/numbering.js';
import { isUniqueViolation } from '../../lib/prisma.js';
import type { RequestMeta } from '../../lib/request-meta.js';
import type { TenantTx } from '../../lib/tenant-db.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import { realtime } from '../../realtime/realtime.js';
import { notifyUsers } from '../notifications/notification.service.js';
import { toLocationDto } from '../customers/customers.service.js';
import { canUseBranch, performTransition, publishOrderEffects } from '../orders/orders.service.js';
import { decodeImage, stageImages, type DecodedImage } from '../scanning/images.js';
import {
  STOP_PHOTO_ENTITY,
  STOP_SIGNATURE_ENTITY,
  stopProofs,
  type StopProof,
} from '../scanning/proof.js';

// ── Vehicles ───────────────────────────────────────────────────────────────

export function toVehicleDto(v: Vehicle) {
  return {
    id: v.id,
    registration: v.registration,
    description: v.description,
    capacityKg: weightOrNull(v.capacityKg),
    isActive: v.isActive,
  };
}

function registrationTaken(err: unknown): never {
  if (isUniqueViolation(err, 'registration')) {
    throw conflict('Another vehicle already has this registration', 'VEHICLE_REGISTRATION_TAKEN');
  }
  throw err;
}

export async function listVehicles(auth: AuthContext, includeInactive: boolean) {
  const rows = await auth.db.vehicle.findMany({
    where: includeInactive ? {} : { isActive: true },
    orderBy: [{ isActive: 'desc' }, { registration: 'asc' }],
  });
  return { data: rows.map(toVehicleDto) };
}

export async function createVehicle(
  auth: AuthContext,
  input: z.output<typeof vehicleInputSchema>,
  meta: RequestMeta,
) {
  try {
    const v = await auth.db.$transaction(async (tx) => {
      const created = await tx.vehicle.create({
        data: {
          tenantId: auth.tenantId,
          registration: input.registration,
          description: input.description ?? null,
          capacityKg: input.capacityKg ?? null,
          isActive: input.isActive,
        },
      });
      await auditByUser(tx, auth, meta, 'vehicle.created', 'vehicle', created.id, {
        registration: created.registration,
      });
      return created;
    });
    return toVehicleDto(v);
  } catch (err) {
    registrationTaken(err);
  }
}

export async function updateVehicle(
  auth: AuthContext,
  id: string,
  input: z.output<typeof vehicleUpdateSchema>,
  meta: RequestMeta,
) {
  const before = await auth.db.vehicle.findFirst({ where: { id } });
  if (!before) throw notFound('Vehicle');
  try {
    const v = await auth.db.$transaction(async (tx) => {
      const updated = await tx.vehicle.update({ where: { id }, data: input });
      await auditByUser(
        tx,
        auth,
        meta,
        'vehicle.updated',
        'vehicle',
        id,
        diff(before, input as Partial<Vehicle>, [
          'registration',
          'description',
          'capacityKg',
          'isActive',
        ]),
      );
      return updated;
    });
    return toVehicleDto(v);
  } catch (err) {
    registrationTaken(err);
  }
}

export async function deleteVehicle(auth: AuthContext, id: string, meta: RequestMeta) {
  const v = await auth.db.vehicle.findFirst({
    where: { id },
    include: { _count: { select: { runs: true } } },
  });
  if (!v) throw notFound('Vehicle');
  if (v._count.runs > 0) {
    throw conflict('This vehicle has delivery runs. Deactivate it instead.', 'VEHICLE_IN_USE');
  }
  await auth.db.$transaction(async (tx) => {
    await tx.vehicle.delete({ where: { id } });
    await auditByUser(tx, auth, meta, 'vehicle.deleted', 'vehicle', id, {
      registration: v.registration,
    });
  });
}

// ── Runs ───────────────────────────────────────────────────────────────────

const ref = { select: { id: true, code: true, name: true } } as const;

const runInclude = {
  branch: ref,
  driver: { select: { id: true, name: true } },
  vehicle: { select: { id: true, registration: true } },
  stops: { select: { status: true } },
} satisfies Prisma.DeliveryRunInclude;
type RunRow = Prisma.DeliveryRunGetPayload<{ include: typeof runInclude }>;

const stopInclude = {
  order: {
    include: {
      customer: ref,
      location: true,
      items: {
        include: { service: { select: { name: true } }, linenCategory: { select: { name: true } } },
        orderBy: { sortOrder: 'asc' },
      },
    },
  },
} satisfies Prisma.DeliveryStopInclude;
type StopRow = Prisma.DeliveryStopGetPayload<{ include: typeof stopInclude }>;

function toRunSummary(r: RunRow) {
  return {
    id: r.id,
    runNumber: r.runNumber,
    scheduledDate: formatDateOnly(r.scheduledDate),
    status: r.status,
    branch: r.branch,
    driver: r.driver,
    vehicle: r.vehicle,
    stopCount: r.stops.length,
    completedStops: r.stops.filter((s) => s.status !== 'PENDING').length,
    startedAt: r.startedAt?.toISOString() ?? null,
    completedAt: r.completedAt?.toISOString() ?? null,
    notes: r.notes,
  };
}

function toStopDto(s: StopRow, proof: StopProof | undefined) {
  return {
    id: s.id,
    sequence: s.sequence,
    type: s.type,
    status: s.status,
    recipientName: s.recipientName,
    failureReason: s.failureReason,
    notes: s.notes,
    completedAt: s.completedAt?.toISOString() ?? null,
    signedAt: proof?.signedAt ?? null,
    signatureUrl: proof?.signatureUrl ?? null,
    photos: proof?.photos ?? [],
    order: {
      id: s.order.id,
      orderNumber: s.order.orderNumber,
      status: s.order.status,
      version: s.order.version,
      customer: s.order.customer,
      location: s.order.location ? toLocationDto(s.order.location) : null,
      items: s.order.items.map((i) => ({
        id: i.id,
        label: `${i.linenCategory.name} · ${i.service.name}`,
        qtyExpected: i.qtyExpected,
        qtyCollected: i.qtyCollected,
        qtyReceived: i.qtyReceived,
        qtyDelivered: i.qtyDelivered,
      })),
    },
  };
}

/** Staff with `logistics.view` see every run in their branches; drivers see only their own. */
function runScope(auth: AuthContext): Prisma.DeliveryRunWhereInput {
  const branches = auth.allBranches ? {} : { branchId: { in: auth.branchIds } };
  if (auth.permissions.has('logistics.view')) return branches;
  return { ...branches, driverId: auth.userId };
}

async function loadRun(auth: AuthContext, id: string) {
  const r = await auth.db.deliveryRun.findFirst({ where: { id, ...runScope(auth) } });
  if (!r) throw notFound('Delivery run');
  return r;
}

/** Changing a run's progress: dispatch staff (`logistics.edit`) or the run's own driver. */
function assertCanOperate(auth: AuthContext, run: { driverId: string }) {
  if (auth.permissions.has('logistics.edit')) return;
  if (auth.permissions.has('logistics.view_assigned') && run.driverId === auth.userId) return;
  throw forbidden('Only dispatch staff or the assigned driver can update this run');
}

export async function listRuns(
  auth: AuthContext,
  q: { from?: string; to?: string; status?: RunRow['status']; driverId?: string },
) {
  const rows = await auth.db.deliveryRun.findMany({
    where: {
      ...runScope(auth),
      ...(q.status ? { status: q.status } : {}),
      ...(q.driverId ? { driverId: q.driverId } : {}),
      ...(q.from || q.to
        ? {
            scheduledDate: {
              ...(q.from ? { gte: parseDateOnly(q.from) } : {}),
              ...(q.to ? { lte: parseDateOnly(q.to) } : {}),
            },
          }
        : {}),
    },
    include: runInclude,
    orderBy: [{ scheduledDate: 'desc' }, { runNumber: 'desc' }],
    take: 300,
  });
  return { data: rows.map(toRunSummary) };
}

export async function getRun(auth: AuthContext, id: string) {
  const r = await auth.db.deliveryRun.findFirst({
    where: { id, ...runScope(auth) },
    include: runInclude,
  });
  if (!r) throw notFound('Delivery run');
  const stops = await auth.db.deliveryStop.findMany({
    where: { runId: id },
    include: stopInclude,
    orderBy: { sequence: 'asc' },
  });
  const proofs = await stopProofs(auth.db, stops);
  return { ...toRunSummary(r), stops: stops.map((s) => toStopDto(s, proofs.get(s.id))) };
}

/**
 * A driver can work a run when they have no branch restriction or are assigned to the run's
 * branch; otherwise they could not see the run they were given.
 */
const worksAtBranch = (branchId: string) => ({
  OR: [{ branches: { none: {} } }, { branches: { some: { branchId } } }],
});

/**
 * Staff who can be assigned as drivers (their role grants `logistics.view_assigned`), optionally
 * only those who can work runs of one branch.
 */
export async function listDrivers(auth: AuthContext, branchId?: string) {
  const users = await auth.db.user.findMany({
    where: {
      status: 'ACTIVE',
      deletedAt: null,
      ...(branchId ? worksAtBranch(branchId) : {}),
      role: {
        audience: 'STAFF',
        isProtected: false,
        permissions: { some: { permissionKey: 'logistics.view_assigned' } },
      },
    },
    select: { id: true, name: true },
    orderBy: { name: 'asc' },
  });
  return { data: users };
}

const COLLECTABLE: OrderStatus[] = ['SCHEDULED_COLLECTION'];
const DELIVERABLE: OrderStatus[] = ['READY_FOR_DELIVERY', 'PARTIALLY_DELIVERED'];

async function assertDriver(auth: AuthContext, driverId: string, branchId: string) {
  const driver = await auth.db.user.findFirst({
    where: { id: driverId, status: 'ACTIVE', deletedAt: null, role: { audience: 'STAFF' } },
    select: { branches: { select: { branchId: true } } },
  });
  if (!driver) throw badRequest('Driver not found or inactive');
  if (driver.branches.length && !driver.branches.some((b) => b.branchId === branchId))
    throw badRequest('This driver is not assigned to the run’s branch');
}

async function assertVehicle(auth: AuthContext, vehicleId: string | null | undefined) {
  if (!vehicleId) return;
  const v = await auth.db.vehicle.findFirst({ where: { id: vehicleId, isActive: true } });
  if (!v) throw badRequest('Vehicle not found or inactive');
}

export async function createRun(
  auth: AuthContext,
  input: z.output<typeof runCreateSchema>,
  meta: RequestMeta,
) {
  if (!canUseBranch(auth, input.branchId)) throw forbidden('You cannot plan runs for this branch');
  const branch = await auth.db.branch.findFirst({ where: { id: input.branchId, isActive: true } });
  if (!branch) throw badRequest('Branch not found or inactive');
  await assertDriver(auth, input.driverId, input.branchId);
  await assertVehicle(auth, input.vehicleId);
  const keys = input.stops.map((s) => `${s.orderId}:${s.type}`);
  if (new Set(keys).size !== keys.length) throw badRequest('An order appears twice on the run');

  const orderIds = [...new Set(input.stops.map((s) => s.orderId))];
  const orders = await auth.db.laundryOrder.findMany({
    where: { id: { in: orderIds }, branchId: input.branchId },
    select: { id: true, orderNumber: true, status: true },
  });
  if (orders.length !== orderIds.length) {
    throw badRequest('Every order must belong to the run’s branch');
  }
  for (const stop of input.stops) {
    const o = orders.find((x) => x.id === stop.orderId)!;
    const allowed = stop.type === 'COLLECTION' ? COLLECTABLE : DELIVERABLE;
    if (!allowed.includes(o.status)) {
      throw conflict(
        `${o.orderNumber} is not ready for ${stop.type === 'COLLECTION' ? 'collection' : 'delivery'}`,
        'ORDER_NOT_READY',
      );
    }
  }
  const busy = await auth.db.deliveryStop.findFirst({
    where: {
      orderId: { in: orderIds },
      status: 'PENDING',
      run: { status: { in: ['PLANNED', 'IN_PROGRESS'] } },
    },
    include: { order: { select: { orderNumber: true } }, run: { select: { runNumber: true } } },
  });
  if (busy) {
    throw conflict(
      `${busy.order.orderNumber} is already on run ${busy.run.runNumber}`,
      'ORDER_ON_RUN',
    );
  }

  const run = await auth.db.$transaction(async (tx) => {
    const runNumber = await nextDocumentNumber(tx, auth.tenantId, 'run', 'RUN');
    const r = await tx.deliveryRun.create({
      data: {
        tenantId: auth.tenantId,
        branchId: input.branchId,
        runNumber,
        scheduledDate: parseDateOnly(input.scheduledDate),
        driverId: input.driverId,
        vehicleId: input.vehicleId ?? null,
        notes: input.notes ?? null,
        createdById: auth.userId,
      },
    });
    await tx.deliveryStop.createMany({
      data: input.stops.map((s, index) => ({
        tenantId: auth.tenantId,
        runId: r.id,
        orderId: s.orderId,
        type: s.type,
        sequence: index + 1,
      })),
    });
    await auditByUser(tx, auth, meta, 'run.created', 'delivery_run', r.id, {
      runNumber,
      driverId: input.driverId,
      stops: input.stops.length,
    });
    return r;
  });
  if (input.driverId !== auth.userId) {
    await notifyUsers({
      tenantId: auth.tenantId,
      userIds: [input.driverId],
      type: 'logistics.run_assigned',
      title: `Run ${run.runNumber} assigned to you`,
      body: `${input.stops.length} stop(s) on ${input.scheduledDate}.`,
      link: `/logistics/runs/${run.id}`,
      params: { run: run.runNumber, count: input.stops.length, date: input.scheduledDate },
    });
  }
  return getRun(auth, run.id);
}

export async function updateRun(
  auth: AuthContext,
  id: string,
  input: z.output<typeof runUpdateSchema>,
  meta: RequestMeta,
) {
  const run = await loadRun(auth, id);
  if (run.status !== 'PLANNED')
    throw conflict('Only planned runs can be changed', 'RUN_NOT_PLANNED');
  if (input.driverId) await assertDriver(auth, input.driverId, run.branchId);
  await assertVehicle(auth, input.vehicleId);
  await auth.db.$transaction(async (tx) => {
    await tx.deliveryRun.update({
      where: { id },
      data: {
        ...input,
        scheduledDate: input.scheduledDate ? parseDateOnly(input.scheduledDate) : undefined,
      },
    });
    await auditByUser(tx, auth, meta, 'run.updated', 'delivery_run', id, {
      fields: Object.keys(input),
    });
  });
  if (input.driverId && input.driverId !== run.driverId && input.driverId !== auth.userId) {
    await notifyUsers({
      tenantId: auth.tenantId,
      userIds: [input.driverId],
      type: 'logistics.run_assigned',
      title: `Run ${run.runNumber} assigned to you`,
      link: `/logistics/runs/${run.id}`,
      params: { run: run.runNumber },
    });
  }
  return getRun(auth, id);
}

async function finishIfDone(tx: TenantTx, runId: string) {
  const pending = await tx.deliveryStop.count({ where: { runId, status: 'PENDING' } });
  if (pending === 0) {
    await tx.deliveryRun.update({
      where: { id: runId },
      data: { status: 'COMPLETED', completedAt: new Date() },
    });
  }
}

type Effects = Awaited<ReturnType<typeof performTransition>>;

async function publishAll(auth: AuthContext, runId: string, effects: Effects[]) {
  for (const e of effects) await publishOrderEffects(auth, e);
  realtime.toTenant(auth.tenantId, 'run:changed', { id: runId });
}

export async function startRun(auth: AuthContext, id: string, meta: RequestMeta) {
  const run = await loadRun(auth, id);
  assertCanOperate(auth, run);
  if (run.status !== 'PLANNED') throw conflict('This run has already started', 'RUN_NOT_PLANNED');
  const effects = await auth.db.$transaction(async (tx) => {
    const stops = await tx.deliveryStop.findMany({
      where: { runId: id, type: 'DELIVERY', status: 'PENDING' },
      include: { order: true },
    });
    const out: Effects[] = [];
    for (const s of stops) {
      out.push(
        await performTransition(tx, auth, s.order, 'OUT_FOR_DELIVERY', {
          note: `Loaded on run ${run.runNumber}`,
        }),
      );
    }
    await tx.deliveryRun.update({
      where: { id },
      data: { status: 'IN_PROGRESS', startedAt: new Date() },
    });
    await auditByUser(tx, auth, meta, 'run.started', 'delivery_run', id, {
      runNumber: run.runNumber,
    });
    return out;
  });
  await publishAll(auth, id, effects);
  return getRun(auth, id);
}

export async function completeStop(
  auth: AuthContext,
  runId: string,
  stopId: string,
  input: z.output<typeof stopCompleteSchema>,
  meta: RequestMeta,
) {
  const run = await loadRun(auth, runId);
  assertCanOperate(auth, run);
  const stop = await auth.db.deliveryStop.findFirst({
    where: { id: stopId, runId },
    include: { order: true },
  });
  if (!stop) throw notFound('Stop');
  // Checked before the run's status: a stop recorded elsewhere (another device, dispatch) is the
  // clearer reason when an offline record syncs after the run has closed.
  if (stop.status !== 'PENDING') throw conflict('This stop is already done', 'STOP_DONE');
  if (run.status !== 'IN_PROGRESS') throw conflict('Start the run first', 'RUN_NOT_IN_PROGRESS');
  const succeeded = input.outcome === 'COMPLETED';
  if (succeeded && !auth.permissions.has('linen_tracking.create')) {
    throw forbidden('Recording linen counts requires linen tracking permission');
  }
  if (succeeded && stop.type === 'DELIVERY' && !input.recipientName) {
    throw badRequest('Enter the name of the person who received the linen');
  }
  if (!succeeded && (input.signature || input.photos?.length)) {
    throw badRequest('Signatures and photos are recorded with a completed stop');
  }

  // Proof of hand-over: check the images before anything changes, store the files, then link
  // them inside the transaction (the files are removed again if it fails).
  const signature = input.signature
    ? await decodeImage(input.signature, ['image/png'], SIGNATURE_MAX_BYTES, 'SIGNATURE_INVALID')
    : null;
  const photos: DecodedImage[] = [];
  for (const p of input.photos ?? []) {
    photos.push(
      await decodeImage(p, ['image/png', 'image/jpeg'], STOP_PHOTO_MAX_BYTES, 'PHOTO_INVALID'),
    );
  }
  // An offline capture keeps the time it happened, within the run (never in the future).
  const now = new Date();
  const earliest = run.startedAt ?? new Date(now.getTime() - 7 * 86_400_000);
  const at = input.capturedAt
    ? new Date(Math.min(now.getTime(), Math.max(earliest.getTime(), Date.parse(input.capturedAt))))
    : now;
  const stagedSignature = await stageImages(auth.tenantId, 'stops', signature ? [signature] : []);
  const stagedPhotos = await stageImages(auth.tenantId, 'stops', photos);

  const effects = await auth.db
    .$transaction(async (tx) => {
      const out: Effects[] = [];
      if (succeeded) {
        const to: OrderStatus =
          stop.type === 'COLLECTION'
            ? 'COLLECTED'
            : input.partialDelivery
              ? 'PARTIALLY_DELIVERED'
              : 'DELIVERED';
        out.push(
          await performTransition(tx, auth, stop.order, to, {
            counts: input.counts,
            note:
              stop.type === 'DELIVERY'
                ? `Received by ${input.recipientName} (run ${run.runNumber})`
                : `Collected on run ${run.runNumber}`,
          }),
        );
      } else if (stop.type === 'DELIVERY' && stop.order.status === 'OUT_FOR_DELIVERY') {
        out.push(
          await performTransition(tx, auth, stop.order, 'READY_FOR_DELIVERY', {
            note: `Delivery failed: ${input.failureReason}`,
          }),
        );
      }
      const owner = { tenantId: auth.tenantId, entityId: stopId, uploadedById: auth.userId };
      const [signatureId] = await stagedSignature.attach(
        tx,
        { ...owner, entityType: STOP_SIGNATURE_ENTITY },
        (_i, ext) => `${stop.order.orderNumber}-signature.${ext}`,
      );
      const photoIds = await stagedPhotos.attach(
        tx,
        { ...owner, entityType: STOP_PHOTO_ENTITY },
        (i, ext) => `${stop.order.orderNumber}-photo-${i + 1}.${ext}`,
      );
      // Guarded on PENDING so two devices completing the same stop cannot both succeed.
      const done = await tx.deliveryStop.updateMany({
        where: { id: stopId, status: 'PENDING' },
        data: {
          status: input.outcome,
          completedAt: at,
          completedById: auth.userId,
          recipientName: input.recipientName ?? null,
          failureReason: succeeded ? null : (input.failureReason ?? null),
          notes: input.notes ?? null,
          ...(signatureId ? { signatureAttachmentId: signatureId, signedAt: at } : {}),
        },
      });
      if (done.count === 0) throw conflict('This stop is already done', 'STOP_DONE');
      await finishIfDone(tx, runId);
      await auditByUser(tx, auth, meta, 'run.stop_completed', 'delivery_run', runId, {
        stopId,
        orderId: stop.orderId,
        type: stop.type,
        outcome: input.outcome,
        ...(signatureId ? { signed: true } : {}),
        ...(photoIds.length ? { photos: photoIds.length } : {}),
        ...(input.capturedAt ? { capturedAt: at.toISOString() } : {}),
      });
      return out;
    })
    .catch(async (err: unknown) => {
      await stagedSignature.discard();
      await stagedPhotos.discard();
      throw err;
    });
  await publishAll(auth, runId, effects);
  return getRun(auth, runId);
}

/** Ends a run; stops not attempted are marked failed and their deliveries return to dispatch. */
export async function finishRun(auth: AuthContext, id: string, meta: RequestMeta) {
  const run = await loadRun(auth, id);
  assertCanOperate(auth, run);
  if (run.status !== 'IN_PROGRESS')
    throw conflict('This run is not in progress', 'RUN_NOT_IN_PROGRESS');
  const effects = await auth.db.$transaction(async (tx) => {
    const pending = await tx.deliveryStop.findMany({
      where: { runId: id, status: 'PENDING' },
      include: { order: true },
    });
    const out: Effects[] = [];
    for (const s of pending) {
      if (s.type === 'DELIVERY' && s.order.status === 'OUT_FOR_DELIVERY') {
        out.push(
          await performTransition(tx, auth, s.order, 'READY_FOR_DELIVERY', {
            note: `Not delivered on run ${run.runNumber}`,
          }),
        );
      }
    }
    await tx.deliveryStop.updateMany({
      where: { runId: id, status: 'PENDING' },
      data: { status: 'FAILED', failureReason: 'Not attempted', completedAt: new Date() },
    });
    await tx.deliveryRun.update({
      where: { id },
      data: { status: 'COMPLETED', completedAt: new Date() },
    });
    await auditByUser(tx, auth, meta, 'run.finished', 'delivery_run', id, {
      notAttempted: pending.length,
    });
    return out;
  });
  await publishAll(auth, id, effects);
  return getRun(auth, id);
}

export async function cancelRun(auth: AuthContext, id: string, meta: RequestMeta) {
  const run = await loadRun(auth, id);
  if (run.status !== 'PLANNED') {
    throw conflict('Only runs that have not started can be cancelled', 'RUN_NOT_PLANNED');
  }
  await auth.db.$transaction(async (tx) => {
    await tx.deliveryRun.update({ where: { id }, data: { status: 'CANCELLED' } });
    await auditByUser(tx, auth, meta, 'run.cancelled', 'delivery_run', id, {
      runNumber: run.runNumber,
    });
  });
  realtime.toTenant(auth.tenantId, 'run:changed', { id });
  return getRun(auth, id);
}

export async function removeStop(
  auth: AuthContext,
  runId: string,
  stopId: string,
  meta: RequestMeta,
) {
  const run = await loadRun(auth, runId);
  if (run.status !== 'PLANNED' && run.status !== 'IN_PROGRESS') {
    throw conflict('This run is closed', 'RUN_CLOSED');
  }
  const stop = await auth.db.deliveryStop.findFirst({
    where: { id: stopId, runId },
    include: { order: true },
  });
  if (!stop) throw notFound('Stop');
  if (stop.status !== 'PENDING') throw conflict('Completed stops cannot be removed', 'STOP_DONE');
  const effects = await auth.db.$transaction(async (tx) => {
    const out: Effects[] = [];
    if (stop.type === 'DELIVERY' && stop.order.status === 'OUT_FOR_DELIVERY') {
      out.push(
        await performTransition(tx, auth, stop.order, 'READY_FOR_DELIVERY', {
          note: `Removed from run ${run.runNumber}`,
        }),
      );
    }
    await tx.deliveryStop.delete({ where: { id: stopId } });
    if (run.status === 'IN_PROGRESS') await finishIfDone(tx, runId);
    await auditByUser(tx, auth, meta, 'run.stop_removed', 'delivery_run', runId, {
      orderId: stop.orderId,
      type: stop.type,
    });
    return out;
  });
  await publishAll(auth, runId, effects);
  return getRun(auth, runId);
}

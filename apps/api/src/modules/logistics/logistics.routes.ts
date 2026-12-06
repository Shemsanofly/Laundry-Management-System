import {
  RUN_STATUSES,
  runCreateSchema,
  runDetailDto,
  runSummaryDto,
  runUpdateSchema,
  stopCompleteSchema,
  vehicleDto,
  vehicleInputSchema,
  vehicleUpdateSchema,
} from '@linenflow/shared';
import { z } from 'zod';
import { ApiRouter } from '../../lib/api-router.js';
import { idempotent } from '../../lib/idempotency.js';
import { requestMeta } from '../../lib/request-meta.js';
import { idParams } from '../auth/auth.schemas.js';
import * as logistics from './logistics.service.js';

const stopParams = z.object({ id: z.string().min(1).max(40), stopId: z.string().min(1).max(40) });
const RUN_READERS = ['logistics.view', 'logistics.view_assigned'] as const;

export const vehiclesRouter = new ApiRouter('/vehicles', 'Logistics')
  .route({
    method: 'get',
    path: '/',
    summary: 'List vehicles',
    anyPermission: ['vehicles.view', 'logistics.create', 'logistics.edit'],
    query: z.object({
      includeInactive: z
        .enum(['true', 'false'])
        .default('false')
        .transform((v) => v === 'true'),
    }),
    response: z.object({ data: z.array(vehicleDto) }),
    handler: ({ auth, query }) => logistics.listVehicles(auth, query.includeInactive),
  })
  .route({
    method: 'post',
    path: '/',
    summary: 'Add a vehicle',
    permission: 'vehicles.create',
    body: vehicleInputSchema,
    response: vehicleDto,
    status: 201,
    handler: ({ req, auth, body }) => logistics.createVehicle(auth, body, requestMeta(req)),
  })
  .route({
    method: 'patch',
    path: '/:id',
    summary: 'Update a vehicle',
    permission: 'vehicles.edit',
    params: idParams,
    body: vehicleUpdateSchema,
    response: vehicleDto,
    handler: ({ req, auth, params, body }) =>
      logistics.updateVehicle(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'delete',
    path: '/:id',
    summary: 'Delete an unused vehicle',
    permission: 'vehicles.delete',
    params: idParams,
    handler: async ({ req, auth, params }) => {
      await logistics.deleteVehicle(auth, params.id, requestMeta(req));
    },
  });

export const runsRouter = new ApiRouter('/runs', 'Logistics')
  .route({
    method: 'get',
    path: '/',
    summary: 'List delivery runs',
    description: 'Users with only `logistics.view_assigned` see the runs assigned to them.',
    anyPermission: [...RUN_READERS],
    query: z.object({
      from: z.iso.date().optional(),
      to: z.iso.date().optional(),
      status: z.enum(RUN_STATUSES).optional(),
      driverId: z.string().min(1).max(40).optional(),
    }),
    response: z.object({ data: z.array(runSummaryDto) }),
    handler: ({ auth, query }) => logistics.listRuns(auth, query),
  })
  .route({
    method: 'get',
    path: '/drivers',
    summary: 'Staff who can be assigned as drivers',
    anyPermission: ['logistics.create', 'logistics.edit'],
    query: z.object({ branchId: z.string().min(1).max(40).optional() }),
    response: z.object({ data: z.array(z.object({ id: z.string(), name: z.string() })) }),
    handler: ({ auth, query }) => logistics.listDrivers(auth, query.branchId),
  })
  .route({
    method: 'post',
    path: '/',
    summary: 'Plan a delivery run',
    permission: 'logistics.create',
    body: runCreateSchema,
    response: runDetailDto,
    status: 201,
    handler: ({ req, auth, body }) => logistics.createRun(auth, body, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/:id',
    summary: 'Get a delivery run with its stops',
    anyPermission: [...RUN_READERS],
    params: idParams,
    response: runDetailDto,
    handler: ({ auth, params }) => logistics.getRun(auth, params.id),
  })
  .route({
    method: 'patch',
    path: '/:id',
    summary: 'Change a planned run',
    permission: 'logistics.edit',
    params: idParams,
    body: runUpdateSchema,
    response: runDetailDto,
    handler: ({ req, auth, params, body }) =>
      logistics.updateRun(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/start',
    summary: 'Start a run (deliveries go out for delivery)',
    description: 'Dispatch staff (`logistics.edit`) or the assigned driver.',
    anyPermission: ['logistics.edit', 'logistics.view_assigned'],
    params: idParams,
    response: runDetailDto,
    middleware: [idempotent()],
    handler: ({ req, auth, params }) => logistics.startRun(auth, params.id, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/stops/:stopId/complete',
    summary: 'Record the outcome of a stop',
    description:
      'A completed stop needs a count of every item; deliveries also need the recipient’s name. Dispatch staff or the assigned driver.',
    anyPermission: ['logistics.edit', 'logistics.view_assigned'],
    params: stopParams,
    body: stopCompleteSchema,
    response: runDetailDto,
    middleware: [idempotent()],
    handler: ({ req, auth, params, body }) =>
      logistics.completeStop(auth, params.id, params.stopId, body, requestMeta(req)),
  })
  .route({
    method: 'delete',
    path: '/:id/stops/:stopId',
    summary: 'Remove a pending stop from a run',
    permission: 'logistics.edit',
    params: stopParams,
    response: runDetailDto,
    handler: ({ req, auth, params }) =>
      logistics.removeStop(auth, params.id, params.stopId, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/finish',
    summary: 'Finish a run; stops not attempted are marked failed',
    anyPermission: ['logistics.edit', 'logistics.view_assigned'],
    params: idParams,
    response: runDetailDto,
    middleware: [idempotent()],
    handler: ({ req, auth, params }) => logistics.finishRun(auth, params.id, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/cancel',
    summary: 'Cancel a run that has not started',
    permission: 'logistics.edit',
    params: idParams,
    response: runDetailDto,
    handler: ({ req, auth, params }) => logistics.cancelRun(auth, params.id, requestMeta(req)),
  });

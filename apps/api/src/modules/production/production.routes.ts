import {
  BATCH_STAGES,
  BATCH_STATUSES,
  INSPECTION_RESULTS,
  MACHINE_STATUSES,
  MACHINE_TYPES,
  MAINTENANCE_STATUSES,
  MAINTENANCE_TYPES,
  batchCancelSchema,
  batchCompleteSchema,
  batchConsumptionSchema,
  batchCreateSchema,
  batchDetailDto,
  batchStartSchema,
  batchSummaryDto,
  batchUpdateSchema,
  dateOnlySchema,
  inspectionCreateSchema,
  inspectionDto,
  machineDto,
  machineInputSchema,
  machineUpdateSchema,
  maintenanceCancelSchema,
  maintenanceCompleteSchema,
  maintenanceCreateSchema,
  maintenanceDto,
  maintenanceDueDto,
  maintenanceStartSchema,
  productionBoardDto,
  productionForecastDto,
  productionStatsDto,
} from '@linenflow/shared';
import multer from 'multer';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { ApiRouter } from '../../lib/api-router.js';
import { paginatedSchema, paginationQuery, searchQuery } from '../../lib/pagination.js';
import { requestMeta } from '../../lib/request-meta.js';
import { idParams } from '../auth/auth.schemas.js';
import * as batches from './batches.service.js';
import * as board from './board.service.js';
import * as machines from './machines.service.js';
import * as quality from './quality.service.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.MAX_UPLOAD_MB * 1024 * 1024, files: 1, fields: 5 },
});

const idString = z.string().min(1).max(40);
const boolFlag = z
  .enum(['true', 'false'])
  .optional()
  .transform((v) => (v === undefined ? undefined : v === 'true'));

// ── Machines ───────────────────────────────────────────────────────────────

export const machinesRouter = new ApiRouter('/machines', 'Production')
  .route({
    method: 'get',
    path: '/',
    summary: 'List machines (retired machines only on request)',
    permission: 'machines.view',
    query: z.object({
      branchId: idString.optional(),
      type: z.enum(MACHINE_TYPES).optional(),
      status: z.enum(MACHINE_STATUSES).optional(),
      search: searchQuery,
      includeRetired: boolFlag,
    }),
    response: z.object({ data: z.array(machineDto) }),
    handler: ({ auth, query }) =>
      machines.listMachines(auth, { ...query, includeRetired: query.includeRetired ?? false }),
  })
  .route({
    method: 'post',
    path: '/',
    summary: 'Register a machine',
    permission: 'machines.create',
    body: machineInputSchema,
    response: machineDto,
    status: 201,
    handler: ({ req, auth, body }) => machines.createMachine(auth, body, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/:id',
    summary: 'Get a machine',
    permission: 'machines.view',
    params: idParams,
    response: machineDto,
    handler: ({ auth, params }) => machines.getMachine(auth, params.id),
  })
  .route({
    method: 'patch',
    path: '/:id',
    summary: 'Update a machine, or retire or reinstate it',
    permission: 'machines.edit',
    params: idParams,
    body: machineUpdateSchema,
    response: machineDto,
    handler: ({ req, auth, params, body }) =>
      machines.updateMachine(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'delete',
    path: '/:id',
    summary: 'Delete a machine that has no history (retire it otherwise)',
    permission: 'machines.delete',
    params: idParams,
    handler: async ({ req, auth, params }) => {
      await machines.deleteMachine(auth, params.id, requestMeta(req));
    },
  });

// ── Maintenance ────────────────────────────────────────────────────────────

export const maintenanceRouter = new ApiRouter('/maintenance', 'Production')
  .route({
    method: 'get',
    path: '/',
    summary: 'List maintenance and breakdown records',
    permission: 'machines.view',
    query: z.object({
      machineId: idString.optional(),
      status: z.enum(MAINTENANCE_STATUSES).optional(),
      type: z.enum(MAINTENANCE_TYPES).optional(),
      from: dateOnlySchema.optional(),
      to: dateOnlySchema.optional(),
      ...paginationQuery,
    }),
    response: paginatedSchema(maintenanceDto),
    handler: ({ auth, query }) => machines.listMaintenance(auth, query),
  })
  .route({
    method: 'get',
    path: '/due',
    summary: 'Machines whose scheduled maintenance is due within the given days, or overdue',
    permission: 'machines.view',
    query: z.object({ days: z.coerce.number().int().min(0).max(90).default(14) }),
    response: z.object({ data: z.array(maintenanceDueDto) }),
    handler: ({ auth, query }) => machines.dueMaintenance(auth, query.days),
  })
  .route({
    method: 'post',
    path: '/',
    summary:
      'Schedule maintenance (machines.edit) or report a breakdown (machines.edit or production.edit)',
    anyPermission: ['machines.edit', 'production.edit'],
    body: maintenanceCreateSchema,
    response: maintenanceDto,
    status: 201,
    handler: ({ req, auth, body }) => machines.createMaintenance(auth, body, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/:id',
    summary: 'Get a maintenance record',
    permission: 'machines.view',
    params: idParams,
    response: maintenanceDto,
    handler: ({ auth, params }) => machines.getMaintenance(auth, params.id),
  })
  .route({
    method: 'post',
    path: '/:id/start',
    summary: 'Start maintenance work',
    permission: 'machines.edit',
    params: idParams,
    body: maintenanceStartSchema,
    response: maintenanceDto,
    handler: ({ req, auth, params, body }) =>
      machines.startMaintenance(auth, params.id, body.version, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/complete',
    summary: 'Complete maintenance; a cost raises a pending maintenance expense',
    permission: 'machines.edit',
    params: idParams,
    body: maintenanceCompleteSchema,
    response: maintenanceDto,
    handler: ({ req, auth, params, body }) =>
      machines.completeMaintenance(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/cancel',
    summary: 'Cancel open or in-progress maintenance',
    permission: 'machines.edit',
    params: idParams,
    body: maintenanceCancelSchema,
    response: maintenanceDto,
    handler: ({ req, auth, params, body }) =>
      machines.cancelMaintenance(auth, params.id, body, requestMeta(req)),
  });

// ── Batches ────────────────────────────────────────────────────────────────

export const batchesRouter = new ApiRouter('/batches', 'Production')
  .route({
    method: 'get',
    path: '/',
    summary: 'List production batches',
    permission: 'production.view',
    query: z.object({
      branchId: idString.optional(),
      stage: z.enum(BATCH_STAGES).optional(),
      status: z.enum(BATCH_STATUSES).optional(),
      machineId: idString.optional(),
      from: dateOnlySchema.optional(),
      to: dateOnlySchema.optional(),
      search: searchQuery,
      delayedOnly: boolFlag,
      ...paginationQuery,
    }),
    response: paginatedSchema(batchSummaryDto),
    handler: ({ auth, query }) =>
      batches.listBatches(auth, { ...query, delayedOnly: query.delayedOnly ?? false }),
  })
  .route({
    method: 'post',
    path: '/',
    summary: 'Plan a batch (one machine load) of orders',
    permission: 'production.create',
    body: batchCreateSchema,
    response: batchDetailDto,
    status: 201,
    handler: ({ req, auth, body }) => batches.createBatch(auth, body, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/:id',
    summary: 'Get a batch with its orders and chemical use',
    permission: 'production.view',
    params: idParams,
    response: batchDetailDto,
    handler: ({ auth, params }) => batches.getBatch(auth, params.id),
  })
  .route({
    method: 'patch',
    path: '/:id',
    summary: 'Change a planned batch',
    permission: 'production.edit',
    params: idParams,
    body: batchUpdateSchema,
    response: batchDetailDto,
    handler: ({ req, auth, params, body }) =>
      batches.updateBatch(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/start',
    summary: 'Start a batch: the machine becomes busy and its orders move to the stage',
    permission: 'production.edit',
    params: idParams,
    body: batchStartSchema,
    response: batchDetailDto,
    handler: ({ req, auth, params, body }) =>
      batches.startBatch(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/complete',
    summary: 'Complete a running batch, recording metered energy and water when known',
    permission: 'production.edit',
    params: idParams,
    body: batchCompleteSchema,
    response: batchDetailDto,
    handler: ({ req, auth, params, body }) =>
      batches.completeBatch(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/cancel',
    summary: 'Cancel a batch (a running one needs production.approve)',
    permission: 'production.edit',
    params: idParams,
    body: batchCancelSchema,
    response: batchDetailDto,
    handler: ({ req, auth, params, body }) =>
      batches.cancelBatch(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/consumption',
    summary: 'Record chemicals used by a batch (posted to the stock ledger at average cost)',
    permission: 'production.edit',
    params: idParams,
    body: batchConsumptionSchema,
    response: batchDetailDto,
    handler: ({ req, auth, params, body }) =>
      batches.recordConsumption(auth, params.id, body, requestMeta(req)),
  });

// ── Board, forecast and statistics ─────────────────────────────────────────

export const productionRouter = new ApiRouter('/production', 'Production')
  .route({
    method: 'get',
    path: '/board',
    summary: 'Stage queues, open batches, machine availability and today’s output',
    permission: 'production.view',
    query: z.object({ branchId: idString.optional() }),
    response: productionBoardDto,
    handler: ({ auth, query }) => board.productionBoard(auth, query.branchId),
  })
  .route({
    method: 'get',
    path: '/forecast',
    summary: 'Estimated washing load against rated washer capacity for the coming days',
    permission: 'production.view',
    query: z.object({
      branchId: idString.optional(),
      days: z.coerce.number().int().min(1).max(14).default(7),
    }),
    response: productionForecastDto,
    handler: ({ auth, query }) => board.productionForecast(auth, query.branchId, query.days),
  })
  .route({
    method: 'get',
    path: '/stats',
    summary: 'Measured production, machine utilization, operator output and quality figures',
    anyPermission: ['production.view', 'reports.view'],
    query: z.object({
      branchId: idString.optional(),
      from: dateOnlySchema.optional(),
      to: dateOnlySchema.optional(),
    }),
    response: productionStatsDto,
    handler: ({ auth, query }) => board.productionStats(auth, query),
  });

// ── Quality inspections ────────────────────────────────────────────────────

export const inspectionsRouter = new ApiRouter('/inspections', 'Quality')
  .route({
    method: 'get',
    path: '/',
    summary: 'List quality inspections',
    permission: 'quality.view',
    query: z.object({
      orderId: idString.optional(),
      branchId: idString.optional(),
      result: z.enum(INSPECTION_RESULTS).optional(),
      awaitingApproval: boolFlag,
      from: dateOnlySchema.optional(),
      to: dateOnlySchema.optional(),
      ...paginationQuery,
    }),
    response: paginatedSchema(inspectionDto),
    handler: ({ auth, query }) => quality.listInspections(auth, query),
  })
  .route({
    method: 'post',
    path: '/',
    summary:
      'Record an inspection of an order at quality control (failed → rewash; passed → packing once approved)',
    permission: 'quality.create',
    body: inspectionCreateSchema,
    response: inspectionDto,
    status: 201,
    handler: ({ req, auth, body }) => quality.createInspection(auth, body, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/:id',
    summary: 'Get an inspection',
    permission: 'quality.view',
    params: idParams,
    response: inspectionDto,
    handler: ({ auth, params }) => quality.getInspection(auth, params.id),
  })
  .route({
    method: 'post',
    path: '/:id/approve',
    summary: 'Approve a passed inspection and release the order to packing',
    permission: 'quality.approve',
    params: idParams,
    response: inspectionDto,
    handler: ({ req, auth, params }) =>
      quality.approveInspection(auth, params.id, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/photos',
    summary: 'Attach a photo (PNG, JPEG or WebP, max 5 MB; at most 10 per inspection)',
    permission: 'quality.create',
    params: idParams,
    middleware: [upload.single('file')],
    multipart: { field: 'file', description: 'Photo of the defect' },
    response: inspectionDto,
    status: 201,
    handler: ({ req, auth, params }) =>
      quality.addInspectionPhoto(auth, params.id, req.file, requestMeta(req)),
  });

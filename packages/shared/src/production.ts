/**
 * Phase 3 production: machines, maintenance, production batches and quality control.
 * Request schemas and response DTOs shared by the API (validation, OpenAPI) and the web app.
 *
 * Weights, costs and meter readings are decimal strings. Timestamps are ISO-8601; calendar dates
 * are `yyyy-MM-dd`. Figures marked "estimated" are derived from rated values, not measured.
 */
import { z } from 'zod';
import { ORDER_PRIORITIES, ORDER_STATUSES, type OrderStatus } from './orders.js';
import { dateOnlySchema, dateTimeSchema, moneySchema } from './operations.js';

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

const decimal = (intDigits: number, places: number, message: string) =>
  z
    .string()
    .trim()
    .regex(new RegExp(`^\\d{1,${intDigits}}(\\.\\d{1,${places}})?$`), message);

/** Kilograms with up to 2 decimals, more than 0. */
const kgSchema = decimal(6, 2, 'Enter kilograms with up to 2 decimal places').refine(
  (v) => Number(v) > 0,
  'Must be more than 0',
);
const kwSchema = decimal(6, 2, 'Enter kW with up to 2 decimal places');
const litresSchema = decimal(8, 1, 'Enter litres with up to 1 decimal place');
const kwhSchema = decimal(8, 2, 'Enter kWh with up to 2 decimal places');
/** Stock quantity with up to 3 decimals, more than 0. */
const stockQuantitySchema = decimal(10, 3, 'Enter a quantity with up to 3 decimal places').refine(
  (v) => Number(v) > 0,
  'Must be more than 0',
);

const codeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .min(2, 'Must be at least 2 characters')
  .max(20, 'Must be at most 20 characters')
  .regex(/^[A-Z0-9][A-Z0-9-_]*$/, 'Use letters, numbers, hyphens and underscores');
const idSchema = z.string().min(1).max(40);
const versionSchema = z.number().int().min(1);

// ── Machines ────────────────────────────────────────────────────────────────

export const MACHINE_TYPES = [
  'WASHER',
  'DRYER',
  'IRONER',
  'BOILER',
  'PUMP',
  'GENERATOR',
  'OTHER',
] as const;
export type MachineType = (typeof MACHINE_TYPES)[number];
export const MACHINE_STATUSES = [
  'OPERATIONAL',
  'UNDER_MAINTENANCE',
  'BROKEN_DOWN',
  'RETIRED',
] as const;
export type MachineStatus = (typeof MACHINE_STATUSES)[number];
/** Statuses a user may set by hand; the others follow maintenance records. */
export const MANUAL_MACHINE_STATUSES = ['OPERATIONAL', 'RETIRED'] as const;

const machineFields = {
  branchId: idSchema,
  code: codeSchema,
  name: z.string().trim().min(2).max(120),
  type: z.enum(MACHINE_TYPES),
  capacityKg: kgSchema.nullable().optional(),
  cycleMinutes: z.number().int().min(1).max(1440).nullable().optional(),
  powerKw: kwSchema.nullable().optional(),
  waterLitresPerCycle: litresSchema.nullable().optional(),
  manufacturer: optionalText(80),
  model: optionalText(80),
  serialNumber: optionalText(80),
  purchaseDate: dateOnlySchema.nullable().optional(),
  operatingHours: decimal(9, 1, 'Enter hours with up to 1 decimal place').optional(),
  maintenanceIntervalDays: z.number().int().min(1).max(3650).nullable().optional(),
  nextMaintenanceDue: dateOnlySchema.nullable().optional(),
  notes: optionalText(1000),
};
export const machineInputSchema = z.object(machineFields);
export type MachineInput = z.input<typeof machineInputSchema>;
export const machineUpdateSchema = z
  .object(machineFields)
  .partial()
  .extend({ version: versionSchema, status: z.enum(MANUAL_MACHINE_STATUSES).optional() });
export type MachineUpdateInput = z.input<typeof machineUpdateSchema>;

// ── Maintenance ─────────────────────────────────────────────────────────────

export const MAINTENANCE_TYPES = ['SCHEDULED', 'BREAKDOWN', 'INSPECTION'] as const;
export type MaintenanceType = (typeof MAINTENANCE_TYPES)[number];
export const MAINTENANCE_STATUSES = ['OPEN', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'] as const;
export type MaintenanceStatus = (typeof MAINTENANCE_STATUSES)[number];

export const maintenanceCreateSchema = z.object({
  machineId: idSchema,
  type: z.enum(MAINTENANCE_TYPES),
  title: z.string().trim().min(3).max(160),
  description: optionalText(2000),
  scheduledFor: dateOnlySchema.nullable().optional(),
});
export type MaintenanceCreateInput = z.input<typeof maintenanceCreateSchema>;
export const maintenanceStartSchema = z.object({ version: versionSchema });
export const maintenanceCompleteSchema = z.object({
  version: versionSchema,
  resolution: z.string().trim().min(3).max(1000),
  performedBy: optionalText(120),
  /** Repair or service cost in TZS. A cost above 0 records an expense for approval. */
  cost: moneySchema.nullable().optional(),
});
export type MaintenanceCompleteInput = z.input<typeof maintenanceCompleteSchema>;
export const maintenanceCancelSchema = z.object({
  version: versionSchema,
  reason: z.string().trim().min(3).max(255),
});

// ── Production batches ──────────────────────────────────────────────────────

export const BATCH_STAGES = ['WASH', 'DRY', 'IRON'] as const;
export type BatchStage = (typeof BATCH_STAGES)[number];
export const BATCH_STATUSES = ['PLANNED', 'RUNNING', 'COMPLETED', 'CANCELLED'] as const;
export type BatchStatus = (typeof BATCH_STATUSES)[number];

/** The machine type each stage runs on. */
export const STAGE_MACHINE_TYPE: Record<BatchStage, MachineType> = {
  WASH: 'WASHER',
  DRY: 'DRYER',
  IRON: 'IRONER',
};
/** Order statuses an order may be in to join a batch of a stage. */
export const STAGE_ORDER_STATUSES: Record<BatchStage, readonly OrderStatus[]> = {
  WASH: ['COUNTED_SORTED', 'WASHING', 'REWASH_REQUIRED'],
  DRY: ['WASHING', 'DRYING'],
  IRON: ['DRYING', 'IRONING'],
};
/** Minutes past the expected cycle end before a running batch counts as delayed. */
export const BATCH_DELAY_GRACE_MINUTES = 10;

const batchOrderInput = z.object({
  orderId: idSchema,
  weightKg: kgSchema.nullable().optional(),
  pieces: z.number().int().min(1).max(100_000).nullable().optional(),
});

const batchFields = {
  machineId: idSchema.nullable().optional(),
  operatorId: idSchema.nullable().optional(),
  programme: optionalText(80),
  weightKg: kgSchema.nullable().optional(),
  plannedStartAt: dateTimeSchema.nullable().optional(),
  notes: optionalText(1000),
};
const uniqueOrders = (orders: { orderId: string }[]) =>
  new Set(orders.map((o) => o.orderId)).size === orders.length;

export const batchCreateSchema = z.object({
  branchId: idSchema,
  stage: z.enum(BATCH_STAGES),
  isRewash: z.boolean().default(false),
  ...batchFields,
  orders: z
    .array(batchOrderInput)
    .min(1, 'Add at least one order')
    .max(50)
    .refine(uniqueOrders, 'Each order can appear once'),
});
export type BatchCreateInput = z.input<typeof batchCreateSchema>;
export const batchUpdateSchema = z.object({
  version: versionSchema,
  ...batchFields,
  isRewash: z.boolean().optional(),
  orders: z
    .array(batchOrderInput)
    .min(1, 'Add at least one order')
    .max(50)
    .refine(uniqueOrders, 'Each order can appear once')
    .optional(),
});
export type BatchUpdateInput = z.input<typeof batchUpdateSchema>;
export const batchStartSchema = z.object({
  version: versionSchema,
  weightKg: kgSchema.optional(),
});
export const batchCompleteSchema = z.object({
  version: versionSchema,
  weightKg: kgSchema.optional(),
  energyKwh: kwhSchema.nullable().optional(),
  waterLitres: litresSchema.nullable().optional(),
  notes: optionalText(1000),
});
export type BatchCompleteInput = z.input<typeof batchCompleteSchema>;
export const batchCancelSchema = z.object({
  version: versionSchema,
  reason: z.string().trim().min(3).max(255),
});
export const batchConsumptionSchema = z.object({
  items: z
    .array(z.object({ itemId: idSchema, quantity: stockQuantitySchema }))
    .min(1)
    .max(30),
});
export type BatchConsumptionInput = z.input<typeof batchConsumptionSchema>;

// ── Quality control ─────────────────────────────────────────────────────────

export const QC_CHECKLIST = [
  'CLEANLINESS',
  'STAINS',
  'ODOUR',
  'DAMAGE',
  'FOLDING',
  'COUNT',
] as const;
export type QcCheckKey = (typeof QC_CHECKLIST)[number];
export const INSPECTION_RESULTS = ['PASSED', 'FAILED'] as const;
export type InspectionResult = (typeof INSPECTION_RESULTS)[number];

export const inspectionCreateSchema = z
  .object({
    orderId: idSchema,
    result: z.enum(INSPECTION_RESULTS),
    checklist: z
      .array(
        z.object({
          key: z.enum(QC_CHECKLIST),
          passed: z.boolean(),
          note: optionalText(255),
        }),
      )
      .length(QC_CHECKLIST.length, 'Answer every checklist item')
      .refine(
        (c) => new Set(c.map((x) => x.key)).size === QC_CHECKLIST.length,
        'Answer every checklist item once',
      ),
    piecesInspected: z.number().int().min(0).max(100_000).nullable().optional(),
    stainedPieces: z.number().int().min(0).max(100_000).default(0),
    damagedPieces: z.number().int().min(0).max(100_000).default(0),
    rewashPieces: z.number().int().min(0).max(100_000).default(0),
    notes: optionalText(1000),
    defects: z
      .array(
        z.object({
          itemId: idSchema,
          type: z.enum(['DAMAGED', 'STAINED']),
          quantity: z.number().int().min(1).max(100_000),
        }),
      )
      .max(100)
      .default([]),
  })
  .refine((v) => v.result === 'PASSED' || v.rewashPieces > 0 || v.damagedPieces > 0, {
    message: 'Say how many pieces need rewashing or are damaged',
    path: ['rewashPieces'],
  });
export type InspectionCreateInput = z.input<typeof inspectionCreateSchema>;

// ── Response DTOs ───────────────────────────────────────────────────────────

const branchRef = z.object({ id: z.string(), code: z.string(), name: z.string() });
const userRef = z.object({ id: z.string(), name: z.string() }).nullable();
const batchRef = z.object({ id: z.string(), batchNumber: z.string() });

export const machineDto = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  type: z.enum(MACHINE_TYPES),
  status: z.enum(MACHINE_STATUSES),
  branch: branchRef,
  capacityKg: z.string().nullable(),
  cycleMinutes: z.number().int().nullable(),
  powerKw: z.string().nullable(),
  waterLitresPerCycle: z.string().nullable(),
  manufacturer: z.string().nullable(),
  model: z.string().nullable(),
  serialNumber: z.string().nullable(),
  purchaseDate: z.string().nullable(),
  operatingHours: z.string(),
  maintenanceIntervalDays: z.number().int().nullable(),
  nextMaintenanceDue: z.string().nullable(),
  notes: z.string().nullable(),
  /** OPERATIONAL and not running a batch. */
  isAvailable: z.boolean(),
  currentBatch: batchRef.nullable(),
  /** Next maintenance falls within 7 days or is overdue. */
  maintenanceDue: z.boolean(),
  openMaintenance: z.number().int(),
  version: z.number().int(),
  createdAt: z.string(),
});
export type MachineDto = z.infer<typeof machineDto>;

export const maintenanceDto = z.object({
  id: z.string(),
  machine: z.object({
    id: z.string(),
    code: z.string(),
    name: z.string(),
    type: z.enum(MACHINE_TYPES),
    status: z.enum(MACHINE_STATUSES),
    branchId: z.string(),
  }),
  type: z.enum(MAINTENANCE_TYPES),
  status: z.enum(MAINTENANCE_STATUSES),
  title: z.string(),
  description: z.string().nullable(),
  scheduledFor: z.string().nullable(),
  reportedAt: z.string(),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  downtimeMinutes: z.number().int().nullable(),
  cost: z.string().nullable(),
  performedBy: z.string().nullable(),
  resolution: z.string().nullable(),
  reportedBy: userRef,
  completedBy: userRef,
  expense: z.object({ id: z.string(), expenseNumber: z.string(), status: z.string() }).nullable(),
  /** Set when a breakdown was reported while a batch was running on the machine. */
  runningBatch: batchRef.nullable(),
  version: z.number().int(),
  createdAt: z.string(),
});
export type MaintenanceDto = z.infer<typeof maintenanceDto>;

export const maintenanceDueDto = z.object({
  machine: z.object({
    id: z.string(),
    code: z.string(),
    name: z.string(),
    type: z.enum(MACHINE_TYPES),
    status: z.enum(MACHINE_STATUSES),
    branch: branchRef,
  }),
  nextMaintenanceDue: z.string(),
  daysUntilDue: z.number().int(),
  isOverdue: z.boolean(),
  openMaintenance: z.number().int(),
});
export type MaintenanceDueDto = z.infer<typeof maintenanceDueDto>;

const batchOrderDto = z.object({
  id: z.string(),
  orderNumber: z.string(),
  status: z.enum(ORDER_STATUSES),
  customer: z.object({ id: z.string(), name: z.string() }),
  weightKg: z.string().nullable(),
  pieces: z.number().int().nullable(),
});

export const batchConsumptionDto = z.object({
  movementId: z.string(),
  item: z.object({ id: z.string(), sku: z.string(), name: z.string(), unit: z.string() }),
  /** Quantity used (positive). */
  quantity: z.string(),
  unitCost: z.string(),
  /** Cost of the quantity used (positive), at weighted-average cost. */
  totalCost: z.string(),
  createdAt: z.string(),
});

export const batchSummaryDto = z.object({
  id: z.string(),
  batchNumber: z.string(),
  stage: z.enum(BATCH_STAGES),
  status: z.enum(BATCH_STATUSES),
  branch: branchRef,
  machine: z
    .object({
      id: z.string(),
      code: z.string(),
      name: z.string(),
      capacityKg: z.string().nullable(),
    })
    .nullable(),
  operator: z.object({ id: z.string(), name: z.string() }).nullable(),
  programme: z.string().nullable(),
  weightKg: z.string().nullable(),
  isRewash: z.boolean(),
  plannedStartAt: z.string().nullable(),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  expectedMinutes: z.number().int().nullable(),
  durationMinutes: z.number().int().nullable(),
  isDelayed: z.boolean(),
  /** Load weight / machine capacity (0–1+), when both are known. */
  loadFactor: z.string().nullable(),
  orderCount: z.number().int(),
  version: z.number().int(),
  createdAt: z.string(),
});
export type BatchSummaryDto = z.infer<typeof batchSummaryDto>;

export const batchDetailDto = batchSummaryDto.extend({
  orders: z.array(batchOrderDto),
  energyKwh: z.string().nullable(),
  waterLitres: z.string().nullable(),
  notes: z.string().nullable(),
  consumption: z.array(batchConsumptionDto),
  /** Measured chemical cost: stock consumed on this batch at weighted-average cost (TZS). */
  chemicalCost: z.string(),
  createdBy: userRef,
  startedBy: userRef,
  completedBy: userRef,
});
export type BatchDetailDto = z.infer<typeof batchDetailDto>;

const queueOrderDto = z.object({
  id: z.string(),
  orderNumber: z.string(),
  status: z.enum(ORDER_STATUSES),
  customer: z.object({ id: z.string(), name: z.string() }),
  pieces: z.number().int(),
  /** Estimated from piece counts × standard weights (or recorded kg). */
  estimatedKg: z.string(),
  dueAt: z.string().nullable(),
  priority: z.enum(ORDER_PRIORITIES),
  isExpress: z.boolean(),
  isOverdue: z.boolean(),
});
export type QueueOrderDto = z.infer<typeof queueOrderDto>;

export const productionBoardDto = z.object({
  branchId: z.string().nullable(),
  queues: z.object({
    wash: z.array(queueOrderDto),
    dry: z.array(queueOrderDto),
    iron: z.array(queueOrderDto),
  }),
  batches: z.array(batchSummaryDto),
  machines: z.array(
    z.object({
      id: z.string(),
      code: z.string(),
      name: z.string(),
      type: z.enum(MACHINE_TYPES),
      status: z.enum(MACHINE_STATUSES),
      capacityKg: z.string().nullable(),
      isAvailable: z.boolean(),
      currentBatch: batchRef.nullable(),
      branchId: z.string(),
    }),
  ),
  today: z.object({
    date: z.string(),
    kgWashed: z.string(),
    batchesCompleted: z.number().int(),
    rewashBatches: z.number().int(),
    /** Sum of the daily targets of the branches shown, when set. */
    targetKg: z.string().nullable(),
    targetPercent: z.number().nullable(),
  }),
});
export type ProductionBoardDto = z.infer<typeof productionBoardDto>;

export const productionForecastDto = z.object({
  branchId: z.string().nullable(),
  /** Every figure here is an estimate from piece counts × standard weights and rated capacity. */
  estimated: z.literal(true),
  workingMinutesPerDay: z.number().int(),
  days: z.array(
    z.object({
      date: z.string(),
      collectionOrders: z.number().int(),
      collectionKg: z.string(),
      dueOrders: z.number().int(),
      dueKg: z.string(),
      washerCapacityKg: z.string(),
      /** (collection + due) kg / washer capacity; null when capacity is unknown. */
      loadPercent: z.number().nullable(),
    }),
  ),
});
export type ProductionForecastDto = z.infer<typeof productionForecastDto>;

export const productionStatsDto = z.object({
  from: z.string(),
  to: z.string(),
  branchId: z.string().nullable(),
  /** Utilization is running hours divided by days × this many working hours. */
  workingHoursPerDay: z.number().int(),
  totals: z.object({
    kgWashed: z.string(),
    washBatches: z.number().int(),
    rewashBatches: z.number().int(),
    rewashRate: z.number().nullable(),
    batchesCompleted: z.number().int(),
    averageBatchMinutes: z.number().nullable(),
    delayedBatches: z.number().int(),
  }),
  machines: z.array(
    z.object({
      id: z.string(),
      code: z.string(),
      name: z.string(),
      type: z.enum(MACHINE_TYPES),
      batches: z.number().int(),
      kg: z.string(),
      runningHours: z.string(),
      averageLoadFactor: z.number().nullable(),
      utilizationPercent: z.number(),
    }),
  ),
  operators: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      batches: z.number().int(),
      kg: z.string(),
      runningHours: z.string(),
    }),
  ),
  quality: z.object({
    inspections: z.number().int(),
    failed: z.number().int(),
    failureRate: z.number().nullable(),
    rewashPieces: z.number().int(),
    stainedPieces: z.number().int(),
    damagedPieces: z.number().int(),
  }),
});
export type ProductionStatsDto = z.infer<typeof productionStatsDto>;

export const inspectionDto = z.object({
  id: z.string(),
  order: z.object({
    id: z.string(),
    orderNumber: z.string(),
    status: z.enum(ORDER_STATUSES),
    customer: z.object({ id: z.string(), name: z.string() }),
    branchId: z.string(),
  }),
  result: z.enum(INSPECTION_RESULTS),
  checklist: z.array(
    z.object({ key: z.enum(QC_CHECKLIST), passed: z.boolean(), note: z.string().nullable() }),
  ),
  piecesInspected: z.number().int().nullable(),
  countMatches: z.boolean().nullable(),
  stainedPieces: z.number().int(),
  damagedPieces: z.number().int(),
  rewashPieces: z.number().int(),
  notes: z.string().nullable(),
  inspector: userRef,
  approvedBy: userRef,
  approvedAt: z.string().nullable(),
  /** PASSED and waiting for someone with approval rights to release the order. */
  awaitingApproval: z.boolean(),
  photos: z.array(
    z.object({ id: z.string(), fileName: z.string(), url: z.string(), createdAt: z.string() }),
  ),
  createdAt: z.string(),
});
export type InspectionDto = z.infer<typeof inspectionDto>;

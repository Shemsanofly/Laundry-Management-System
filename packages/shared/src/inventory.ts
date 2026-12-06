/**
 * Phase 3 inventory, purchasing, expenses and utility meters: request schemas and response DTOs
 * shared by the API and the web app.
 *
 * Quantities are decimal strings with 3 places, unit costs 4 places and money 2 places. All
 * inventory values, purchase orders and expenses are in TZS, the currency stock is valued in.
 */
import { z } from 'zod';
import {
  PAYMENT_METHODS,
  dateOnlySchema,
  dateTimeSchema,
  positiveMoneySchema,
} from './operations.js';
import { emailSchema, tzPhoneSchema } from './validation.js';

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

const idSchema = z.string().min(1).max(40);

const codeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .min(2, 'Must be at least 2 characters')
  .max(20, 'Must be at most 20 characters')
  .regex(/^[A-Z0-9][A-Z0-9-_]*$/, 'Use letters, numbers, hyphens and underscores');

const skuSchema = z
  .string()
  .trim()
  .toUpperCase()
  .min(2, 'Must be at least 2 characters')
  .max(30, 'Must be at most 30 characters')
  .regex(/^[A-Z0-9][A-Z0-9-_.]*$/, 'Use letters, numbers, dots, hyphens and underscores');

/** Stock quantity, more than 0, up to 3 decimal places. */
export const stockQuantitySchema = z
  .string()
  .trim()
  .regex(/^\d{1,11}(\.\d{1,3})?$/, 'Enter a quantity with up to 3 decimal places')
  .refine((v) => Number(v) > 0, 'Must be more than 0');
/** Signed, non-zero quantity for adjustments. */
export const signedStockQuantitySchema = z
  .string()
  .trim()
  .regex(/^-?\d{1,11}(\.\d{1,3})?$/, 'Enter a quantity with up to 3 decimal places')
  .refine((v) => Number(v) !== 0, 'Must not be 0');
/** Reorder level: 0 or more. */
export const reorderLevelSchema = z
  .string()
  .trim()
  .regex(/^\d{1,11}(\.\d{1,3})?$/, 'Enter a quantity with up to 3 decimal places');
/** Cost per unit in TZS, up to 4 decimal places. */
export const unitCostSchema = z
  .string()
  .trim()
  .regex(/^\d{1,10}(\.\d{1,4})?$/, 'Enter a cost with up to 4 decimal places');

const reasonSchema = z.string().trim().min(3, 'Give a reason').max(255);

const uniqueBy =
  <T>(key: (v: T) => string, message: string) =>
  (rows: T[], ctx: z.RefinementCtx) => {
    const seen = new Set<string>();
    rows.forEach((r, i) => {
      const k = key(r);
      if (seen.has(k)) ctx.addIssue({ code: 'custom', message, path: [i] });
      seen.add(k);
    });
  };

// ── Enums ──────────────────────────────────────────────────────────────────

export const INVENTORY_CATEGORIES = [
  'DETERGENT',
  'BLEACH',
  'SOFTENER',
  'CHEMICAL',
  'PACKAGING',
  'BAGS',
  'SPARE_PART',
  'OTHER',
] as const;
export type InventoryCategory = (typeof INVENTORY_CATEGORIES)[number];

export const STOCK_UNITS = ['KG', 'LITRE', 'PIECE', 'BOX', 'ROLL'] as const;
export type StockUnit = (typeof STOCK_UNITS)[number];

export const STOCK_MOVEMENT_TYPES = [
  'OPENING',
  'RECEIPT',
  'CONSUMPTION',
  'ADJUSTMENT',
  'TRANSFER_IN',
  'TRANSFER_OUT',
] as const;
export type StockMovementType = (typeof STOCK_MOVEMENT_TYPES)[number];

export const PURCHASE_ORDER_STATUSES = [
  'DRAFT',
  'APPROVED',
  'PARTIALLY_RECEIVED',
  'RECEIVED',
  'CLOSED',
  'CANCELLED',
] as const;
export type PurchaseOrderStatus = (typeof PURCHASE_ORDER_STATUSES)[number];

export const EXPENSE_CATEGORIES = [
  'ELECTRICITY',
  'WATER',
  'FUEL',
  'RENT',
  'SALARIES',
  'MAINTENANCE',
  'SUPPLIES',
  'TRANSPORT',
  'OTHER',
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const EXPENSE_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number];

export const UTILITY_TYPES = ['ELECTRICITY', 'WATER'] as const;
export type UtilityType = (typeof UTILITY_TYPES)[number];
/** Meter units: kWh for electricity, cubic metres for water. */
export const UTILITY_UNITS: Record<UtilityType, 'kWh' | 'm3'> = { ELECTRICITY: 'kWh', WATER: 'm3' };

// ── Requests ───────────────────────────────────────────────────────────────

export const inventoryItemInputSchema = z.object({
  sku: skuSchema,
  name: z.string().trim().min(2).max(120),
  category: z.enum(INVENTORY_CATEGORIES),
  unit: z.enum(STOCK_UNITS),
  description: optionalText(500),
  reorderLevel: reorderLevelSchema.nullable().optional(),
  isActive: z.boolean().default(true),
});
export type InventoryItemInput = z.input<typeof inventoryItemInputSchema>;
export const inventoryItemUpdateSchema = inventoryItemInputSchema.partial();
export type InventoryItemUpdateInput = z.input<typeof inventoryItemUpdateSchema>;

export const stockLevelUpdateSchema = z.object({
  itemId: idSchema,
  branchId: idSchema,
  /** Null falls back to the item's default reorder level. */
  reorderLevel: reorderLevelSchema.nullable(),
});
export type StockLevelUpdateInput = z.input<typeof stockLevelUpdateSchema>;

export const openingStockSchema = z.object({
  branchId: idSchema,
  itemId: idSchema,
  quantity: stockQuantitySchema,
  unitCost: unitCostSchema,
});
export type OpeningStockInput = z.input<typeof openingStockSchema>;

export const stockAdjustmentSchema = z
  .object({
    branchId: idSchema,
    itemId: idSchema,
    quantity: signedStockQuantitySchema,
    /** Cost of stock found (positive adjustments only); defaults to the current average cost. */
    unitCost: unitCostSchema.nullable().optional(),
    reason: reasonSchema,
  })
  .refine((v) => !(v.unitCost && Number(v.quantity) < 0), {
    message: 'A cost can only be given when adding stock',
    path: ['unitCost'],
  });
export type StockAdjustmentInput = z.input<typeof stockAdjustmentSchema>;

const stockLines = z
  .array(z.object({ itemId: idSchema, quantity: stockQuantitySchema }))
  .min(1, 'Add at least one item')
  .max(50)
  .superRefine(uniqueBy((l) => l.itemId, 'Each item can only be listed once'));

export const stockConsumptionSchema = z.object({
  branchId: idSchema,
  reason: reasonSchema,
  items: stockLines,
});
export type StockConsumptionInput = z.input<typeof stockConsumptionSchema>;

export const stockTransferSchema = z
  .object({
    fromBranchId: idSchema,
    toBranchId: idSchema,
    reason: optionalText(255),
    items: stockLines,
  })
  .refine((v) => v.fromBranchId !== v.toBranchId, {
    message: 'Choose a different branch to transfer to',
    path: ['toBranchId'],
  });
export type StockTransferInput = z.input<typeof stockTransferSchema>;

export const supplierInputSchema = z.object({
  code: codeSchema,
  name: z.string().trim().min(2).max(160),
  contactName: optionalText(120),
  email: emailSchema.nullable().optional(),
  phone: tzPhoneSchema.nullable().optional(),
  address: optionalText(255),
  tin: optionalText(32),
  paymentTermsDays: z.number().int().min(0).max(365).default(30),
  notes: optionalText(1000),
  isActive: z.boolean().default(true),
});
export type SupplierInput = z.input<typeof supplierInputSchema>;
export const supplierUpdateSchema = supplierInputSchema.partial();
export type SupplierUpdateInput = z.input<typeof supplierUpdateSchema>;

const poLines = z
  .array(z.object({ itemId: idSchema, quantity: stockQuantitySchema, unitCost: unitCostSchema }))
  .min(1, 'Add at least one line')
  .max(100)
  .superRefine(uniqueBy((l) => l.itemId, 'Each item can only be ordered once per order'));

export const purchaseOrderInputSchema = z.object({
  supplierId: idSchema,
  branchId: idSchema,
  /** Defaults to today in the workspace time zone. */
  orderDate: dateOnlySchema.optional(),
  expectedDate: dateOnlySchema.nullable().optional(),
  notes: optionalText(1000),
  lines: poLines,
});
export type PurchaseOrderInput = z.input<typeof purchaseOrderInputSchema>;
export const purchaseOrderUpdateSchema = z.object({
  version: z.number().int().min(1),
  supplierId: idSchema.optional(),
  branchId: idSchema.optional(),
  orderDate: dateOnlySchema.optional(),
  expectedDate: dateOnlySchema.nullable().optional(),
  notes: optionalText(1000),
  lines: poLines.optional(),
});
export type PurchaseOrderUpdateInput = z.input<typeof purchaseOrderUpdateSchema>;

/** Body for state changes guarded by optimistic locking (approve, cancel, close). */
export const versionedActionSchema = z.object({ version: z.number().int().min(1) });
export type VersionedActionInput = z.input<typeof versionedActionSchema>;

export const goodsReceiptInputSchema = z.object({
  /** Defaults to now; cannot be in the future. */
  receivedAt: dateTimeSchema.optional(),
  supplierRef: optionalText(60),
  notes: optionalText(500),
  lines: z
    .array(z.object({ lineId: idSchema, quantity: stockQuantitySchema }))
    .min(1, 'Receive at least one line')
    .max(100)
    .superRefine(uniqueBy((l) => l.lineId, 'Each line can only be received once per delivery')),
});
export type GoodsReceiptInput = z.input<typeof goodsReceiptInputSchema>;

const expenseFields = {
  category: z.enum(EXPENSE_CATEGORIES),
  description: z.string().trim().min(2).max(255),
  amount: positiveMoneySchema,
  expenseDate: dateOnlySchema,
  branchId: idSchema.nullable().optional(),
  supplierId: idSchema.nullable().optional(),
  machineId: idSchema.nullable().optional(),
  paymentMethod: z.enum(PAYMENT_METHODS).nullable().optional(),
  reference: optionalText(80),
  notes: optionalText(1000),
};
export const expenseInputSchema = z.object(expenseFields);
export type ExpenseInput = z.input<typeof expenseInputSchema>;
export const expenseUpdateSchema = z
  .object(expenseFields)
  .partial()
  .extend({ version: z.number().int().min(1) });
export type ExpenseUpdateInput = z.input<typeof expenseUpdateSchema>;
export const expenseRejectSchema = z.object({
  version: z.number().int().min(1),
  reason: reasonSchema,
});
export type ExpenseRejectInput = z.input<typeof expenseRejectSchema>;

export const utilityReadingInputSchema = z.object({
  branchId: idSchema,
  type: z.enum(UTILITY_TYPES),
  readingDate: dateOnlySchema,
  meterValue: z
    .string()
    .trim()
    .regex(/^\d{1,12}(\.\d{1,2})?$/, 'Enter the meter value with up to 2 decimal places'),
  notes: optionalText(255),
});
export type UtilityReadingInput = z.input<typeof utilityReadingInputSchema>;

// ── Responses ──────────────────────────────────────────────────────────────

const ref = z.object({ id: z.string(), code: z.string(), name: z.string() });
const person = z.object({ id: z.string(), name: z.string() });
const itemRef = z.object({
  id: z.string(),
  sku: z.string(),
  name: z.string(),
  unit: z.enum(STOCK_UNITS),
  category: z.enum(INVENTORY_CATEGORIES),
});

export const inventoryItemDto = z.object({
  id: z.string(),
  sku: z.string(),
  name: z.string(),
  category: z.enum(INVENTORY_CATEGORIES),
  unit: z.enum(STOCK_UNITS),
  description: z.string().nullable(),
  /** Default reorder level for branches without their own. */
  reorderLevel: z.string().nullable(),
  isActive: z.boolean(),
  /** Stock across the branches the caller can see. */
  quantity: z.string(),
  value: z.string(),
  createdAt: z.string(),
});
export type InventoryItemDto = z.infer<typeof inventoryItemDto>;

export const stockLevelDto = z.object({
  id: z.string(),
  item: itemRef,
  branch: ref,
  quantity: z.string(),
  averageCost: z.string(),
  value: z.string(),
  /** Effective reorder level: the branch's own, else the item default. */
  reorderLevel: z.string().nullable(),
  branchReorderLevel: z.string().nullable(),
  isLow: z.boolean(),
  updatedAt: z.string(),
});
export type StockLevelDto = z.infer<typeof stockLevelDto>;

export const inventoryItemDetailDto = inventoryItemDto.extend({
  levels: z.array(stockLevelDto),
  movementCount: z.number().int(),
});
export type InventoryItemDetailDto = z.infer<typeof inventoryItemDetailDto>;

export const stockMovementDto = z.object({
  id: z.string(),
  item: itemRef,
  branch: ref,
  type: z.enum(STOCK_MOVEMENT_TYPES),
  /** Signed: positive into stock, negative out. */
  quantity: z.string(),
  unitCost: z.string(),
  totalCost: z.string(),
  balanceAfter: z.string(),
  reason: z.string().nullable(),
  batch: z.object({ id: z.string(), batchNumber: z.string() }).nullable(),
  goodsReceipt: z.object({ id: z.string(), receiptNumber: z.string() }).nullable(),
  purchaseOrderId: z.string().nullable(),
  transferRef: z.string().nullable(),
  createdBy: person.nullable(),
  createdAt: z.string(),
});
export type StockMovementDto = z.infer<typeof stockMovementDto>;

export const stockChangeResultDto = z.object({ movements: z.array(stockMovementDto) });
export type StockChangeResultDto = z.infer<typeof stockChangeResultDto>;

export const stockValuationDto = z.object({
  branchId: z.string().nullable(),
  currency: z.literal('TZS'),
  categories: z.array(
    z.object({
      category: z.enum(INVENTORY_CATEGORIES),
      /** Item × branch stock records with stock on hand. */
      lines: z.number().int(),
      value: z.string(),
    }),
  ),
  total: z.string(),
  /** Stock is valued at weighted-average purchase cost. */
  method: z.literal('WEIGHTED_AVERAGE'),
});
export type StockValuationDto = z.infer<typeof stockValuationDto>;

export const supplierDto = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  contactName: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  address: z.string().nullable(),
  tin: z.string().nullable(),
  paymentTermsDays: z.number().int(),
  notes: z.string().nullable(),
  isActive: z.boolean(),
  purchaseOrderCount: z.number().int(),
  createdAt: z.string(),
});
export type SupplierDto = z.infer<typeof supplierDto>;

export const purchaseOrderSummaryDto = z.object({
  id: z.string(),
  poNumber: z.string(),
  status: z.enum(PURCHASE_ORDER_STATUSES),
  supplier: ref,
  branch: ref,
  orderDate: z.string(),
  expectedDate: z.string().nullable(),
  currency: z.literal('TZS'),
  total: z.string(),
  /** Value of the goods received so far, at order prices. */
  receivedValue: z.string(),
  lineCount: z.number().int(),
  version: z.number().int(),
  createdAt: z.string(),
});
export type PurchaseOrderSummaryDto = z.infer<typeof purchaseOrderSummaryDto>;

export const purchaseOrderLineDto = z.object({
  id: z.string(),
  item: itemRef,
  quantityOrdered: z.string(),
  quantityReceived: z.string(),
  quantityRemaining: z.string(),
  unitCost: z.string(),
  lineTotal: z.string(),
});
export type PurchaseOrderLineDto = z.infer<typeof purchaseOrderLineDto>;

export const goodsReceiptDto = z.object({
  id: z.string(),
  receiptNumber: z.string(),
  receivedAt: z.string(),
  supplierRef: z.string().nullable(),
  notes: z.string().nullable(),
  receivedBy: person.nullable(),
  lines: z.array(
    z.object({
      lineId: z.string(),
      item: itemRef,
      quantity: z.string(),
      unitCost: z.string(),
      value: z.string(),
    }),
  ),
  value: z.string(),
});
export type GoodsReceiptDto = z.infer<typeof goodsReceiptDto>;

export const purchaseOrderDetailDto = purchaseOrderSummaryDto.extend({
  notes: z.string().nullable(),
  lines: z.array(purchaseOrderLineDto),
  receipts: z.array(goodsReceiptDto),
  createdBy: person.nullable(),
  approvedBy: person.nullable(),
  approvedAt: z.string().nullable(),
  cancelledAt: z.string().nullable(),
});
export type PurchaseOrderDetailDto = z.infer<typeof purchaseOrderDetailDto>;

export const expenseDto = z.object({
  id: z.string(),
  expenseNumber: z.string(),
  category: z.enum(EXPENSE_CATEGORIES),
  description: z.string(),
  amount: z.string(),
  currency: z.literal('TZS'),
  expenseDate: z.string(),
  branch: ref.nullable(),
  supplier: ref.nullable(),
  machine: ref.nullable(),
  /** Set for repair costs recorded from a completed maintenance job. */
  maintenanceId: z.string().nullable(),
  /** Amount, category and machine of maintenance-linked expenses cannot be edited here. */
  isLinked: z.boolean(),
  paymentMethod: z.enum(PAYMENT_METHODS).nullable(),
  reference: z.string().nullable(),
  notes: z.string().nullable(),
  status: z.enum(EXPENSE_STATUSES),
  submittedBy: person.nullable(),
  approvedBy: person.nullable(),
  approvedAt: z.string().nullable(),
  rejectionReason: z.string().nullable(),
  version: z.number().int(),
  createdAt: z.string(),
});
export type ExpenseDto = z.infer<typeof expenseDto>;

export const expenseListDto = z.object({
  data: z.array(expenseDto),
  meta: z.object({
    page: z.number().int(),
    pageSize: z.number().int(),
    total: z.number().int(),
    totalPages: z.number().int(),
  }),
  totals: z.object({
    /** Sum of every expense matching the filters. */
    amount: z.string(),
    /** Sum of the approved ones; only approved expenses count in cost reports. */
    approved: z.string(),
  }),
});
export type ExpenseListDto = z.infer<typeof expenseListDto>;

export const utilityReadingDto = z.object({
  id: z.string(),
  branch: ref,
  type: z.enum(UTILITY_TYPES),
  unit: z.enum(['kWh', 'm3']),
  readingDate: z.string(),
  meterValue: z.string(),
  /** Measured consumption since the previous reading of the same meter; null for the first. */
  consumption: z.string().nullable(),
  daysSincePrevious: z.number().int().nullable(),
  notes: z.string().nullable(),
  createdBy: person.nullable(),
  createdAt: z.string(),
});
export type UtilityReadingDto = z.infer<typeof utilityReadingDto>;

export const utilitySummaryDto = z.object({
  from: z.string(),
  to: z.string(),
  /** Consumption is measured from meter readings, never estimated. */
  source: z.literal('MEASURED'),
  rows: z.array(
    z.object({
      branch: ref,
      type: z.enum(UTILITY_TYPES),
      unit: z.enum(['kWh', 'm3']),
      consumption: z.string(),
      readings: z.number().int(),
    }),
  ),
});
export type UtilitySummaryDto = z.infer<typeof utilitySummaryDto>;

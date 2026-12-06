/**
 * Phase 3 costing: batch costing, cost per kilogram and customer profitability.
 *
 * Every cost component says where its figure comes from, so measured values are never mixed up
 * with estimates:
 *  - MEASURED: amounts recorded in LinenFlow (approved expenses, stock consumed at weighted
 *    average cost).
 *  - CALCULATED: measured quantities (meter readings, a batch's own meter, attendance hours)
 *    multiplied by a rate configured in the workspace (utility tariff, employee hourly cost).
 *  - ESTIMATED: derived from equipment ratings (rated kW × run time, litres per cycle).
 *  - ALLOCATED: a share of costs that are not tied to one batch, branch or customer.
 *  - MISSING: nothing was recorded, so the component is left out of the total.
 */
import { z } from 'zod';

export const COST_BASES = ['MEASURED', 'CALCULATED', 'ESTIMATED', 'ALLOCATED', 'MISSING'] as const;
export type CostBasis = (typeof COST_BASES)[number];

export const COST_COMPONENTS = [
  'CHEMICALS',
  'ELECTRICITY',
  'WATER',
  'LABOUR',
  'MAINTENANCE',
  'OVERHEADS',
] as const;
export type CostComponentKey = (typeof COST_COMPONENTS)[number];

/** Where a component's figure was taken from. */
export const COST_SOURCES = [
  'STOCK_LEDGER',
  'EXPENSES',
  'METER_READINGS',
  'BATCH_METERS',
  'MACHINE_RATINGS',
  'ATTENDANCE',
  'NONE',
] as const;
export type CostSource = (typeof COST_SOURCES)[number];

export const costingPeriodQuery = z
  .object({
    from: z.iso.date(),
    to: z.iso.date(),
    branchId: z.string().min(1).max(40).optional(),
  })
  .refine((v) => v.from <= v.to, {
    message: 'The start date must be on or before the end date',
    path: ['to'],
  });

const branchRef = z.object({ id: z.string(), code: z.string(), name: z.string() });

export const costComponentDto = z.object({
  key: z.enum(COST_COMPONENTS),
  /** TZS; null when the component could not be costed (basis MISSING). */
  amount: z.string().nullable(),
  basis: z.enum(COST_BASES),
  source: z.enum(COST_SOURCES),
  /** Physical quantity behind the amount, e.g. kWh, m³ or hours. */
  quantity: z.string().nullable(),
  unit: z.enum(['kWh', 'm3', 'h']).nullable(),
  /** Part of `amount` that is a share of workspace-wide costs (branch reports only). */
  allocatedAmount: z.string().nullable(),
  /** No tariff or hourly cost is set, so a measured or estimated quantity could not be costed. */
  rateMissing: z.boolean(),
});
export type CostComponentDto = z.infer<typeof costComponentDto>;

const basisTotals = z.object({
  measured: z.string(),
  calculated: z.string(),
  estimated: z.string(),
  allocated: z.string(),
});

export const batchCostDto = z.object({
  batch: z.object({
    id: z.string(),
    batchNumber: z.string(),
    stage: z.enum(['WASH', 'DRY', 'IRON']),
    isRewash: z.boolean(),
    branch: branchRef,
    machine: branchRef.nullable(),
    startedAt: z.string().nullable(),
    completedAt: z.string().nullable(),
    durationMinutes: z.number().int().nullable(),
  }),
  /** Measured load weight. */
  weightKg: z.string().nullable(),
  components: z.array(costComponentDto),
  totalCost: z.string(),
  costPerKg: z.string().nullable(),
  byBasis: basisTotals,
});
export type BatchCostDto = z.infer<typeof batchCostDto>;

export const batchCostDetailDto = batchCostDto.extend({
  consumption: z.array(
    z.object({
      item: z.object({ id: z.string(), sku: z.string(), name: z.string() }),
      quantity: z.string(),
      unit: z.string(),
      unitCost: z.string(),
      totalCost: z.string(),
    }),
  ),
  /** How the batch's cost is shared among its orders. */
  orders: z.array(
    z.object({
      order: z.object({ id: z.string(), orderNumber: z.string() }),
      customer: z.object({ id: z.string(), code: z.string(), name: z.string() }),
      share: z.string(),
      shareBasis: z.enum(['WEIGHED', 'ESTIMATED_WEIGHT', 'EQUAL']),
      weightKg: z.string().nullable(),
      cost: z.string(),
    }),
  ),
});
export type BatchCostDetailDto = z.infer<typeof batchCostDetailDto>;

export const batchCostListDto = z.object({
  data: z.array(batchCostDto),
  meta: z.object({
    page: z.number().int(),
    pageSize: z.number().int(),
    total: z.number().int(),
    totalPages: z.number().int(),
  }),
  totals: z.object({
    batches: z.number().int(),
    weightKg: z.string(),
    totalCost: z.string(),
    /** Total cost of batches with a weight, divided by their weight. */
    costPerKg: z.string().nullable(),
    byBasis: basisTotals,
  }),
});
export type BatchCostListDto = z.infer<typeof batchCostListDto>;

export const costPerKgDto = z.object({
  from: z.string(),
  to: z.string(),
  branch: branchRef.nullable(),
  /** Measured: weight of wash batches completed in the period. */
  kgProcessed: z.string(),
  washBatches: z.number().int(),
  components: z.array(costComponentDto),
  totalCost: z.string(),
  costPerKg: z.string().nullable(),
  byBasis: basisTotals,
  /** Share of the total that is MEASURED (0–100). */
  measuredPercent: z.string().nullable(),
  /** Invoiced revenue excluding VAT, TZS invoices issued in the period. */
  revenue: z.string(),
  revenuePerKg: z.string().nullable(),
  marginPerKg: z.string().nullable(),
  /** Issued invoices in other currencies, left out of revenue. */
  otherCurrencyInvoices: z.number().int(),
  /** Expenses still awaiting approval in the period; they are not counted. */
  pendingExpenses: z.number().int(),
});
export type CostPerKgDto = z.infer<typeof costPerKgDto>;

export const customerProfitabilityDto = z.object({
  from: z.string(),
  to: z.string(),
  branch: branchRef.nullable(),
  rows: z.array(
    z.object({
      customer: z.object({ id: z.string(), code: z.string(), name: z.string() }),
      revenue: z.string(),
      /** This customer's share of washed kg, by order share of each batch. */
      kgProcessed: z.string(),
      /** Batch costs (chemicals, energy, water) shared by order. */
      directCost: z.string(),
      /** Remaining period costs shared by kg. */
      allocatedCost: z.string(),
      profit: z.string(),
      marginPercent: z.string().nullable(),
      costPerKg: z.string().nullable(),
      revenuePerKg: z.string().nullable(),
    }),
  ),
  totals: z.object({
    revenue: z.string(),
    kgProcessed: z.string(),
    directCost: z.string(),
    allocatedCost: z.string(),
    profit: z.string(),
  }),
  /** The period cost behind the allocation includes estimates. */
  includesEstimates: z.boolean(),
});
export type CustomerProfitabilityDto = z.infer<typeof customerProfitabilityDto>;

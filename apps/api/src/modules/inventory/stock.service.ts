/** Inventory items, branch stock levels, the stock ledger and manual stock changes. */
import type {
  inventoryItemInputSchema,
  inventoryItemUpdateSchema,
  openingStockSchema,
  stockAdjustmentSchema,
  stockConsumptionSchema,
  stockLevelUpdateSchema,
  stockTransferSchema,
  InventoryCategory,
  StockMovementType,
} from '@linenflow/shared';
import type { Prisma } from '@prisma/client';
import type { z } from 'zod';
import { auditByUser, diff } from '../../lib/audit.js';
import { branchFilter, canUseBranch, requireBranch } from '../../lib/branch-access.js';
import { conflict, notFound } from '../../lib/errors.js';
import { dec, ZERO } from '../../lib/money.js';
import { nextDocumentNumber } from '../../lib/numbering.js';
import { pageArgs, paginated } from '../../lib/pagination.js';
import { isUniqueViolation } from '../../lib/prisma.js';
import type { RequestMeta } from '../../lib/request-meta.js';
import type { TenantTx } from '../../lib/tenant-db.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import {
  amount,
  branchRef,
  cost,
  itemSelect,
  personOf,
  qty,
  qtyOrNull,
  userNames,
} from './inventory.common.js';
import {
  notifyLowStock,
  postStockMovement,
  type LowStockAlert,
  type StockPosting,
} from './stock-ledger.js';

// ── Items ──────────────────────────────────────────────────────────────────

type ItemRow = Prisma.InventoryItemGetPayload<object>;

async function visibleTotals(auth: AuthContext, itemIds: string[]) {
  const totals = new Map<string, { quantity: Prisma.Decimal; value: Prisma.Decimal }>();
  if (!itemIds.length) return totals;
  const levels = await auth.db.stockLevel.findMany({
    where: { itemId: { in: itemIds }, ...branchFilter(auth) },
    select: { itemId: true, quantity: true, averageCost: true },
  });
  for (const l of levels) {
    const t = totals.get(l.itemId) ?? { quantity: ZERO, value: ZERO };
    totals.set(l.itemId, {
      quantity: t.quantity.plus(l.quantity),
      value: t.value.plus(dec(l.quantity).times(l.averageCost)),
    });
  }
  return totals;
}

function toItemDto(
  i: ItemRow,
  totals: Map<string, { quantity: Prisma.Decimal; value: Prisma.Decimal }>,
) {
  const t = totals.get(i.id);
  return {
    id: i.id,
    sku: i.sku,
    name: i.name,
    category: i.category,
    unit: i.unit,
    description: i.description,
    reorderLevel: qtyOrNull(i.reorderLevel),
    isActive: i.isActive,
    quantity: qty(t?.quantity ?? 0),
    value: amount(t?.value ?? 0),
    createdAt: i.createdAt.toISOString(),
  };
}

export async function listItems(
  auth: AuthContext,
  q: {
    page: number;
    pageSize: number;
    search?: string;
    category?: InventoryCategory;
    includeInactive: boolean;
  },
) {
  const where: Prisma.InventoryItemWhereInput = {
    ...(q.includeInactive ? {} : { isActive: true }),
    ...(q.category ? { category: q.category } : {}),
    ...(q.search
      ? {
          OR: [
            { name: { contains: q.search, mode: 'insensitive' } },
            { sku: { contains: q.search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };
  const [rows, total] = await Promise.all([
    auth.db.inventoryItem.findMany({
      where,
      orderBy: { name: 'asc' },
      ...pageArgs(q.page, q.pageSize),
    }),
    auth.db.inventoryItem.count({ where }),
  ]);
  const totals = await visibleTotals(
    auth,
    rows.map((r) => r.id),
  );
  return paginated(
    rows.map((r) => toItemDto(r, totals)),
    total,
    q.page,
    q.pageSize,
  );
}

async function loadItem(auth: AuthContext, id: string, db: AuthContext['db'] | TenantTx = auth.db) {
  const item = await db.inventoryItem.findFirst({ where: { id } });
  if (!item) throw notFound('Inventory item');
  return item;
}

export async function getItem(auth: AuthContext, id: string) {
  const item = await loadItem(auth, id);
  const [levels, movementCount] = await Promise.all([
    auth.db.stockLevel.findMany({
      where: { itemId: id, ...branchFilter(auth) },
      include: levelInclude,
      orderBy: { branch: { name: 'asc' } },
    }),
    auth.db.stockMovement.count({ where: { itemId: id, ...branchFilter(auth) } }),
  ]);
  const totals = await visibleTotals(auth, [id]);
  return { ...toItemDto(item, totals), levels: levels.map(toLevelDto), movementCount };
}

function skuTaken(err: unknown): never {
  if (isUniqueViolation(err, 'sku'))
    throw conflict('An item with this SKU already exists', 'SKU_TAKEN');
  throw err;
}

export async function createItem(
  auth: AuthContext,
  input: z.output<typeof inventoryItemInputSchema>,
  meta: RequestMeta,
) {
  try {
    const item = await auth.db.$transaction(async (tx) => {
      const i = await tx.inventoryItem.create({
        data: {
          tenantId: auth.tenantId,
          sku: input.sku,
          name: input.name,
          category: input.category,
          unit: input.unit,
          description: input.description ?? null,
          reorderLevel: input.reorderLevel ?? null,
          isActive: input.isActive,
        },
      });
      await auditByUser(tx, auth, meta, 'inventory_item.created', 'inventory_item', i.id, {
        sku: i.sku,
        name: i.name,
      });
      return i;
    });
    return getItem(auth, item.id);
  } catch (err) {
    skuTaken(err);
  }
}

export async function updateItem(
  auth: AuthContext,
  id: string,
  input: z.output<typeof inventoryItemUpdateSchema>,
  meta: RequestMeta,
) {
  const before = await loadItem(auth, id);
  if (input.unit && input.unit !== before.unit) {
    const used = await auth.db.stockMovement.count({ where: { itemId: id } });
    if (used)
      throw conflict('The unit cannot change once the item has stock movements', 'ITEM_IN_USE');
  }
  try {
    await auth.db.$transaction(async (tx) => {
      await tx.inventoryItem.update({ where: { id }, data: input });
      await auditByUser(
        tx,
        auth,
        meta,
        'inventory_item.updated',
        'inventory_item',
        id,
        diff(before, input as Partial<typeof before>, [
          'sku',
          'name',
          'category',
          'unit',
          'description',
          'reorderLevel',
          'isActive',
        ]),
      );
    });
  } catch (err) {
    skuTaken(err);
  }
  return getItem(auth, id);
}

export async function deleteItem(auth: AuthContext, id: string, meta: RequestMeta) {
  const item = await loadItem(auth, id);
  const [movements, poLines] = await Promise.all([
    auth.db.stockMovement.count({ where: { itemId: id } }),
    auth.db.purchaseOrderLine.count({ where: { itemId: id } }),
  ]);
  if (movements || poLines) {
    throw conflict(
      'This item has stock history or purchase orders. Deactivate it instead.',
      'ITEM_IN_USE',
    );
  }
  await auth.db.$transaction(async (tx) => {
    await tx.stockLevel.deleteMany({ where: { itemId: id } });
    await tx.inventoryItem.delete({ where: { id } });
    await auditByUser(tx, auth, meta, 'inventory_item.deleted', 'inventory_item', id, {
      sku: item.sku,
      name: item.name,
    });
  });
}

// ── Stock levels ───────────────────────────────────────────────────────────

const levelInclude = {
  item: { select: { ...itemSelect.select, reorderLevel: true } },
  branch: branchRef,
} satisfies Prisma.StockLevelInclude;
type LevelRow = Prisma.StockLevelGetPayload<{ include: typeof levelInclude }>;

function effectiveReorder(l: LevelRow) {
  return l.reorderLevel ?? l.item.reorderLevel;
}

function isLow(l: LevelRow) {
  const r = effectiveReorder(l);
  return r !== null && dec(l.quantity).lte(r);
}

export function toLevelDto(l: LevelRow) {
  const { reorderLevel: _default, ...item } = l.item;
  return {
    id: l.id,
    item,
    branch: l.branch,
    quantity: qty(l.quantity),
    averageCost: cost(l.averageCost),
    value: amount(dec(l.quantity).times(l.averageCost)),
    reorderLevel: qtyOrNull(effectiveReorder(l)),
    branchReorderLevel: qtyOrNull(l.reorderLevel),
    isLow: isLow(l),
    updatedAt: l.updatedAt.toISOString(),
  };
}

/** Stock rows are filtered in memory (the low-stock test compares against two columns). */
const STOCK_ROW_CAP = 5000;

export async function listStock(
  auth: AuthContext,
  q: {
    page: number;
    pageSize: number;
    branchId?: string;
    category?: InventoryCategory;
    lowOnly: boolean;
    search?: string;
  },
) {
  const where: Prisma.StockLevelWhereInput = {
    ...branchFilter(auth),
    ...(q.branchId ? { branchId: q.branchId } : {}),
    item: {
      isActive: true,
      ...(q.category ? { category: q.category } : {}),
      ...(q.search
        ? {
            OR: [
              { name: { contains: q.search, mode: 'insensitive' } },
              { sku: { contains: q.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    },
  };
  // A branch the caller cannot see yields nothing (branchFilter and branchId are both applied).
  if (q.branchId && !canUseBranch(auth, q.branchId)) return paginated([], 0, q.page, q.pageSize);
  const rows = await auth.db.stockLevel.findMany({
    where,
    include: levelInclude,
    orderBy: [{ item: { name: 'asc' } }, { branch: { name: 'asc' } }],
    take: STOCK_ROW_CAP,
  });
  const filtered = q.lowOnly ? rows.filter(isLow) : rows;
  const start = (q.page - 1) * q.pageSize;
  return paginated(
    filtered.slice(start, start + q.pageSize).map(toLevelDto),
    filtered.length,
    q.page,
    q.pageSize,
  );
}

export async function setReorderLevel(
  auth: AuthContext,
  input: z.output<typeof stockLevelUpdateSchema>,
  meta: RequestMeta,
) {
  await loadItem(auth, input.itemId);
  await requireBranch(auth, input.branchId, { active: false });
  const level = await auth.db.$transaction(async (tx) => {
    const before = await tx.stockLevel.findFirst({
      where: { itemId: input.itemId, branchId: input.branchId },
    });
    const l = await tx.stockLevel.upsert({
      where: {
        tenantId_itemId_branchId: {
          tenantId: auth.tenantId,
          itemId: input.itemId,
          branchId: input.branchId,
        },
      },
      create: {
        tenantId: auth.tenantId,
        itemId: input.itemId,
        branchId: input.branchId,
        reorderLevel: input.reorderLevel,
      },
      update: { reorderLevel: input.reorderLevel, version: { increment: 1 } },
      include: levelInclude,
    });
    await auditByUser(
      tx,
      auth,
      meta,
      'inventory.reorder_level_set',
      'inventory_item',
      input.itemId,
      {
        branchId: input.branchId,
        from: before?.reorderLevel?.toString() ?? null,
        to: input.reorderLevel,
      },
    );
    return l;
  });
  return toLevelDto(level);
}

export async function valuation(auth: AuthContext, branchId?: string) {
  if (branchId && !canUseBranch(auth, branchId)) throw notFound('Branch');
  const levels = await auth.db.stockLevel.findMany({
    where: { ...branchFilter(auth), ...(branchId ? { branchId } : {}), quantity: { gt: 0 } },
    select: { quantity: true, averageCost: true, item: { select: { category: true } } },
  });
  const byCategory = new Map<InventoryCategory, { lines: number; value: Prisma.Decimal }>();
  let total = ZERO;
  for (const l of levels) {
    const v = dec(l.quantity).times(l.averageCost);
    const c = byCategory.get(l.item.category) ?? { lines: 0, value: ZERO };
    byCategory.set(l.item.category, { lines: c.lines + 1, value: c.value.plus(v) });
    total = total.plus(v);
  }
  return {
    branchId: branchId ?? null,
    currency: 'TZS' as const,
    categories: [...byCategory.entries()]
      .map(([category, c]) => ({ category, lines: c.lines, value: amount(c.value) }))
      .sort((a, b) => a.category.localeCompare(b.category)),
    total: amount(total),
    method: 'WEIGHTED_AVERAGE' as const,
  };
}

// ── Ledger ─────────────────────────────────────────────────────────────────

const movementInclude = {
  item: itemSelect,
  branch: branchRef,
  batch: { select: { id: true, batchNumber: true } },
  goodsReceipt: { select: { id: true, receiptNumber: true, purchaseOrderId: true } },
} satisfies Prisma.StockMovementInclude;
type MovementRow = Prisma.StockMovementGetPayload<{ include: typeof movementInclude }>;

async function toMovementDtos(auth: AuthContext, rows: MovementRow[]) {
  const names = await userNames(
    auth.db,
    rows.map((r) => r.createdById),
  );
  return rows.map((m) => ({
    id: m.id,
    item: m.item,
    branch: m.branch,
    type: m.type,
    quantity: qty(m.quantity),
    unitCost: cost(m.unitCost),
    totalCost: amount(m.totalCost),
    balanceAfter: qty(m.balanceAfter),
    reason: m.reason,
    batch: m.batch,
    goodsReceipt: m.goodsReceipt
      ? { id: m.goodsReceipt.id, receiptNumber: m.goodsReceipt.receiptNumber }
      : null,
    purchaseOrderId: m.goodsReceipt?.purchaseOrderId ?? null,
    transferRef: m.transferRef,
    createdBy: personOf(names, m.createdById),
    createdAt: m.createdAt.toISOString(),
  }));
}

export async function listMovements(
  auth: AuthContext,
  q: {
    page: number;
    pageSize: number;
    itemId?: string;
    branchId?: string;
    type?: StockMovementType;
    batchId?: string;
    from?: string;
    to?: string;
  },
) {
  const where: Prisma.StockMovementWhereInput = {
    AND: [
      branchFilter(auth),
      q.branchId ? { branchId: q.branchId } : {},
      q.itemId ? { itemId: q.itemId } : {},
      q.type ? { type: q.type } : {},
      q.batchId ? { batchId: q.batchId } : {},
      q.from || q.to
        ? {
            createdAt: {
              ...(q.from ? { gte: new Date(q.from) } : {}),
              ...(q.to ? { lte: new Date(q.to) } : {}),
            },
          }
        : {},
    ],
  };
  const [rows, total] = await Promise.all([
    auth.db.stockMovement.findMany({
      where,
      include: movementInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...pageArgs(q.page, q.pageSize),
    }),
    auth.db.stockMovement.count({ where }),
  ]);
  return paginated(await toMovementDtos(auth, rows), total, q.page, q.pageSize);
}

async function movementsByIds(auth: AuthContext, ids: string[]) {
  const rows = await auth.db.stockMovement.findMany({
    where: { id: { in: ids } },
    include: movementInclude,
  });
  const order = new Map(ids.map((id, i) => [id, i]));
  rows.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  return { movements: await toMovementDtos(auth, rows) };
}

/** Posts several movements in one transaction, then sends any low-stock alerts. */
async function post(
  auth: AuthContext,
  build: (tx: TenantTx) => Promise<StockPosting[]>,
  audit: (tx: TenantTx, movementIds: string[]) => Promise<void>,
) {
  const alerts: (LowStockAlert | null)[] = [];
  const ids = await auth.db.$transaction(async (tx) => {
    const postings = await build(tx);
    const out: string[] = [];
    for (const p of postings) {
      const r = await postStockMovement(tx, auth, p);
      out.push(r.movementId);
      alerts.push(r.lowStock);
    }
    await audit(tx, out);
    return out;
  });
  await notifyLowStock(auth, alerts);
  return movementsByIds(auth, ids);
}

async function activeItem(tx: TenantTx, id: string) {
  const item = await tx.inventoryItem.findFirst({ where: { id } });
  if (!item) throw notFound('Inventory item');
  if (!item.isActive) throw conflict(`${item.name} is inactive`, 'ITEM_INACTIVE');
  return item;
}

export async function recordOpening(
  auth: AuthContext,
  input: z.output<typeof openingStockSchema>,
  meta: RequestMeta,
) {
  await requireBranch(auth, input.branchId);
  return post(
    auth,
    async (tx) => {
      await activeItem(tx, input.itemId);
      const existing = await tx.stockMovement.count({
        where: { itemId: input.itemId, branchId: input.branchId },
      });
      if (existing) {
        throw conflict(
          'This item already has stock movements at this branch. Use an adjustment instead.',
          'STOCK_ALREADY_STARTED',
        );
      }
      return [
        {
          itemId: input.itemId,
          branchId: input.branchId,
          type: 'OPENING',
          quantity: input.quantity,
          unitCost: input.unitCost,
          reason: 'Opening balance',
        },
      ];
    },
    (tx, ids) =>
      auditByUser(tx, auth, meta, 'inventory.opening_recorded', 'inventory_item', input.itemId, {
        branchId: input.branchId,
        quantity: input.quantity,
        unitCost: input.unitCost,
        movementId: ids[0],
      }),
  );
}

export async function adjustStock(
  auth: AuthContext,
  input: z.output<typeof stockAdjustmentSchema>,
  meta: RequestMeta,
) {
  await requireBranch(auth, input.branchId, { active: false });
  return post(
    auth,
    async (tx) => {
      const item = await tx.inventoryItem.findFirst({ where: { id: input.itemId } });
      if (!item) throw notFound('Inventory item');
      return [
        {
          itemId: input.itemId,
          branchId: input.branchId,
          type: 'ADJUSTMENT',
          quantity: input.quantity,
          unitCost: dec(input.quantity).isNegative() ? null : (input.unitCost ?? null),
          reason: input.reason,
        },
      ];
    },
    (tx, ids) =>
      auditByUser(tx, auth, meta, 'inventory.adjusted', 'inventory_item', input.itemId, {
        branchId: input.branchId,
        quantity: input.quantity,
        reason: input.reason,
        movementId: ids[0],
      }),
  );
}

export async function consumeStock(
  auth: AuthContext,
  input: z.output<typeof stockConsumptionSchema>,
  meta: RequestMeta,
) {
  await requireBranch(auth, input.branchId);
  return post(
    auth,
    async (tx) => {
      for (const l of input.items) {
        const item = await tx.inventoryItem.findFirst({ where: { id: l.itemId } });
        if (!item) throw notFound('Inventory item');
      }
      return input.items.map((l) => ({
        itemId: l.itemId,
        branchId: input.branchId,
        type: 'CONSUMPTION' as const,
        quantity: dec(l.quantity).negated(),
        reason: input.reason,
      }));
    },
    (tx, ids) =>
      auditByUser(tx, auth, meta, 'inventory.consumed', 'branch', input.branchId, {
        reason: input.reason,
        items: input.items,
        movementIds: ids,
      }),
  );
}

export async function transferStock(
  auth: AuthContext,
  input: z.output<typeof stockTransferSchema>,
  meta: RequestMeta,
) {
  await requireBranch(auth, input.fromBranchId);
  const to = await requireBranch(auth, input.toBranchId);
  const alerts: (LowStockAlert | null)[] = [];
  let transferRef = '';
  const ids = await auth.db.$transaction(async (tx) => {
    transferRef = await nextDocumentNumber(tx, auth.tenantId, 'stock_transfer', 'TRF');
    const out: string[] = [];
    for (const l of input.items) {
      const item = await activeItem(tx, l.itemId);
      const reason = input.reason ?? `Transfer to ${to.name}`;
      const sent = await postStockMovement(tx, auth, {
        itemId: item.id,
        branchId: input.fromBranchId,
        type: 'TRANSFER_OUT',
        quantity: dec(l.quantity).negated(),
        reason,
        transferRef,
      });
      // The receiving branch takes the stock at the sending branch's average cost.
      const received = await postStockMovement(tx, auth, {
        itemId: item.id,
        branchId: input.toBranchId,
        type: 'TRANSFER_IN',
        quantity: l.quantity,
        unitCost: sent.unitCost,
        reason,
        transferRef,
      });
      out.push(sent.movementId, received.movementId);
      alerts.push(sent.lowStock, received.lowStock);
    }
    await auditByUser(tx, auth, meta, 'inventory.transferred', 'branch', input.fromBranchId, {
      transferRef,
      toBranchId: input.toBranchId,
      items: input.items,
    });
    return out;
  });
  await notifyLowStock(auth, alerts);
  return movementsByIds(auth, ids);
}

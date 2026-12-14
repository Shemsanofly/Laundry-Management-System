/**
 * The append-only stock ledger. Every change to stock goes through `postStockMovement`, inside the
 * caller's transaction, so the movement row, the branch stock level and the weighted-average cost
 * always agree. Rows in StockMovement are never updated or deleted.
 */
import { Prisma, type StockMovementType } from '@prisma/client';
import { conflict, notFound } from '../../lib/errors.js';
import { dec, round2 } from '../../lib/money.js';
import type { TenantTx } from '../../lib/tenant-db.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import { notifyUsers } from '../notifications/notification.service.js';
import { usersWithPermission } from '../../lib/recipients.js';

export interface StockPosting {
  itemId: string;
  branchId: string;
  type: StockMovementType;
  /** Signed quantity: positive into stock, negative out of stock. Never zero. */
  quantity: Prisma.Decimal.Value;
  /** Cost per unit of stock coming in. Ignored for stock going out (valued at average cost). */
  unitCost?: Prisma.Decimal.Value | null;
  reason?: string | null;
  batchId?: string | null;
  goodsReceiptId?: string | null;
  transferRef?: string | null;
}

export interface LowStockAlert {
  itemId: string;
  branchId: string;
  sku: string;
  name: string;
  quantity: string;
  reorderLevel: string;
}

export interface PostedMovement {
  movementId: string;
  unitCost: Prisma.Decimal;
  totalCost: Prisma.Decimal;
  balanceAfter: Prisma.Decimal;
  /** Set when this movement took stock to or below its reorder level (alert once per dip). */
  lowStock: LowStockAlert | null;
}

const COST_PLACES = 4;

/**
 * Posts one movement. Locks the item's stock row for the branch for the rest of the transaction,
 * so concurrent movements are serialised and stock can never go below zero.
 */
export async function postStockMovement(
  tx: TenantTx,
  auth: AuthContext,
  p: StockPosting,
): Promise<PostedMovement> {
  const qty = dec(p.quantity);
  if (qty.isZero()) throw conflict('A stock movement needs a quantity', 'INVALID_QUANTITY');
  const item = await tx.inventoryItem.findFirst({ where: { id: p.itemId } });
  if (!item) throw notFound('Inventory item');

  await tx.stockLevel.upsert({
    where: {
      tenantId_itemId_branchId: { tenantId: auth.tenantId, itemId: p.itemId, branchId: p.branchId },
    },
    create: { tenantId: auth.tenantId, itemId: p.itemId, branchId: p.branchId },
    update: {},
  });
  await tx.$queryRaw`SELECT id FROM "StockLevel"
    WHERE "tenantId" = ${auth.tenantId} AND "itemId" = ${p.itemId} AND "branchId" = ${p.branchId}
    FOR UPDATE`;
  const level = await tx.stockLevel.findFirstOrThrow({
    where: { itemId: p.itemId, branchId: p.branchId },
  });

  const before = dec(level.quantity);
  const after = before.plus(qty);
  let unitCost: Prisma.Decimal;
  let average = dec(level.averageCost);
  if (qty.isNegative()) {
    if (after.isNegative()) {
      throw conflict(
        `Only ${before.toFixed(3)} ${item.unit.toLowerCase()} of ${item.name} in stock`,
        'INSUFFICIENT_STOCK',
      );
    }
    unitCost = average;
  } else {
    unitCost = p.unitCost === null || p.unitCost === undefined ? average : dec(p.unitCost);
    // Weighted average: existing stock at its average cost plus the new stock at its cost.
    average = before.lte(0)
      ? unitCost
      : before.times(average).plus(qty.times(unitCost)).dividedBy(after);
  }
  average = average.toDecimalPlaces(COST_PLACES, Prisma.Decimal.ROUND_HALF_UP);
  const totalCost = round2(qty.times(unitCost));

  const reorder = level.reorderLevel ?? item.reorderLevel;
  const isLow = reorder !== null && after.lte(dec(reorder));
  const alert = isLow && !level.lowStockNotifiedAt;

  await tx.stockLevel.update({
    where: { id: level.id },
    data: {
      quantity: after,
      averageCost: average,
      version: { increment: 1 },
      lowStockNotifiedAt: isLow ? (level.lowStockNotifiedAt ?? new Date()) : null,
    },
  });
  const movement = await tx.stockMovement.create({
    data: {
      tenantId: auth.tenantId,
      itemId: p.itemId,
      branchId: p.branchId,
      type: p.type,
      quantity: qty,
      unitCost: unitCost.toDecimalPlaces(COST_PLACES, Prisma.Decimal.ROUND_HALF_UP),
      totalCost,
      balanceAfter: after,
      reason: p.reason ?? null,
      batchId: p.batchId ?? null,
      goodsReceiptId: p.goodsReceiptId ?? null,
      transferRef: p.transferRef ?? null,
      createdById: auth.userId,
    },
  });
  return {
    movementId: movement.id,
    unitCost,
    totalCost,
    balanceAfter: after,
    lowStock: alert
      ? {
          itemId: item.id,
          branchId: p.branchId,
          sku: item.sku,
          name: item.name,
          quantity: after.toFixed(3),
          reorderLevel: dec(reorder).toFixed(3),
        }
      : null,
  };
}

/** Sends low-stock alerts. Call after the transaction that posted the movements has committed. */
export async function notifyLowStock(auth: AuthContext, alerts: (LowStockAlert | null)[]) {
  for (const a of alerts) {
    if (!a) continue;
    const userIds = await usersWithPermission(auth.tenantId, 'inventory.edit', a.branchId);
    await notifyUsers({
      tenantId: auth.tenantId,
      userIds,
      type: 'inventory.low_stock',
      severity: 'warning',
      title: `Low stock: ${a.name}`,
      body: `${a.quantity} left (reorder level ${a.reorderLevel}).`,
      link: `/inventory?item=${a.itemId}`,
      data: { itemId: a.itemId, branchId: a.branchId },
      params: {
        item: a.name,
        quantity: String(a.quantity),
        reorderLevel: String(a.reorderLevel),
      },
    });
  }
}

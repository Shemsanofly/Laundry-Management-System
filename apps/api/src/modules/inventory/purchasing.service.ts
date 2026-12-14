/** Suppliers, purchase orders and goods received. */
import type {
  goodsReceiptInputSchema,
  purchaseOrderInputSchema,
  purchaseOrderUpdateSchema,
  supplierInputSchema,
  supplierUpdateSchema,
  PurchaseOrderStatus,
} from '@linenflow/shared';
import { Prisma } from '@prisma/client';
import type { z } from 'zod';
import { auditByUser, diff } from '../../lib/audit.js';
import { branchFilter, requireBranch } from '../../lib/branch-access.js';
import { dateOnlyOrNull, formatDateOnly, parseDateOnly } from '../../lib/dates.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { dec, round2, sum, ZERO } from '../../lib/money.js';
import { nextDocumentNumber } from '../../lib/numbering.js';
import { pageArgs, paginated } from '../../lib/pagination.js';
import { isUniqueViolation } from '../../lib/prisma.js';
import { usersWithPermission } from '../../lib/recipients.js';
import type { RequestMeta } from '../../lib/request-meta.js';
import type { TenantTx } from '../../lib/tenant-db.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import { notifyUsers } from '../notifications/notification.service.js';
import {
  amount,
  branchRef,
  cost,
  itemSelect,
  personOf,
  qty,
  staleVersion,
  tenantToday,
  userNames,
} from './inventory.common.js';
import { notifyLowStock, postStockMovement, type LowStockAlert } from './stock-ledger.js';

// ── Suppliers ──────────────────────────────────────────────────────────────

const supplierInclude = { _count: { select: { purchaseOrders: true } } } as const;
type SupplierRow = Prisma.SupplierGetPayload<{ include: typeof supplierInclude }>;

function toSupplierDto(s: SupplierRow) {
  return {
    id: s.id,
    code: s.code,
    name: s.name,
    contactName: s.contactName,
    email: s.email,
    phone: s.phone,
    address: s.address,
    tin: s.tin,
    paymentTermsDays: s.paymentTermsDays,
    notes: s.notes,
    isActive: s.isActive,
    purchaseOrderCount: s._count.purchaseOrders,
    createdAt: s.createdAt.toISOString(),
  };
}

function codeTaken(err: unknown): never {
  if (isUniqueViolation(err, 'code'))
    throw conflict('A supplier with this code already exists', 'CODE_TAKEN');
  throw err;
}

export async function listSuppliers(
  auth: AuthContext,
  q: { page: number; pageSize: number; search?: string; includeInactive: boolean },
) {
  const where: Prisma.SupplierWhereInput = {
    ...(q.includeInactive ? {} : { isActive: true }),
    ...(q.search
      ? {
          OR: [
            { name: { contains: q.search, mode: 'insensitive' } },
            { code: { contains: q.search, mode: 'insensitive' } },
            { contactName: { contains: q.search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };
  const [rows, total] = await Promise.all([
    auth.db.supplier.findMany({
      where,
      include: supplierInclude,
      orderBy: { name: 'asc' },
      ...pageArgs(q.page, q.pageSize),
    }),
    auth.db.supplier.count({ where }),
  ]);
  return paginated(rows.map(toSupplierDto), total, q.page, q.pageSize);
}

export async function getSupplier(auth: AuthContext, id: string) {
  const s = await auth.db.supplier.findFirst({ where: { id }, include: supplierInclude });
  if (!s) throw notFound('Supplier');
  return toSupplierDto(s);
}

export async function createSupplier(
  auth: AuthContext,
  input: z.output<typeof supplierInputSchema>,
  meta: RequestMeta,
) {
  try {
    const s = await auth.db.$transaction(async (tx) => {
      const created = await tx.supplier.create({
        data: {
          tenantId: auth.tenantId,
          code: input.code,
          name: input.name,
          contactName: input.contactName ?? null,
          email: input.email ?? null,
          phone: input.phone ?? null,
          address: input.address ?? null,
          tin: input.tin ?? null,
          paymentTermsDays: input.paymentTermsDays,
          notes: input.notes ?? null,
          isActive: input.isActive,
        },
      });
      await auditByUser(tx, auth, meta, 'supplier.created', 'supplier', created.id, {
        code: created.code,
        name: created.name,
      });
      return created;
    });
    return getSupplier(auth, s.id);
  } catch (err) {
    codeTaken(err);
  }
}

export async function updateSupplier(
  auth: AuthContext,
  id: string,
  input: z.output<typeof supplierUpdateSchema>,
  meta: RequestMeta,
) {
  const before = await auth.db.supplier.findFirst({ where: { id } });
  if (!before) throw notFound('Supplier');
  try {
    await auth.db.$transaction(async (tx) => {
      await tx.supplier.update({ where: { id }, data: input });
      await auditByUser(
        tx,
        auth,
        meta,
        'supplier.updated',
        'supplier',
        id,
        diff(before, input as Partial<typeof before>, [
          'code',
          'name',
          'contactName',
          'email',
          'phone',
          'address',
          'tin',
          'paymentTermsDays',
          'notes',
          'isActive',
        ]),
      );
    });
  } catch (err) {
    codeTaken(err);
  }
  return getSupplier(auth, id);
}

export async function deleteSupplier(auth: AuthContext, id: string, meta: RequestMeta) {
  const s = await auth.db.supplier.findFirst({ where: { id } });
  if (!s) throw notFound('Supplier');
  const [pos, expenses] = await Promise.all([
    auth.db.purchaseOrder.count({ where: { supplierId: id } }),
    auth.db.expense.count({ where: { supplierId: id } }),
  ]);
  if (pos || expenses) {
    throw conflict(
      'This supplier has purchase orders or expenses. Deactivate it instead.',
      'SUPPLIER_IN_USE',
    );
  }
  await auth.db.$transaction(async (tx) => {
    await tx.supplier.delete({ where: { id } });
    await auditByUser(tx, auth, meta, 'supplier.deleted', 'supplier', id, {
      code: s.code,
      name: s.name,
    });
  });
}

// ── Purchase orders ────────────────────────────────────────────────────────

const poSummaryInclude = {
  supplier: { select: { id: true, code: true, name: true } },
  branch: branchRef,
  lines: { select: { quantityReceived: true, unitCost: true } },
} satisfies Prisma.PurchaseOrderInclude;
type PoSummaryRow = Prisma.PurchaseOrderGetPayload<{ include: typeof poSummaryInclude }>;

const poDetailInclude = {
  supplier: { select: { id: true, code: true, name: true } },
  branch: branchRef,
  lines: { include: { item: itemSelect }, orderBy: { sortOrder: 'asc' } },
  receipts: {
    include: {
      lines: { include: { poLine: { include: { item: itemSelect } } } },
    },
    orderBy: { receivedAt: 'asc' },
  },
} satisfies Prisma.PurchaseOrderInclude;
type PoDetailRow = Prisma.PurchaseOrderGetPayload<{ include: typeof poDetailInclude }>;

function receivedValue(lines: { quantityReceived: Prisma.Decimal; unitCost: Prisma.Decimal }[]) {
  return sum(lines.map((l) => dec(l.quantityReceived).times(l.unitCost)));
}

function toPoSummary(p: PoSummaryRow | PoDetailRow) {
  return {
    id: p.id,
    poNumber: p.poNumber,
    status: p.status,
    supplier: p.supplier,
    branch: p.branch,
    orderDate: formatDateOnly(p.orderDate),
    expectedDate: dateOnlyOrNull(p.expectedDate),
    currency: 'TZS' as const,
    total: amount(p.total),
    receivedValue: amount(receivedValue(p.lines)),
    lineCount: p.lines.length,
    version: p.version,
    createdAt: p.createdAt.toISOString(),
  };
}

export async function listPurchaseOrders(
  auth: AuthContext,
  q: {
    page: number;
    pageSize: number;
    search?: string;
    status?: PurchaseOrderStatus;
    supplierId?: string;
    branchId?: string;
    from?: string;
    to?: string;
  },
) {
  const where: Prisma.PurchaseOrderWhereInput = {
    AND: [
      branchFilter(auth),
      q.branchId ? { branchId: q.branchId } : {},
      q.status ? { status: q.status } : {},
      q.supplierId ? { supplierId: q.supplierId } : {},
      q.search
        ? {
            OR: [
              { poNumber: { contains: q.search, mode: 'insensitive' } },
              { supplier: { name: { contains: q.search, mode: 'insensitive' } } },
            ],
          }
        : {},
      q.from || q.to
        ? {
            orderDate: {
              ...(q.from ? { gte: parseDateOnly(q.from) } : {}),
              ...(q.to ? { lte: parseDateOnly(q.to) } : {}),
            },
          }
        : {},
    ],
  };
  const [rows, total] = await Promise.all([
    auth.db.purchaseOrder.findMany({
      where,
      include: poSummaryInclude,
      orderBy: [{ orderDate: 'desc' }, { poNumber: 'desc' }],
      ...pageArgs(q.page, q.pageSize),
    }),
    auth.db.purchaseOrder.count({ where }),
  ]);
  return paginated(rows.map(toPoSummary), total, q.page, q.pageSize);
}

export async function getPurchaseOrder(auth: AuthContext, id: string) {
  const p = await auth.db.purchaseOrder.findFirst({
    where: { id, ...branchFilter(auth) },
    include: poDetailInclude,
  });
  if (!p) throw notFound('Purchase order');
  const names = await userNames(auth.db, [
    p.createdById,
    p.approvedById,
    ...p.receipts.map((r) => r.receivedById),
  ]);
  return toPoDetail(p, names);
}

function toPoDetail(p: PoDetailRow, names: Map<string, { id: string; name: string }>) {
  return {
    ...toPoSummary(p),
    notes: p.notes,
    lines: p.lines.map((l) => ({
      id: l.id,
      item: l.item,
      quantityOrdered: qty(l.quantityOrdered),
      quantityReceived: qty(l.quantityReceived),
      quantityRemaining: qty(
        Prisma.Decimal.max(ZERO, dec(l.quantityOrdered).minus(l.quantityReceived)),
      ),
      unitCost: cost(l.unitCost),
      lineTotal: amount(l.lineTotal),
    })),
    receipts: p.receipts.map((r) => {
      const lines = r.lines.map((l) => ({
        lineId: l.poLineId,
        item: l.poLine.item,
        quantity: qty(l.quantity),
        unitCost: cost(l.poLine.unitCost),
        value: amount(dec(l.quantity).times(l.poLine.unitCost)),
      }));
      return {
        id: r.id,
        receiptNumber: r.receiptNumber,
        receivedAt: r.receivedAt.toISOString(),
        supplierRef: r.supplierRef,
        notes: r.notes,
        receivedBy: personOf(names, r.receivedById),
        lines,
        value: amount(sum(r.lines.map((l) => dec(l.quantity).times(l.poLine.unitCost)))),
      };
    }),
    createdBy: personOf(names, p.createdById),
    approvedBy: personOf(names, p.approvedById),
    approvedAt: p.approvedAt?.toISOString() ?? null,
    cancelledAt: p.cancelledAt?.toISOString() ?? null,
  };
}

async function activeSupplier(db: AuthContext['db'] | TenantTx, id: string) {
  const s = await db.supplier.findFirst({ where: { id } });
  if (!s) throw notFound('Supplier');
  if (!s.isActive) throw conflict('This supplier is inactive', 'SUPPLIER_INACTIVE');
  return s;
}

async function buildLines(tx: TenantTx, lines: z.output<typeof purchaseOrderInputSchema>['lines']) {
  const items = await tx.inventoryItem.findMany({
    where: { id: { in: lines.map((l) => l.itemId) } },
  });
  const byId = new Map(items.map((i) => [i.id, i]));
  return lines.map((l, i) => {
    const item = byId.get(l.itemId);
    if (!item)
      throw badRequest('Unknown item', [{ path: `lines.${i}.itemId`, message: 'Item not found' }]);
    if (!item.isActive)
      throw badRequest(`${item.name} is inactive`, [
        { path: `lines.${i}.itemId`, message: 'Item is inactive' },
      ]);
    return {
      itemId: l.itemId,
      quantityOrdered: dec(l.quantity),
      unitCost: dec(l.unitCost),
      lineTotal: round2(dec(l.quantity).times(l.unitCost)),
      sortOrder: i,
    };
  });
}

export async function createPurchaseOrder(
  auth: AuthContext,
  input: z.output<typeof purchaseOrderInputSchema>,
  meta: RequestMeta,
) {
  await requireBranch(auth, input.branchId);
  await activeSupplier(auth.db, input.supplierId);
  const today = await tenantToday(auth);
  if (input.expectedDate && input.expectedDate < (input.orderDate ?? today)) {
    throw badRequest('The expected date cannot be before the order date', [
      { path: 'expectedDate', message: 'Must be on or after the order date' },
    ]);
  }
  const po = await auth.db.$transaction(async (tx) => {
    const lines = await buildLines(tx, input.lines);
    const poNumber = await nextDocumentNumber(tx, auth.tenantId, 'purchase_order', 'PO');
    const created = await tx.purchaseOrder.create({
      data: {
        tenantId: auth.tenantId,
        poNumber,
        supplierId: input.supplierId,
        branchId: input.branchId,
        orderDate: parseDateOnly(input.orderDate ?? today),
        expectedDate: input.expectedDate ? parseDateOnly(input.expectedDate) : null,
        notes: input.notes ?? null,
        total: sum(lines.map((l) => l.lineTotal)),
        createdById: auth.userId,
      },
    });
    await tx.purchaseOrderLine.createMany({
      data: lines.map((l) => ({ ...l, tenantId: auth.tenantId, purchaseOrderId: created.id })),
    });
    await auditByUser(tx, auth, meta, 'purchase_order.created', 'purchase_order', created.id, {
      poNumber,
      supplierId: input.supplierId,
      total: created.total.toString(),
    });
    return created;
  });
  return getPurchaseOrder(auth, po.id);
}

async function loadPo(auth: AuthContext, id: string, db: AuthContext['db'] | TenantTx = auth.db) {
  const p = await db.purchaseOrder.findFirst({ where: { id, ...branchFilter(auth) } });
  if (!p) throw notFound('Purchase order');
  return p;
}

/** Locks the purchase order row for the rest of the transaction and checks the version. */
async function lockPo(tx: TenantTx, auth: AuthContext, id: string, version?: number) {
  await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE "tenantId" = ${auth.tenantId} AND id = ${id} FOR UPDATE`;
  const p = await loadPo(auth, id, tx);
  if (version !== undefined && p.version !== version) staleVersion('purchase order');
  return p;
}

export async function updatePurchaseOrder(
  auth: AuthContext,
  id: string,
  input: z.output<typeof purchaseOrderUpdateSchema>,
  meta: RequestMeta,
) {
  await loadPo(auth, id);
  if (input.branchId) await requireBranch(auth, input.branchId);
  if (input.supplierId) await activeSupplier(auth.db, input.supplierId);
  await auth.db.$transaction(async (tx) => {
    const po = await lockPo(tx, auth, id, input.version);
    if (po.status !== 'DRAFT')
      throw conflict('Only draft purchase orders can be edited', 'PO_NOT_DRAFT');
    const orderDate = input.orderDate ?? formatDateOnly(po.orderDate);
    const expected =
      input.expectedDate === undefined ? dateOnlyOrNull(po.expectedDate) : input.expectedDate;
    if (expected && expected < orderDate) {
      throw badRequest('The expected date cannot be before the order date', [
        { path: 'expectedDate', message: 'Must be on or after the order date' },
      ]);
    }
    let total = po.total;
    if (input.lines) {
      const lines = await buildLines(tx, input.lines);
      await tx.purchaseOrderLine.deleteMany({ where: { purchaseOrderId: id } });
      await tx.purchaseOrderLine.createMany({
        data: lines.map((l) => ({ ...l, tenantId: auth.tenantId, purchaseOrderId: id })),
      });
      total = sum(lines.map((l) => l.lineTotal));
    }
    await tx.purchaseOrder.update({
      where: { id },
      data: {
        ...(input.supplierId ? { supplierId: input.supplierId } : {}),
        ...(input.branchId ? { branchId: input.branchId } : {}),
        orderDate: parseDateOnly(orderDate),
        expectedDate: expected ? parseDateOnly(expected) : null,
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
        total,
        version: { increment: 1 },
      },
    });
    await auditByUser(tx, auth, meta, 'purchase_order.updated', 'purchase_order', id, {
      fields: Object.keys(input).filter((k) => k !== 'version'),
      total: total.toString(),
    });
  });
  return getPurchaseOrder(auth, id);
}

async function changeStatus(
  auth: AuthContext,
  id: string,
  version: number,
  meta: RequestMeta,
  allowed: PurchaseOrderStatus[],
  to: PurchaseOrderStatus,
  action: 'approved' | 'cancelled' | 'closed',
  extra: (po: { id: string }) => Prisma.PurchaseOrderUpdateInput = () => ({}),
  guard?: (tx: TenantTx) => Promise<void>,
) {
  await auth.db.$transaction(async (tx) => {
    const po = await lockPo(tx, auth, id, version);
    if (!allowed.includes(po.status)) {
      throw conflict(
        `A ${po.status.toLowerCase().replace('_', ' ')} purchase order cannot be ${action}`,
        'PO_INVALID_STATE',
      );
    }
    await guard?.(tx);
    await tx.purchaseOrder.update({
      where: { id },
      data: { status: to, version: { increment: 1 }, ...extra(po) },
    });
    await auditByUser(tx, auth, meta, `purchase_order.${action}` as const, 'purchase_order', id, {
      poNumber: po.poNumber,
      from: po.status,
      to,
    });
  });
  return getPurchaseOrder(auth, id);
}

export function approvePurchaseOrder(
  auth: AuthContext,
  id: string,
  version: number,
  meta: RequestMeta,
) {
  return changeStatus(auth, id, version, meta, ['DRAFT'], 'APPROVED', 'approved', () => ({
    approvedById: auth.userId,
    approvedAt: new Date(),
  }));
}

export function cancelPurchaseOrder(
  auth: AuthContext,
  id: string,
  version: number,
  meta: RequestMeta,
) {
  return changeStatus(
    auth,
    id,
    version,
    meta,
    ['DRAFT', 'APPROVED'],
    'CANCELLED',
    'cancelled',
    () => ({ cancelledAt: new Date() }),
    async (tx) => {
      const received = await tx.goodsReceipt.count({ where: { purchaseOrderId: id } });
      if (received) throw conflict('Goods have been received on this order', 'PO_HAS_RECEIPTS');
    },
  );
}

export function closePurchaseOrder(
  auth: AuthContext,
  id: string,
  version: number,
  meta: RequestMeta,
) {
  return changeStatus(auth, id, version, meta, ['PARTIALLY_RECEIVED'], 'CLOSED', 'closed');
}

export async function receiveGoods(
  auth: AuthContext,
  id: string,
  input: z.output<typeof goodsReceiptInputSchema>,
  meta: RequestMeta,
) {
  const receivedAt = input.receivedAt ? new Date(input.receivedAt) : new Date();
  if (receivedAt.getTime() > Date.now() + 60_000) {
    throw badRequest('The receipt time cannot be in the future', [
      { path: 'receivedAt', message: 'Cannot be in the future' },
    ]);
  }
  const alerts: (LowStockAlert | null)[] = [];
  const result = await auth.db.$transaction(async (tx) => {
    const po = await lockPo(tx, auth, id);
    if (po.status !== 'APPROVED' && po.status !== 'PARTIALLY_RECEIVED') {
      throw conflict(
        po.status === 'DRAFT'
          ? 'Approve the purchase order before receiving goods'
          : 'This purchase order is no longer open for receipts',
        'PO_INVALID_STATE',
      );
    }
    const lines = await tx.purchaseOrderLine.findMany({ where: { purchaseOrderId: id } });
    const byId = new Map(lines.map((l) => [l.id, l]));
    input.lines.forEach((r, i) => {
      const line = byId.get(r.lineId);
      if (!line)
        throw badRequest('Unknown line', [
          { path: `lines.${i}.lineId`, message: 'Not on this order' },
        ]);
      const remaining = dec(line.quantityOrdered).minus(line.quantityReceived);
      if (dec(r.quantity).gt(remaining)) {
        throw conflict(
          `Only ${remaining.toFixed(3)} remain to be received on line ${i + 1}`,
          'OVER_RECEIPT',
        );
      }
    });
    const receiptNumber = await nextDocumentNumber(tx, auth.tenantId, 'goods_receipt', 'GRN');
    const receipt = await tx.goodsReceipt.create({
      data: {
        tenantId: auth.tenantId,
        receiptNumber,
        purchaseOrderId: id,
        receivedAt,
        supplierRef: input.supplierRef ?? null,
        notes: input.notes ?? null,
        receivedById: auth.userId,
      },
    });
    await tx.goodsReceiptLine.createMany({
      data: input.lines.map((r) => ({
        tenantId: auth.tenantId,
        receiptId: receipt.id,
        poLineId: r.lineId,
        quantity: dec(r.quantity),
      })),
    });
    for (const r of input.lines) {
      const line = byId.get(r.lineId)!;
      await tx.purchaseOrderLine.update({
        where: { id: line.id },
        data: { quantityReceived: { increment: dec(r.quantity) } },
      });
      line.quantityReceived = dec(line.quantityReceived).plus(r.quantity);
      const posted = await postStockMovement(tx, auth, {
        itemId: line.itemId,
        branchId: po.branchId,
        type: 'RECEIPT',
        quantity: r.quantity,
        unitCost: line.unitCost,
        reason: `${po.poNumber} · ${receiptNumber}`,
        goodsReceiptId: receipt.id,
      });
      alerts.push(posted.lowStock);
    }
    const complete = lines.every((l) => dec(l.quantityReceived).gte(l.quantityOrdered));
    await tx.purchaseOrder.update({
      where: { id },
      data: { status: complete ? 'RECEIVED' : 'PARTIALLY_RECEIVED', version: { increment: 1 } },
    });
    await auditByUser(tx, auth, meta, 'purchase_order.goods_received', 'purchase_order', id, {
      poNumber: po.poNumber,
      receiptNumber,
      lines: input.lines,
    });
    return { po, receiptNumber };
  });
  await notifyLowStock(auth, alerts);
  const userIds = (
    await usersWithPermission(auth.tenantId, 'inventory.edit', result.po.branchId)
  ).filter((u) => u !== auth.userId);
  await notifyUsers({
    tenantId: auth.tenantId,
    userIds,
    type: 'inventory.goods_received',
    title: `Goods received on ${result.po.poNumber}`,
    body: `${result.receiptNumber} was booked into stock.`,
    link: `/purchase-orders/${id}`,
    data: { purchaseOrderId: id },
    params: { po: result.po.poNumber, receipt: result.receiptNumber },
  });
  return getPurchaseOrder(auth, id);
}

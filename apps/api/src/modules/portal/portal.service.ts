/**
 * The B2B customer portal. Every query here is filtered by `auth.customerId`, which comes from
 * the portal user's own record (never from the request), so a customer only ever reads and
 * changes records of its own organisation. Records of other customers read as "not found".
 *
 * The portal never shows the laundry's staff names, internal notes or draft invoices.
 */
import {
  CONFIRMABLE_STATUSES,
  OPEN_STATUSES,
  type PortalBalanceDto,
  type PortalDeliveryDto,
  type PortalIssueDto,
  type PortalMonthlyReportDto,
  type PortalOrderDetailDto,
  type PortalOrderSummaryDto,
  type deliveryConfirmSchema,
} from '@linenflow/shared';
import type { Prisma } from '@prisma/client';
import type { z } from 'zod';
import { auditByUser } from '../../lib/audit.js';
import { formatDateOnly, localDate, parseDateOnly, zonedMidnight } from '../../lib/dates.js';
import { conflict, notFound } from '../../lib/errors.js';
import { dec, money, sum } from '../../lib/money.js';
import { pageArgs, paginated } from '../../lib/pagination.js';
import { usersWithPermission } from '../../lib/recipients.js';
import type { RequestMeta } from '../../lib/request-meta.js';
import { signedFileUrl } from '../../lib/signed-url.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import { realtime } from '../../realtime/realtime.js';
import { insertComplaint, notifyNewPortalComplaint } from '../complaints/complaints.service.js';
import { notifyUsers } from '../notifications/notification.service.js';
import { resolvePriceList } from '../pricing/pricing.service.js';
import { portalChanged } from './portal-events.js';

const OPEN_INVOICE = ['ISSUED', 'PARTIALLY_PAID'] as const;
/** Invoices a customer may see: drafts are internal. */
const VISIBLE_INVOICE = ['ISSUED', 'PARTIALLY_PAID', 'PAID', 'CREDITED', 'VOID'] as const;
const LOSS_TYPES = ['SHORTAGE', 'LOST', 'DAMAGED'] as const;

function cid(auth: AuthContext): string {
  // The route layer only lets CUSTOMER-audience principals in, and those always carry one.
  if (!auth.customerId) throw notFound('Customer');
  return auth.customerId;
}

async function timeZoneOf(auth: AuthContext): Promise<string> {
  const settings = await auth.db.tenantSettings.findFirst({
    where: {},
    select: { timezone: true },
  });
  return settings?.timezone ?? 'Africa/Dar_es_Salaam';
}

// ── Account ────────────────────────────────────────────────────────────────

export async function getAccount(auth: AuthContext) {
  const customerId = cid(auth);
  const [customer, locations, categories] = await Promise.all([
    auth.db.customer.findFirst({ where: { id: customerId } }),
    auth.db.customerLocation.findMany({
      where: { customerId, isActive: true },
      orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
    }),
    auth.db.linenCategory.findMany({
      where: { isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: { id: true, code: true, name: true },
    }),
  ]);
  if (!customer) throw notFound('Customer');
  return {
    customer: {
      id: customer.id,
      code: customer.code,
      name: customer.name,
      currency: customer.currency,
      paymentTermsDays: customer.paymentTermsDays,
    },
    locations: locations.map((l) => ({
      id: l.id,
      name: l.name,
      address: l.address,
      city: l.city,
      isDefault: l.isDefault,
    })),
    linenCategories: categories,
  };
}

// ── Orders ─────────────────────────────────────────────────────────────────

const summaryInclude = {
  location: { select: { id: true, name: true } },
  items: { select: { qtyExpected: true, qtyCollected: true, qtyReceived: true } },
  _count: { select: { discrepancies: { where: { status: 'OPEN' } } } },
} satisfies Prisma.LaundryOrderInclude;
type SummaryRow = Prisma.LaundryOrderGetPayload<{ include: typeof summaryInclude }>;

function toOrderSummary(o: SummaryRow): PortalOrderSummaryDto {
  return {
    id: o.id,
    orderNumber: o.orderNumber,
    status: o.status,
    location: o.location,
    isExpress: o.isExpress,
    collectionDate: o.collectionDate?.toISOString() ?? null,
    dueAt: o.dueAt?.toISOString() ?? null,
    deliveredAt: o.deliveredAt?.toISOString() ?? null,
    pieces: o.items.reduce((n, i) => n + (i.qtyReceived ?? i.qtyCollected ?? i.qtyExpected), 0),
    customerReference: o.customerReference,
    customerConfirmation: o.customerConfirmation,
    openIssues: o._count.discrepancies,
    createdAt: o.createdAt.toISOString(),
  };
}

export interface PortalOrderQuery {
  page: number;
  pageSize: number;
  view: 'active' | 'history' | 'all';
  search?: string;
}

export async function listOrders(auth: AuthContext, q: PortalOrderQuery) {
  const where: Prisma.LaundryOrderWhereInput = {
    customerId: cid(auth),
    ...(q.view === 'active'
      ? { status: { in: [...OPEN_STATUSES] } }
      : q.view === 'history'
        ? { status: { notIn: [...OPEN_STATUSES] } }
        : {}),
    ...(q.search
      ? {
          OR: [
            { orderNumber: { contains: q.search, mode: 'insensitive' } },
            { customerReference: { contains: q.search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };
  const [rows, total] = await Promise.all([
    auth.db.laundryOrder.findMany({
      where,
      include: summaryInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      ...pageArgs(q.page, q.pageSize),
    }),
    auth.db.laundryOrder.count({ where }),
  ]);
  return paginated(rows.map(toOrderSummary), total, q.page, q.pageSize);
}

const deliveryInclude = {
  run: { select: { runNumber: true } },
  order: {
    select: {
      id: true,
      orderNumber: true,
      status: true,
      items: { select: { qtyDelivered: true } },
    },
  },
} satisfies Prisma.DeliveryStopInclude;
type DeliveryRow = Prisma.DeliveryStopGetPayload<{ include: typeof deliveryInclude }>;

function toDelivery(s: DeliveryRow, lastStopId: string | undefined): PortalDeliveryDto {
  return {
    stopId: s.id,
    order: { id: s.order.id, orderNumber: s.order.orderNumber },
    runNumber: s.run.runNumber,
    completedAt: s.completedAt?.toISOString() ?? null,
    recipientName: s.recipientName,
    signedAt: s.signedAt?.toISOString() ?? null,
    signatureUrl: s.signatureAttachmentId ? signedFileUrl(s.signatureAttachmentId) : null,
    // An earlier delivery of an order, or the latest while the rest is still to follow.
    partial: s.id !== lastStopId || s.order.status === 'PARTIALLY_DELIVERED',
    pieces: s.order.items.reduce((n, i) => n + (i.qtyDelivered ?? 0), 0),
  };
}

const DELIVERED_STOP = { type: 'DELIVERY', status: 'COMPLETED' } as const;

export async function getOrder(auth: AuthContext, id: string): Promise<PortalOrderDetailDto> {
  const customerId = cid(auth);
  const o = await auth.db.laundryOrder.findFirst({
    where: { id, customerId },
    include: {
      ...summaryInclude,
      items: {
        orderBy: { sortOrder: 'asc' },
        include: {
          linenCategory: { select: { name: true } },
          service: { select: { name: true } },
        },
      },
      history: { orderBy: { createdAt: 'asc' }, select: { toStatus: true, createdAt: true } },
      discrepancies: {
        orderBy: { createdAt: 'asc' },
        include: { item: { include: { linenCategory: { select: { name: true } } } } },
      },
      invoice: { select: { id: true, invoiceNumber: true, status: true } },
    },
  });
  if (!o) throw notFound('Order');
  const stops = await auth.db.deliveryStop.findMany({
    where: { orderId: id, ...DELIVERED_STOP },
    include: deliveryInclude,
    orderBy: { completedAt: 'asc' },
  });
  const lastStopId = stops.at(-1)?.id;
  return {
    ...toOrderSummary(o),
    receivedAt: o.receivedAt?.toISOString() ?? null,
    completedAt: o.completedAt?.toISOString() ?? null,
    notes: o.notes,
    customerConfirmedAt: o.customerConfirmedAt?.toISOString() ?? null,
    customerConfirmationNote: o.customerConfirmationNote,
    canConfirm:
      auth.permissions.has('portal.approve') &&
      !o.customerConfirmation &&
      (CONFIRMABLE_STATUSES as readonly string[]).includes(o.status),
    items: o.items.map((i) => ({
      id: i.id,
      linenCategory: i.linenCategory.name,
      service: i.service.name,
      unit: i.unit,
      qtyExpected: i.qtyExpected,
      qtyCollected: i.qtyCollected,
      qtyReceived: i.qtyReceived,
      qtyDelivered: i.qtyDelivered,
      weightKg: i.weightKg?.toString() ?? null,
    })),
    timeline: o.history.map((h) => ({ status: h.toStatus, at: h.createdAt.toISOString() })),
    issues: o.discrepancies.map((d) => ({
      id: d.id,
      order: { id: o.id, orderNumber: o.orderNumber },
      item: d.item?.linenCategory.name ?? null,
      type: d.type,
      quantity: d.quantity,
      status: d.status,
      note: d.note,
      resolution: d.resolution,
      createdAt: d.createdAt.toISOString(),
      resolvedAt: d.resolvedAt?.toISOString() ?? null,
    })),
    deliveries: stops.map((s) => toDelivery(s, lastStopId)),
    invoice:
      o.invoice && o.invoice.status !== 'DRAFT'
        ? { id: o.invoice.id, invoiceNumber: o.invoice.invoiceNumber }
        : null,
  };
}

/** Loads an order of the caller's organisation or fails with 404. */
export async function assertOwnOrder(auth: AuthContext, id: string) {
  const o = await auth.db.laundryOrder.findFirst({
    where: { id, customerId: cid(auth) },
    select: { id: true, status: true },
  });
  if (!o) throw notFound('Order');
  return o;
}

export async function listDeliveries(auth: AuthContext, q: { page: number; pageSize: number }) {
  const where: Prisma.DeliveryStopWhereInput = {
    ...DELIVERED_STOP,
    order: { customerId: cid(auth) },
  };
  const [rows, total] = await Promise.all([
    auth.db.deliveryStop.findMany({
      where,
      include: deliveryInclude,
      orderBy: [{ completedAt: 'desc' }, { id: 'asc' }],
      ...pageArgs(q.page, q.pageSize),
    }),
    auth.db.deliveryStop.count({ where }),
  ]);
  // The latest completed delivery per order on this page decides "partial".
  const orderIds = [...new Set(rows.map((r) => r.orderId))];
  const latest = orderIds.length
    ? await auth.db.deliveryStop.findMany({
        where: { orderId: { in: orderIds }, ...DELIVERED_STOP },
        orderBy: { completedAt: 'desc' },
        select: { id: true, orderId: true },
      })
    : [];
  const lastByOrder = new Map<string, string>();
  for (const s of latest) if (!lastByOrder.has(s.orderId)) lastByOrder.set(s.orderId, s.id);
  return paginated(
    rows.map((r) => toDelivery(r, lastByOrder.get(r.orderId))),
    total,
    q.page,
    q.pageSize,
  );
}

/** The signature captured at a delivery or collection of the caller's organisation. */
export async function signatureOf(auth: AuthContext, stopId: string) {
  const stop = await auth.db.deliveryStop.findFirst({
    where: { id: stopId, status: 'COMPLETED', order: { customerId: cid(auth) } },
    select: { signatureAttachmentId: true },
  });
  if (!stop?.signatureAttachmentId) throw notFound('Signature');
  const file = await auth.db.attachment.findFirst({ where: { id: stop.signatureAttachmentId } });
  if (!file) throw notFound('Signature');
  return file;
}

export async function listIssues(
  auth: AuthContext,
  q: { page: number; pageSize: number; status?: 'OPEN' | 'RESOLVED' | 'WRITTEN_OFF' },
) {
  const where: Prisma.DiscrepancyWhereInput = {
    order: { customerId: cid(auth) },
    ...(q.status ? { status: q.status } : {}),
  };
  const [rows, total] = await Promise.all([
    auth.db.discrepancy.findMany({
      where,
      include: {
        order: { select: { id: true, orderNumber: true } },
        item: { include: { linenCategory: { select: { name: true } } } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      ...pageArgs(q.page, q.pageSize),
    }),
    auth.db.discrepancy.count({ where }),
  ]);
  const data: PortalIssueDto[] = rows.map((d) => ({
    id: d.id,
    order: d.order,
    item: d.item?.linenCategory.name ?? null,
    type: d.type,
    quantity: d.quantity,
    status: d.status,
    note: d.note,
    resolution: d.resolution,
    createdAt: d.createdAt.toISOString(),
    resolvedAt: d.resolvedAt?.toISOString() ?? null,
  }));
  return paginated(data, total, q.page, q.pageSize);
}

// ── Delivery confirmation ──────────────────────────────────────────────────

export async function confirmDelivery(
  auth: AuthContext,
  id: string,
  input: z.output<typeof deliveryConfirmSchema>,
  meta: RequestMeta,
) {
  const customerId = cid(auth);
  const order = await auth.db.laundryOrder.findFirst({
    where: { id, customerId },
    select: { id: true, orderNumber: true, status: true, customerConfirmation: true },
  });
  if (!order) throw notFound('Order');
  if (order.customerConfirmation)
    throw conflict('This delivery has already been confirmed', 'DELIVERY_ALREADY_CONFIRMED');
  if (!(CONFIRMABLE_STATUSES as readonly string[]).includes(order.status))
    throw conflict('This order has not been delivered yet', 'ORDER_NOT_DELIVERED');

  const complaint = await auth.db.$transaction(async (tx) => {
    // The customer's sign-off is an annotation on the order: it does not bump the order's
    // version, so it never collides with staff working on the same order.
    const res = await tx.laundryOrder.updateMany({
      where: {
        id,
        customerId,
        customerConfirmation: null,
        status: { in: [...CONFIRMABLE_STATUSES] },
      },
      data: {
        customerConfirmation: input.confirmation,
        customerConfirmedAt: new Date(),
        customerConfirmedById: auth.userId,
        customerConfirmationNote: input.note ?? null,
      },
    });
    if (res.count === 0)
      throw conflict('This delivery has already been confirmed', 'DELIVERY_ALREADY_CONFIRMED');
    const opened =
      input.confirmation === 'DISPUTED'
        ? await insertComplaint(tx, auth, {
            customerId,
            orderId: id,
            category: 'MISSING_ITEMS',
            subject: `Delivery of ${order.orderNumber} disputed`,
            description: input.note!,
            priority: 'HIGH',
            source: 'PORTAL',
          })
        : null;
    await auditByUser(tx, auth, meta, 'order.delivery_confirmed', 'order', id, {
      confirmation: input.confirmation,
      ...(opened ? { complaintNumber: opened.complaintNumber } : {}),
    });
    return opened;
  });

  realtime.toTenant(auth.tenantId, 'order:changed', { id, status: order.status });
  portalChanged(auth.tenantId, customerId, 'order', id);
  if (complaint) {
    realtime.toTenant(auth.tenantId, 'complaint:changed', { id: complaint.id });
    const customer = await auth.db.customer.findFirst({
      where: { id: customerId },
      select: { name: true },
    });
    const params = {
      orderNumber: order.orderNumber,
      customer: customer?.name ?? '',
      complaintNumber: complaint.complaintNumber,
      note: input.note ?? '',
    };
    await notifyUsers({
      tenantId: auth.tenantId,
      userIds: await usersWithPermission(auth.tenantId, 'orders.approve'),
      type: 'delivery.disputed',
      severity: 'warning',
      title: `${params.customer} disputed the delivery of ${params.orderNumber}`,
      body: `Complaint ${params.complaintNumber}: ${params.note}`,
      link: `/complaints/${complaint.id}`,
      data: { params },
    });
    await notifyNewPortalComplaint(auth.tenantId, complaint, params.customer);
  }
  return getOrder(auth, id);
}

// ── Agreements ─────────────────────────────────────────────────────────────

export async function listAgreements(auth: AuthContext) {
  const customerId = cid(auth);
  const contracts = await auth.db.contract.findMany({
    // Drafts are still being negotiated inside the laundry.
    where: { customerId, status: { not: 'DRAFT' } },
    orderBy: [{ status: 'asc' }, { startDate: 'desc' }],
  });
  const current = await resolvePriceList(auth.db, customerId);
  const listIds = [
    ...new Set(
      contracts
        .map((c) => c.priceListId ?? (c.status === 'ACTIVE' ? current?.list?.id : null))
        .filter((x): x is string => !!x),
    ),
  ];
  const lists = listIds.length
    ? await auth.db.priceList.findMany({
        where: { id: { in: listIds } },
        include: {
          items: {
            include: {
              service: { select: { name: true, sortOrder: true } },
              linenCategory: { select: { name: true, sortOrder: true } },
            },
          },
        },
      })
    : [];
  const byId = new Map(lists.map((l) => [l.id, l]));
  return contracts.map((c) => {
    const listId = c.priceListId ?? (c.status === 'ACTIVE' ? current?.list?.id : null);
    const list = listId ? byId.get(listId) : undefined;
    return {
      id: c.id,
      reference: c.reference,
      title: c.title,
      status: c.status,
      startDate: formatDateOnly(c.startDate),
      endDate: c.endDate ? formatDateOnly(c.endDate) : null,
      turnaroundHours: c.turnaroundHours,
      maxLossRatePct: c.maxLossRatePct.toFixed(2),
      minimumMonthlyValue: c.minimumMonthlyValue ? money(c.minimumMonthlyValue) : null,
      notes: c.notes,
      priceList: list
        ? {
            id: list.id,
            name: list.name,
            currency: list.currency,
            items: [...list.items]
              .sort(
                (a, b) =>
                  a.service.sortOrder - b.service.sortOrder ||
                  a.linenCategory.sortOrder - b.linenCategory.sortOrder,
              )
              .map((i) => ({
                service: i.service.name,
                linenCategory: i.linenCategory.name,
                unit: i.unit,
                unitPrice: money(i.unitPrice),
                expressSurchargePct: i.expressSurchargePct.toFixed(2),
              })),
          }
        : null,
    };
  });
}

// ── Billing ────────────────────────────────────────────────────────────────

function invoiceBalance(i: {
  total: Prisma.Decimal;
  amountPaid: Prisma.Decimal;
  amountCredited: Prisma.Decimal;
}) {
  return dec(i.total).minus(i.amountPaid).minus(i.amountCredited);
}

export async function listInvoices(
  auth: AuthContext,
  q: { page: number; pageSize: number; status?: 'open' | 'paid' | 'void' },
) {
  const today = parseDateOnly(localDate(new Date(), await timeZoneOf(auth)));
  const where: Prisma.InvoiceWhereInput = {
    customerId: cid(auth),
    status: {
      in:
        q.status === 'open'
          ? [...OPEN_INVOICE]
          : q.status === 'paid'
            ? ['PAID', 'CREDITED']
            : q.status === 'void'
              ? ['VOID']
              : [...VISIBLE_INVOICE],
    },
  };
  const [rows, total] = await Promise.all([
    auth.db.invoice.findMany({
      where,
      orderBy: [{ issueDate: 'desc' }, { id: 'asc' }],
      ...pageArgs(q.page, q.pageSize),
    }),
    auth.db.invoice.count({ where }),
  ]);
  return paginated(
    rows.map((i) => ({
      id: i.id,
      invoiceNumber: i.invoiceNumber,
      status: i.status,
      currency: i.currency,
      issueDate: i.issueDate ? formatDateOnly(i.issueDate) : null,
      dueDate: i.dueDate ? formatDateOnly(i.dueDate) : null,
      total: money(i.total),
      amountPaid: money(i.amountPaid),
      amountCredited: money(i.amountCredited),
      balance: money(i.status === 'VOID' ? 0 : invoiceBalance(i)),
      isOverdue:
        (OPEN_INVOICE as readonly string[]).includes(i.status) && !!i.dueDate && i.dueDate < today,
    })),
    total,
    q.page,
    q.pageSize,
  );
}

/** Credit notes against the caller's organisation's invoices, newest first. */
export async function listCreditNotes(auth: AuthContext, q: { page: number; pageSize: number }) {
  const where: Prisma.CreditNoteWhereInput = { customerId: cid(auth) };
  const [rows, total] = await Promise.all([
    auth.db.creditNote.findMany({
      where,
      include: { invoice: { select: { invoiceNumber: true } } },
      orderBy: [{ issueDate: 'desc' }, { creditNoteNumber: 'desc' }],
      ...pageArgs(q.page, q.pageSize),
    }),
    auth.db.creditNote.count({ where }),
  ]);
  return paginated(
    rows.map((c) => ({
      id: c.id,
      creditNoteNumber: c.creditNoteNumber,
      status: c.status,
      invoiceId: c.invoiceId,
      invoiceNumber: c.invoice.invoiceNumber,
      currency: c.currency,
      issueDate: formatDateOnly(c.issueDate),
      reason: c.reason,
      total: money(c.total),
    })),
    total,
    q.page,
    q.pageSize,
  );
}

/** A credit note of the caller's organisation (for the PDF). */
export async function assertOwnCreditNote(auth: AuthContext, id: string) {
  const note = await auth.db.creditNote.findFirst({
    where: { id, customerId: cid(auth) },
    select: { id: true },
  });
  if (!note) throw notFound('Credit note');
}

/** An issued invoice of the caller's organisation (for the PDF). */
export async function assertOwnInvoice(auth: AuthContext, id: string) {
  const inv = await auth.db.invoice.findFirst({
    where: { id, customerId: cid(auth), status: { in: [...VISIBLE_INVOICE] } },
    select: { id: true },
  });
  if (!inv) throw notFound('Invoice');
}

export async function getBalance(auth: AuthContext): Promise<PortalBalanceDto> {
  const customerId = cid(auth);
  const customer = await auth.db.customer.findFirst({
    where: { id: customerId },
    select: { currency: true },
  });
  // Figures in the customer's own currency; other currencies show on the statement.
  const currency = customer?.currency ?? 'TZS';
  const [open, payments, allocations, tz] = await Promise.all([
    auth.db.invoice.findMany({
      where: { customerId, currency, status: { in: [...OPEN_INVOICE] } },
      select: { total: true, amountPaid: true, amountCredited: true, dueDate: true },
    }),
    auth.db.payment.aggregate({
      where: { customerId, currency, status: 'RECORDED' },
      _sum: { amount: true },
    }),
    auth.db.paymentAllocation.aggregate({
      where: { payment: { customerId, currency, status: 'RECORDED' } },
      _sum: { amount: true },
    }),
    timeZoneOf(auth),
  ]);
  const today = parseDateOnly(localDate(new Date(), tz));
  const buckets = {
    current: [],
    days1to30: [],
    days31to60: [],
    days61to90: [],
    over90: [],
  } as Record<'current' | 'days1to30' | 'days31to60' | 'days61to90' | 'over90', Prisma.Decimal[]>;
  for (const i of open) {
    const balance = invoiceBalance(i);
    const late = i.dueDate ? Math.floor((today.getTime() - i.dueDate.getTime()) / 86_400_000) : 0;
    const key =
      late <= 0
        ? 'current'
        : late <= 30
          ? 'days1to30'
          : late <= 60
            ? 'days31to60'
            : late <= 90
              ? 'days61to90'
              : 'over90';
    buckets[key].push(balance);
  }
  const outstanding = sum(open.map(invoiceBalance));
  const overdue = sum([
    ...buckets.days1to30,
    ...buckets.days31to60,
    ...buckets.days61to90,
    ...buckets.over90,
  ]);
  return {
    currency,
    outstanding: money(outstanding),
    overdue: money(overdue),
    unapplied: money(dec(payments._sum.amount).minus(dec(allocations._sum.amount))),
    aging: {
      current: money(sum(buckets.current)),
      days1to30: money(sum(buckets.days1to30)),
      days31to60: money(sum(buckets.days31to60)),
      days61to90: money(sum(buckets.days61to90)),
      over90: money(sum(buckets.over90)),
    },
    openInvoices: open.length,
  };
}

export async function listPayments(auth: AuthContext, q: { page: number; pageSize: number }) {
  const where: Prisma.PaymentWhereInput = { customerId: cid(auth) };
  const [rows, total] = await Promise.all([
    auth.db.payment.findMany({
      where,
      orderBy: [{ receivedAt: 'desc' }, { id: 'asc' }],
      ...pageArgs(q.page, q.pageSize),
    }),
    auth.db.payment.count({ where }),
  ]);
  return paginated(
    rows.map((p) => ({
      id: p.id,
      receiptNumber: p.receiptNumber,
      receivedAt: p.receivedAt.toISOString(),
      method: p.method,
      reference: p.reference,
      amount: money(p.amount),
      currency: p.currency,
      status: p.status,
    })),
    total,
    q.page,
    q.pageSize,
  );
}

// ── Overview ───────────────────────────────────────────────────────────────

export async function getOverview(auth: AuthContext) {
  const customerId = cid(auth);
  const since = new Date(Date.now() - 30 * 86_400_000);
  const [
    activeOrders,
    readyForDelivery,
    awaitingConfirmation,
    openIssues,
    openComplaints,
    pendingRequests,
    scheduledOrders,
    requested,
    recent,
    activeList,
  ] = await Promise.all([
    auth.db.laundryOrder.count({ where: { customerId, status: { in: [...OPEN_STATUSES] } } }),
    auth.db.laundryOrder.count({
      where: { customerId, status: { in: ['READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY'] } },
    }),
    auth.db.laundryOrder.count({
      where: {
        customerId,
        status: { in: [...CONFIRMABLE_STATUSES] },
        customerConfirmation: null,
        deliveredAt: { gte: since },
      },
    }),
    auth.db.discrepancy.count({ where: { status: 'OPEN', order: { customerId } } }),
    auth.db.complaint.count({ where: { customerId, status: { in: ['OPEN', 'IN_PROGRESS'] } } }),
    auth.db.collectionRequest.count({ where: { customerId, status: 'REQUESTED' } }),
    auth.db.laundryOrder.findMany({
      where: { customerId, status: 'SCHEDULED_COLLECTION' },
      orderBy: [{ collectionDate: 'asc' }],
      take: 5,
      select: { id: true, orderNumber: true, collectionDate: true, status: true },
    }),
    auth.db.collectionRequest.findMany({
      where: { customerId, status: 'REQUESTED' },
      orderBy: [{ requestedDate: 'asc' }],
      take: 5,
      select: { id: true, requestNumber: true, requestedDate: true, status: true },
    }),
    listDeliveries(auth, { page: 1, pageSize: 5 }),
    auth.db.laundryOrder.findMany({
      where: { customerId, status: { in: [...OPEN_STATUSES] } },
      include: summaryInclude,
      orderBy: [{ dueAt: 'asc' }, { createdAt: 'asc' }],
      take: 8,
    }),
  ]);
  const upcoming = [
    ...requested.map((r) => ({
      kind: 'REQUEST' as const,
      id: r.id,
      number: r.requestNumber,
      date: formatDateOnly(r.requestedDate),
      status: r.status as string,
    })),
    ...scheduledOrders.map((o) => ({
      kind: 'ORDER' as const,
      id: o.id,
      number: o.orderNumber,
      date: o.collectionDate?.toISOString() ?? null,
      status: o.status as string,
    })),
  ]
    .sort((a, b) => (a.date ?? '9').localeCompare(b.date ?? '9'))
    .slice(0, 6);
  return {
    activeOrders,
    readyForDelivery,
    awaitingConfirmation,
    openIssues,
    openComplaints,
    pendingRequests,
    balance: auth.permissions.has('portal_billing.view') ? await getBalance(auth) : null,
    upcomingCollections: upcoming,
    recentDeliveries: recent.data,
    activeOrderList: activeList.map(toOrderSummary),
  };
}

// ── Monthly report ─────────────────────────────────────────────────────────

function pct(part: number, whole: number): string | null {
  return whole > 0 ? ((part / whole) * 100).toFixed(2) : null;
}

export async function monthlyReport(
  auth: AuthContext,
  month: string,
): Promise<PortalMonthlyReportDto> {
  const customerId = cid(auth);
  const tz = await timeZoneOf(auth);
  const [y, m] = month.split('-').map(Number) as [number, number];
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  const from = zonedMidnight(`${month}-01`, tz);
  const to = zonedMidnight(`${next}-01`, tz);
  const dateFrom = parseDateOnly(`${month}-01`);
  const dateTo = parseDateOnly(`${next}-01`);
  const billing = auth.permissions.has('portal_billing.view');

  const [customer, created, delivered, discrepancies, complaints, contract, invoices, payments] =
    await Promise.all([
      auth.db.customer.findFirst({
        where: { id: customerId },
        select: { code: true, name: true, currency: true },
      }),
      auth.db.laundryOrder.findMany({
        where: { customerId, createdAt: { gte: from, lt: to }, status: { not: 'CANCELLED' } },
        select: {
          items: { select: { qtyCollected: true, qtyReceived: true, weightKg: true } },
        },
      }),
      auth.db.laundryOrder.findMany({
        where: { customerId, deliveredAt: { gte: from, lt: to } },
        select: { dueAt: true, deliveredAt: true, items: { select: { qtyDelivered: true } } },
      }),
      auth.db.discrepancy.findMany({
        where: { order: { customerId }, createdAt: { gte: from, lt: to } },
        select: { type: true, quantity: true, status: true },
      }),
      auth.db.complaint.count({ where: { customerId, createdAt: { gte: from, lt: to } } }),
      auth.db.contract.findFirst({
        where: {
          customerId,
          status: { in: ['ACTIVE', 'EXPIRED', 'TERMINATED'] },
          startDate: { lt: dateTo },
          OR: [{ endDate: null }, { endDate: { gte: dateFrom } }],
        },
        orderBy: { startDate: 'desc' },
        select: { maxLossRatePct: true, turnaroundHours: true },
      }),
      billing
        ? auth.db.invoice.findMany({
            where: {
              customerId,
              status: { in: ['ISSUED', 'PARTIALLY_PAID', 'PAID', 'CREDITED'] },
              issueDate: { gte: dateFrom, lt: dateTo },
            },
            select: { total: true, amountCredited: true },
          })
        : Promise.resolve([]),
      billing
        ? auth.db.payment.aggregate({
            where: { customerId, status: 'RECORDED', receivedAt: { gte: from, lt: to } },
            _sum: { amount: true },
          })
        : Promise.resolve(null),
    ]);
  if (!customer) throw notFound('Customer');

  const items = created.flatMap((o) => o.items);
  const piecesCollected = items.reduce((n, i) => n + (i.qtyCollected ?? i.qtyReceived ?? 0), 0);
  const piecesDelivered = delivered
    .flatMap((o) => o.items)
    .reduce((n, i) => n + (i.qtyDelivered ?? 0), 0);
  const byType = new Map<string, number>();
  for (const d of discrepancies) byType.set(d.type, (byType.get(d.type) ?? 0) + d.quantity);
  // Missing, lost or damaged pieces that were not found again.
  const lost = discrepancies
    .filter((d) => (LOSS_TYPES as readonly string[]).includes(d.type) && d.status !== 'RESOLVED')
    .reduce((n, d) => n + d.quantity, 0);
  const timed = delivered.filter((o) => o.dueAt && o.deliveredAt);
  const onTime = timed.filter((o) => o.deliveredAt! <= o.dueAt!).length;

  return {
    month,
    customer: { code: customer.code, name: customer.name },
    orders: created.length,
    ordersDelivered: delivered.length,
    piecesCollected,
    piecesDelivered,
    weightKg: sum(items.map((i) => dec(i.weightKg))).toFixed(1),
    discrepancies: [...byType.entries()].map(([type, quantity]) => ({ type, quantity })),
    lostOrDamagedPieces: lost,
    lossRatePct: pct(lost, piecesCollected),
    contractMaxLossRatePct: contract ? contract.maxLossRatePct.toFixed(2) : null,
    onTimeRatePct: pct(onTime, timed.length),
    contractTurnaroundHours: contract?.turnaroundHours ?? null,
    complaints,
    billing: billing
      ? {
          currency: customer.currency,
          // Net of credit notes against these invoices.
          invoiced: money(sum(invoices.map((i) => dec(i.total).minus(i.amountCredited)))),
          paid: money(dec(payments?._sum.amount)),
          invoices: invoices.length,
        }
      : null,
  };
}

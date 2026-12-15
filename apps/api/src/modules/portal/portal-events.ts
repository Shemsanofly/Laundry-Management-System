/**
 * Side effects that reach a customer's portal: real-time refresh events for the customer's room
 * and in-app notifications for its portal users. All of it runs after the business transaction
 * has committed and never throws: a failed notification must not undo a change.
 */
import type { OrderStatus, PermissionKey } from '@linenflow/shared';
import { logger } from '../../lib/logger.js';
import { prisma } from '../../lib/prisma.js';
import { realtime } from '../../realtime/realtime.js';
import { notifyUsers } from '../notifications/notification.service.js';

export type PortalChangeKind =
  'order' | 'request' | 'complaint' | 'invoice' | 'payment' | 'quotation';

/** Tells the customer's open portal pages to refresh. */
export function portalChanged(
  tenantId: string,
  customerId: string,
  kind: PortalChangeKind,
  id: string,
) {
  realtime.toCustomer(tenantId, customerId, 'portal:changed', { kind, id });
}

/** Active portal users of one customer who hold a portal permission. */
export async function portalUsersOf(
  tenantId: string,
  customerId: string,
  permission: PermissionKey = 'portal.view',
): Promise<string[]> {
  const users = await prisma.user.findMany({
    where: {
      tenantId,
      customerId,
      status: 'ACTIVE',
      deletedAt: null,
      role: { audience: 'CUSTOMER', permissions: { some: { permissionKey: permission } } },
    },
    select: { id: true },
    take: 100,
  });
  return users.map((u) => u.id);
}

const ORDER_NOTICES: Partial<
  Record<OrderStatus, { type: string; title: string; body: string; severity?: 'success' }>
> = {
  COLLECTED: {
    type: 'portal.order_collected',
    title: 'Order {{orderNumber}} collected',
    body: 'Your linen was collected and is on its way to the laundry.',
  },
  READY_FOR_DELIVERY: {
    type: 'portal.order_ready',
    title: 'Order {{orderNumber}} is ready',
    body: 'Your linen is clean, packed and waiting for delivery.',
  },
  PARTIALLY_DELIVERED: {
    type: 'portal.order_delivered',
    title: 'Order {{orderNumber}} delivered',
    body: 'Your linen was delivered. Please check the counts and confirm the delivery.',
    severity: 'success',
  },
  DELIVERED: {
    type: 'portal.order_delivered',
    title: 'Order {{orderNumber}} delivered',
    body: 'Your linen was delivered. Please check the counts and confirm the delivery.',
    severity: 'success',
  },
};

const fill = (text: string, params: Record<string, string>) =>
  text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => params[k] ?? '');

/** An order changed status: refresh the customer's portal and tell its users about milestones. */
export async function publishPortalOrderChange(
  tenantId: string,
  orderId: string,
  status: OrderStatus,
): Promise<void> {
  try {
    const order = await prisma.laundryOrder.findFirst({
      where: { id: orderId, tenantId },
      select: { customerId: true, orderNumber: true },
    });
    if (!order) return;
    portalChanged(tenantId, order.customerId, 'order', orderId);
    const notice = ORDER_NOTICES[status];
    if (!notice) return;
    // Tell the customer about each milestone once, even if the order is touched again later
    // (a count correction, a failed delivery attempt and a second run).
    const { count } = await prisma.reminderLog.createMany({
      data: [{ tenantId, kind: notice.type, entityId: orderId, dueKey: status.slice(0, 20) }],
      skipDuplicates: true,
    });
    if (count === 0) return;
    const params = { orderNumber: order.orderNumber };
    await notifyUsers({
      tenantId,
      userIds: await portalUsersOf(tenantId, order.customerId),
      type: notice.type,
      severity: notice.severity ?? 'info',
      title: fill(notice.title, params),
      body: fill(notice.body, params),
      link: `/portal/orders/${orderId}`,
      data: { params },
    });
  } catch (err) {
    logger.error({ err, orderId }, 'failed to publish portal order change');
  }
}

/** An invoice was issued (or voided, paid): refresh the portal; notify on issue. */
export async function publishPortalInvoice(
  tenantId: string,
  invoiceId: string,
  event: 'issued' | 'changed',
): Promise<void> {
  try {
    const inv = await prisma.invoice.findFirst({
      where: { id: invoiceId, tenantId },
      select: { customerId: true, invoiceNumber: true, total: true, currency: true },
    });
    if (!inv) return;
    portalChanged(tenantId, inv.customerId, 'invoice', invoiceId);
    if (event !== 'issued' || !inv.invoiceNumber) return;
    const params = {
      invoiceNumber: inv.invoiceNumber,
      amount: `${inv.currency} ${inv.total.toFixed(2)}`,
    };
    await notifyUsers({
      tenantId,
      userIds: await portalUsersOf(tenantId, inv.customerId, 'portal_billing.view'),
      type: 'portal.invoice_issued',
      title: `Invoice ${params.invoiceNumber} issued`,
      body: `A new invoice of ${params.amount} is available to download.`,
      link: `/portal/invoices`,
      data: { params },
    });
  } catch (err) {
    logger.error({ err, invoiceId }, 'failed to publish portal invoice change');
  }
}

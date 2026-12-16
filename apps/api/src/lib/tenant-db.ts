import { type Prisma } from '@prisma/client';
import { prisma } from './prisma.js';

/**
 * Models that carry a `tenantId` column. Every query against these models made through
 * `tenantDb()` is automatically constrained to the caller's tenant.
 *
 * When adding a tenant-owned model to schema.prisma, add it here as well — the test
 * `tenant-db.test.ts` fails if a model with a `tenantId` field is missing from this list.
 */
export const TENANT_SCOPED_MODELS = new Set<Prisma.ModelName>([
  'Attachment',
  'AttendanceRecord',
  'AuditLog',
  'Branch',
  'CollectionRequest',
  'CollectionRequestLine',
  'Complaint',
  'ComplaintMessage',
  'Contract',
  'CreditNote',
  'CreditNoteLine',
  'Quotation',
  'QuotationLine',
  'RecurringInvoice',
  'RecurringInvoiceLine',
  'RecurringInvoiceRun',
  'Customer',
  'CustomerContact',
  'CustomerLocation',
  'DeliveryRun',
  'DeliveryStop',
  'Department',
  'Discrepancy',
  'Employee',
  'Expense',
  'GoodsReceipt',
  'GoodsReceiptLine',
  'IdempotencyRecord',
  'InventoryItem',
  'Invoice',
  'InvoiceLine',
  'LaundryOrder',
  'LinenCategory',
  'LinenCountEvent',
  'Machine',
  'MaintenanceRecord',
  'Notification',
  'NumberSequence',
  'OrderBag',
  'OrderItem',
  'OrderStatusHistory',
  'OutboundMessage',
  'Payment',
  'PaymentAllocation',
  'PaymentRequest',
  'PriceList',
  'PriceListItem',
  'ProductionBatch',
  'ProductionBatchOrder',
  'PurchaseOrder',
  'PurchaseOrderLine',
  'QualityInspection',
  'ReminderLog',
  'Role',
  'ScanEvent',
  'Service',
  'Shift',
  'StockLevel',
  'StockMovement',
  'Subscription',
  'SubscriptionPayment',
  'Supplier',
  'SupportMessage',
  'SupportTicket',
  'TenantFeatureOverride',
  'TenantSettings',
  'User',
  'UserBranch',
  'UserSession',
  'UtilityReading',
  'Vehicle',
]);

const WHERE_OPERATIONS = new Set([
  'findUnique',
  'findUniqueOrThrow',
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'count',
  'aggregate',
  'groupBy',
  'update',
  'updateMany',
  'delete',
  'deleteMany',
]);

type Args = Record<string, unknown>;

function withTenantWhere(args: Args, tenantId: string): Args {
  const where = (args.where ?? {}) as Args;
  return { ...args, where: { ...where, tenantId } };
}

function withTenantData(data: unknown, tenantId: string): unknown {
  if (Array.isArray(data)) return data.map((d: Args) => ({ ...d, tenantId }));
  return { ...(data as Args), tenantId };
}

/**
 * Returns a Prisma client whose queries are scoped to one tenant (defense in depth on top of
 * explicit filtering in services). The tenant id must come from the verified access token.
 *
 * Rules for callers:
 *  - Use unchecked inputs (scalar `xxxId` fields), not `connect`, for tenant-owned relations.
 *  - Nested writes into tenant-owned models are not rewritten; create them with separate calls.
 */
export function tenantDb(tenantId: string) {
  if (!tenantId) throw new Error('tenantDb requires a tenantId');
  return prisma.$extends({
    name: 'tenant-scope',
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          if (!TENANT_SCOPED_MODELS.has(model as Prisma.ModelName)) return query(args);
          let next = (args ?? {}) as Args;
          if (WHERE_OPERATIONS.has(operation)) {
            next = withTenantWhere(next, tenantId);
          } else if (operation === 'create') {
            next = { ...next, data: withTenantData(next.data, tenantId) };
          } else if (operation === 'createMany') {
            next = { ...next, data: withTenantData(next.data, tenantId) };
          } else if (operation === 'upsert') {
            next = withTenantWhere(next, tenantId);
            next = { ...next, create: withTenantData(next.create, tenantId) };
          }
          return query(next as typeof args);
        },
      },
    },
  });
}

export type TenantDb = ReturnType<typeof tenantDb>;
/** Transaction client of a tenant-scoped client. */
export type TenantTx = Parameters<Parameters<TenantDb['$transaction']>[0]>[0];

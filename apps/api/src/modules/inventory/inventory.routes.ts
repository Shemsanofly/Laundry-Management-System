import {
  EXPENSE_CATEGORIES,
  EXPENSE_STATUSES,
  INVENTORY_CATEGORIES,
  PURCHASE_ORDER_STATUSES,
  STOCK_MOVEMENT_TYPES,
  UTILITY_TYPES,
  expenseDto,
  expenseInputSchema,
  expenseListDto,
  expenseRejectSchema,
  expenseUpdateSchema,
  goodsReceiptInputSchema,
  inventoryItemDetailDto,
  inventoryItemDto,
  inventoryItemInputSchema,
  inventoryItemUpdateSchema,
  openingStockSchema,
  purchaseOrderDetailDto,
  purchaseOrderInputSchema,
  purchaseOrderSummaryDto,
  purchaseOrderUpdateSchema,
  stockAdjustmentSchema,
  stockChangeResultDto,
  stockConsumptionSchema,
  stockLevelDto,
  stockMovementDto,
  stockTransferSchema,
  stockValuationDto,
  stockLevelUpdateSchema,
  supplierDto,
  supplierInputSchema,
  supplierUpdateSchema,
  utilityReadingDto,
  utilityReadingInputSchema,
  utilitySummaryDto,
  versionedActionSchema,
} from '@linenflow/shared';
import { z } from 'zod';
import { ApiRouter } from '../../lib/api-router.js';
import { auditByUser } from '../../lib/audit.js';
import { sendCsv } from '../../lib/csv.js';
import { paginatedSchema, paginationQuery, searchQuery } from '../../lib/pagination.js';
import { requestMeta } from '../../lib/request-meta.js';
import { idParams } from '../auth/auth.schemas.js';
import * as expenses from './expenses.service.js';
import * as purchasing from './purchasing.service.js';
import * as stock from './stock.service.js';

const idQuery = z.string().min(1).max(40).optional();
const flag = z
  .enum(['true', 'false'])
  .optional()
  .transform((v) => v === 'true');
const today = () => new Date().toISOString().slice(0, 10);

// ── Inventory ──────────────────────────────────────────────────────────────

const stockFilters = z.object({
  branchId: idQuery,
  category: z.enum(INVENTORY_CATEGORIES).optional(),
  lowOnly: flag,
  search: searchQuery,
});

export const inventoryRouter = new ApiRouter('/inventory', 'Inventory')
  .route({
    method: 'get',
    path: '/items',
    summary: 'List inventory items with stock across visible branches',
    permission: 'inventory.view',
    query: z.object({
      search: searchQuery,
      category: z.enum(INVENTORY_CATEGORIES).optional(),
      includeInactive: flag,
      ...paginationQuery,
    }),
    response: paginatedSchema(inventoryItemDto),
    handler: ({ auth, query }) => stock.listItems(auth, query),
  })
  .route({
    method: 'post',
    path: '/items',
    summary: 'Create an inventory item',
    permission: 'inventory.create',
    body: inventoryItemInputSchema,
    response: inventoryItemDetailDto,
    status: 201,
    handler: ({ req, auth, body }) => stock.createItem(auth, body, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/items/:id',
    summary: 'Get an inventory item with its stock per branch',
    permission: 'inventory.view',
    params: idParams,
    response: inventoryItemDetailDto,
    handler: ({ auth, params }) => stock.getItem(auth, params.id),
  })
  .route({
    method: 'patch',
    path: '/items/:id',
    summary: 'Update an inventory item',
    description: 'The unit cannot change once the item has stock movements.',
    permission: 'inventory.edit',
    params: idParams,
    body: inventoryItemUpdateSchema,
    response: inventoryItemDetailDto,
    handler: ({ req, auth, params, body }) =>
      stock.updateItem(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'delete',
    path: '/items/:id',
    summary: 'Delete an unused inventory item',
    description: 'Items with stock movements or purchase order lines can only be deactivated.',
    permission: 'inventory.delete',
    params: idParams,
    handler: ({ req, auth, params }) => stock.deleteItem(auth, params.id, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/stock',
    summary: 'Stock levels per item and branch',
    permission: 'inventory.view',
    query: stockFilters.extend(paginationQuery),
    response: paginatedSchema(stockLevelDto),
    handler: ({ auth, query }) => stock.listStock(auth, query),
  })
  .route({
    method: 'get',
    path: '/stock/export',
    summary: 'Export stock levels as CSV',
    permission: 'inventory.export',
    query: stockFilters,
    handler: async ({ req, res, auth, query }) => {
      const page = await stock.listStock(auth, { ...query, page: 1, pageSize: 5000 });
      await auditByUser(auth.db, auth, requestMeta(req), 'inventory.exported', 'stock_level', '-', {
        rows: page.data.length,
      });
      sendCsv(
        res,
        `stock-${today()}.csv`,
        [
          'sku',
          'item',
          'category',
          'unit',
          'branch',
          'quantity',
          'average_cost',
          'value',
          'reorder_level',
          'low',
        ],
        page.data.map((l) => [
          l.item.sku,
          l.item.name,
          l.item.category,
          l.item.unit,
          l.branch.code,
          l.quantity,
          l.averageCost,
          l.value,
          l.reorderLevel ?? '',
          l.isLow ? 'yes' : 'no',
        ]),
      );
    },
  })
  .route({
    method: 'put',
    path: '/levels',
    summary: "Set a branch's reorder level for an item",
    description: 'A null reorder level falls back to the item default.',
    permission: 'inventory.edit',
    body: stockLevelUpdateSchema,
    response: stockLevelDto,
    handler: ({ req, auth, body }) => stock.setReorderLevel(auth, body, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/valuation',
    summary: 'Stock value at weighted-average cost',
    permission: 'inventory.view',
    query: z.object({ branchId: idQuery }),
    response: stockValuationDto,
    handler: ({ auth, query }) => stock.valuation(auth, query.branchId),
  })
  .route({
    method: 'get',
    path: '/movements',
    summary: 'Stock ledger (append-only movements)',
    permission: 'inventory.view',
    query: z.object({
      itemId: idQuery,
      branchId: idQuery,
      type: z.enum(STOCK_MOVEMENT_TYPES).optional(),
      batchId: idQuery,
      from: z.iso.date().optional(),
      to: z.iso.date().optional(),
      ...paginationQuery,
    }),
    response: paginatedSchema(stockMovementDto),
    handler: ({ auth, query }) => stock.listMovements(auth, query),
  })
  .route({
    method: 'post',
    path: '/opening',
    summary: 'Record opening stock for an item at a branch',
    description: 'Only allowed before the item has any movement at that branch.',
    permission: 'inventory.create',
    body: openingStockSchema,
    response: stockChangeResultDto,
    status: 201,
    handler: ({ req, auth, body }) => stock.recordOpening(auth, body, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/adjustments',
    summary: 'Adjust stock (count correction, damage, loss)',
    permission: 'inventory.approve',
    body: stockAdjustmentSchema,
    response: stockChangeResultDto,
    status: 201,
    handler: ({ req, auth, body }) => stock.adjustStock(auth, body, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/consumption',
    summary: 'Record consumption of chemicals and consumables',
    permission: 'inventory.edit',
    body: stockConsumptionSchema,
    response: stockChangeResultDto,
    status: 201,
    handler: ({ req, auth, body }) => stock.consumeStock(auth, body, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/transfers',
    summary: 'Transfer stock between branches',
    description: 'Posts paired TRANSFER_OUT and TRANSFER_IN movements at the same unit cost.',
    permission: 'inventory.edit',
    body: stockTransferSchema,
    response: stockChangeResultDto,
    status: 201,
    handler: ({ req, auth, body }) => stock.transferStock(auth, body, requestMeta(req)),
  });

// ── Suppliers ──────────────────────────────────────────────────────────────

export const suppliersRouter = new ApiRouter('/suppliers', 'Inventory')
  .route({
    method: 'get',
    path: '/',
    summary: 'List suppliers',
    permission: 'suppliers.view',
    query: z.object({ search: searchQuery, includeInactive: flag, ...paginationQuery }),
    response: paginatedSchema(supplierDto),
    handler: ({ auth, query }) => purchasing.listSuppliers(auth, query),
  })
  .route({
    method: 'post',
    path: '/',
    summary: 'Create a supplier',
    permission: 'suppliers.create',
    body: supplierInputSchema,
    response: supplierDto,
    status: 201,
    handler: ({ req, auth, body }) => purchasing.createSupplier(auth, body, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/:id',
    summary: 'Get a supplier',
    permission: 'suppliers.view',
    params: idParams,
    response: supplierDto,
    handler: ({ auth, params }) => purchasing.getSupplier(auth, params.id),
  })
  .route({
    method: 'patch',
    path: '/:id',
    summary: 'Update a supplier',
    permission: 'suppliers.edit',
    params: idParams,
    body: supplierUpdateSchema,
    response: supplierDto,
    handler: ({ req, auth, params, body }) =>
      purchasing.updateSupplier(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'delete',
    path: '/:id',
    summary: 'Delete an unused supplier',
    description: 'Suppliers with purchase orders or expenses can only be deactivated.',
    permission: 'suppliers.delete',
    params: idParams,
    handler: ({ req, auth, params }) =>
      purchasing.deleteSupplier(auth, params.id, requestMeta(req)),
  });

// ── Purchase orders ────────────────────────────────────────────────────────

export const purchaseOrdersRouter = new ApiRouter('/purchase-orders', 'Inventory')
  .route({
    method: 'get',
    path: '/',
    summary: 'List purchase orders',
    permission: 'purchase_orders.view',
    query: z.object({
      search: searchQuery,
      status: z.enum(PURCHASE_ORDER_STATUSES).optional(),
      supplierId: idQuery,
      branchId: idQuery,
      from: z.iso.date().optional(),
      to: z.iso.date().optional(),
      ...paginationQuery,
    }),
    response: paginatedSchema(purchaseOrderSummaryDto),
    handler: ({ auth, query }) => purchasing.listPurchaseOrders(auth, query),
  })
  .route({
    method: 'post',
    path: '/',
    summary: 'Create a draft purchase order',
    permission: 'purchase_orders.create',
    body: purchaseOrderInputSchema,
    response: purchaseOrderDetailDto,
    status: 201,
    handler: ({ req, auth, body }) => purchasing.createPurchaseOrder(auth, body, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/:id',
    summary: 'Get a purchase order with lines and goods receipts',
    permission: 'purchase_orders.view',
    params: idParams,
    response: purchaseOrderDetailDto,
    handler: ({ auth, params }) => purchasing.getPurchaseOrder(auth, params.id),
  })
  .route({
    method: 'patch',
    path: '/:id',
    summary: 'Update a draft purchase order',
    permission: 'purchase_orders.edit',
    params: idParams,
    body: purchaseOrderUpdateSchema,
    response: purchaseOrderDetailDto,
    handler: ({ req, auth, params, body }) =>
      purchasing.updatePurchaseOrder(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/approve',
    summary: 'Approve a draft purchase order',
    permission: 'purchase_orders.approve',
    params: idParams,
    body: versionedActionSchema,
    response: purchaseOrderDetailDto,
    handler: ({ req, auth, params, body }) =>
      purchasing.approvePurchaseOrder(auth, params.id, body.version, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/cancel',
    summary: 'Cancel a purchase order that has received nothing',
    permission: 'purchase_orders.approve',
    params: idParams,
    body: versionedActionSchema,
    response: purchaseOrderDetailDto,
    handler: ({ req, auth, params, body }) =>
      purchasing.cancelPurchaseOrder(auth, params.id, body.version, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/close',
    summary: 'Close a partially received purchase order',
    description: 'Nothing more will be received against it.',
    permission: 'purchase_orders.approve',
    params: idParams,
    body: versionedActionSchema,
    response: purchaseOrderDetailDto,
    handler: ({ req, auth, params, body }) =>
      purchasing.closePurchaseOrder(auth, params.id, body.version, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/receipts',
    summary: 'Receive goods against an approved purchase order',
    description:
      'Creates a goods received note and posts RECEIPT movements at the order line cost.',
    anyPermission: ['purchase_orders.edit', 'inventory.create'],
    params: idParams,
    body: goodsReceiptInputSchema,
    response: purchaseOrderDetailDto,
    status: 201,
    handler: ({ req, auth, params, body }) =>
      purchasing.receiveGoods(auth, params.id, body, requestMeta(req)),
  });

// ── Expenses ───────────────────────────────────────────────────────────────

const expenseFilters = z.object({
  search: searchQuery,
  status: z.enum(EXPENSE_STATUSES).optional(),
  category: z.enum(EXPENSE_CATEGORIES).optional(),
  branchId: idQuery,
  supplierId: idQuery,
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});

export const expensesRouter = new ApiRouter('/expenses', 'Expenses')
  .route({
    method: 'get',
    path: '/',
    summary: 'List expenses with totals',
    permission: 'expenses.view',
    query: expenseFilters.extend(paginationQuery),
    response: expenseListDto,
    handler: ({ auth, query }) => expenses.listExpenses(auth, query),
  })
  .route({
    method: 'get',
    path: '/export',
    summary: 'Export the filtered expense list as CSV',
    anyPermission: ['reports.export', 'expenses.approve'],
    query: expenseFilters,
    handler: async ({ req, res, auth, query }) => {
      const rows = await expenses.exportExpenses(auth, query);
      await auditByUser(auth.db, auth, requestMeta(req), 'expense.exported', 'expense', '-', {
        rows: rows.length,
      });
      sendCsv(
        res,
        `expenses-${today()}.csv`,
        [
          'expense_number',
          'date',
          'category',
          'description',
          'branch',
          'supplier',
          'machine',
          'currency',
          'amount',
          'status',
          'payment_method',
          'reference',
          'submitted_by',
          'approved_by',
        ],
        rows.map((e) => [
          e.expenseNumber,
          e.expenseDate,
          e.category,
          e.description,
          e.branch?.code ?? '',
          e.supplier?.name ?? '',
          e.machine?.code ?? '',
          e.currency,
          e.amount,
          e.status,
          e.paymentMethod ?? '',
          e.reference ?? '',
          e.submittedBy?.name ?? '',
          e.approvedBy?.name ?? '',
        ]),
      );
    },
  })
  .route({
    method: 'post',
    path: '/',
    summary: 'Submit an expense for approval',
    permission: 'expenses.create',
    body: expenseInputSchema,
    response: expenseDto,
    status: 201,
    handler: ({ req, auth, body }) => expenses.createExpense(auth, body, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/:id',
    summary: 'Get an expense',
    permission: 'expenses.view',
    params: idParams,
    response: expenseDto,
    handler: ({ auth, params }) => expenses.getExpense(auth, params.id),
  })
  .route({
    method: 'patch',
    path: '/:id',
    summary: 'Edit a pending or rejected expense',
    description:
      'Editing a rejected expense submits it again. Amount, category and machine of a maintenance cost are locked.',
    permission: 'expenses.edit',
    params: idParams,
    body: expenseUpdateSchema,
    response: expenseDto,
    handler: ({ req, auth, params, body }) =>
      expenses.updateExpense(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/approve',
    summary: 'Approve a pending expense',
    permission: 'expenses.approve',
    params: idParams,
    body: versionedActionSchema,
    response: expenseDto,
    handler: ({ req, auth, params, body }) =>
      expenses.decideExpense(
        auth,
        params.id,
        { version: body.version, approve: true },
        requestMeta(req),
      ),
  })
  .route({
    method: 'post',
    path: '/:id/reject',
    summary: 'Reject a pending expense with a reason',
    permission: 'expenses.approve',
    params: idParams,
    body: expenseRejectSchema,
    response: expenseDto,
    handler: ({ req, auth, params, body }) =>
      expenses.decideExpense(
        auth,
        params.id,
        { version: body.version, approve: false, reason: body.reason },
        requestMeta(req),
      ),
  })
  .route({
    method: 'delete',
    path: '/:id',
    summary: 'Delete a pending or rejected expense',
    permission: 'expenses.delete',
    params: idParams,
    handler: ({ req, auth, params }) => expenses.deleteExpense(auth, params.id, requestMeta(req)),
  });

// ── Utility meter readings ─────────────────────────────────────────────────

export const utilityReadingsRouter = new ApiRouter('/utility-readings', 'Expenses')
  .route({
    method: 'get',
    path: '/',
    summary: 'Meter readings with consumption since the previous reading',
    anyPermission: ['expenses.view', 'production.view', 'reports.view'],
    query: z.object({
      branchId: idQuery,
      type: z.enum(UTILITY_TYPES).optional(),
      from: z.iso.date().optional(),
      to: z.iso.date().optional(),
    }),
    response: z.object({ data: z.array(utilityReadingDto) }),
    handler: ({ auth, query }) => expenses.listReadings(auth, query),
  })
  .route({
    method: 'get',
    path: '/summary',
    summary: 'Measured utility consumption per branch for a period',
    anyPermission: ['expenses.view', 'production.view', 'reports.view'],
    query: z.object({ branchId: idQuery, from: z.iso.date(), to: z.iso.date() }),
    response: utilitySummaryDto,
    handler: ({ auth, query }) => expenses.readingSummary(auth, query),
  })
  .route({
    method: 'post',
    path: '/',
    summary: 'Record a meter reading',
    description: 'Meters only go up: a reading must lie between its neighbours.',
    anyPermission: ['expenses.create', 'production.edit'],
    body: utilityReadingInputSchema,
    response: utilityReadingDto,
    status: 201,
    handler: ({ req, auth, body }) => expenses.createReading(auth, body, requestMeta(req)),
  })
  .route({
    method: 'delete',
    path: '/:id',
    summary: 'Delete the latest reading of a meter',
    anyPermission: ['expenses.edit', 'production.edit'],
    params: idParams,
    handler: ({ req, auth, params }) => expenses.deleteReading(auth, params.id, requestMeta(req)),
  });

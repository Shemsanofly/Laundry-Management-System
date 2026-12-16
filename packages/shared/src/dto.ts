/**
 * Response shapes for Phase 2 endpoints. The API uses these schemas for its OpenAPI document and
 * the web app uses the inferred types, so both sides agree on the wire format.
 *
 * Money, percentages and weights are decimal strings (never floats). Timestamps are ISO-8601;
 * calendar dates are `yyyy-MM-dd`.
 */
import { z } from 'zod';
import { COUNT_CHECKPOINTS, ORDER_PRIORITIES, ORDER_STATUSES } from './orders.js';
import {
  CONTRACT_STATUSES,
  CUSTOMER_TYPES,
  DISCREPANCY_STATUSES,
  DISCREPANCY_TYPES,
  CREDIT_NOTE_STATUSES,
  INVOICE_STATUSES,
  PAYMENT_METHODS,
  PRICING_UNITS,
  RUN_STATUSES,
  STOP_STATUSES,
  STOP_TYPES,
  QUOTATION_STATUSES,
  RECURRING_FREQUENCIES,
  RECURRING_INVOICE_STATUSES,
  RECURRING_RUN_STATUSES,
  currencySchema,
} from './operations.js';

import { orderBagDto, stopPhotoDto } from './scanning.js';

const ref = z.object({ id: z.string(), code: z.string(), name: z.string() });
const named = z.object({ id: z.string(), name: z.string() });
const status = z.enum(ORDER_STATUSES);

export const serviceDto = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  isActive: z.boolean(),
  sortOrder: z.number().int(),
});
export type ServiceDto = z.infer<typeof serviceDto>;

export const linenCategoryDto = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  defaultUnit: z.enum(PRICING_UNITS),
  standardWeightKg: z.string().nullable(),
  isActive: z.boolean(),
  sortOrder: z.number().int(),
});
export type LinenCategoryDto = z.infer<typeof linenCategoryDto>;

export const priceListItemDto = z.object({
  id: z.string(),
  serviceId: z.string(),
  linenCategoryId: z.string(),
  unit: z.enum(PRICING_UNITS),
  unitPrice: z.string(),
  expressSurchargePct: z.string(),
});
export type PriceListItemDto = z.infer<typeof priceListItemDto>;

export const priceListDto = z.object({
  id: z.string(),
  name: z.string(),
  currency: z.string(),
  customer: ref.nullable(),
  isDefault: z.boolean(),
  isActive: z.boolean(),
  validFrom: z.string().nullable(),
  validTo: z.string().nullable(),
  notes: z.string().nullable(),
  itemCount: z.number().int(),
  updatedAt: z.string(),
});
export type PriceListDto = z.infer<typeof priceListDto>;
export const priceListDetailDto = priceListDto.extend({ items: z.array(priceListItemDto) });
export type PriceListDetailDto = z.infer<typeof priceListDetailDto>;

/** Effective prices for a customer: their own active list first, then the default list. */
export const priceQuoteDto = z.object({
  priceList: z.object({ id: z.string(), name: z.string(), currency: z.string() }).nullable(),
  items: z.array(priceListItemDto),
});
export type PriceQuoteDto = z.infer<typeof priceQuoteDto>;

// ── Customers ──────────────────────────────────────────────────────────────

export const locationDto = z.object({
  id: z.string(),
  name: z.string(),
  address: z.string(),
  city: z.string().nullable(),
  contactName: z.string().nullable(),
  phone: z.string().nullable(),
  deliveryNotes: z.string().nullable(),
  isDefault: z.boolean(),
  isActive: z.boolean(),
});
export type LocationDto = z.infer<typeof locationDto>;

export const contactDto = z.object({
  id: z.string(),
  name: z.string(),
  jobTitle: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  isPrimary: z.boolean(),
  receivesInvoices: z.boolean(),
  smsOptIn: z.boolean(),
  whatsappOptIn: z.boolean(),
  consentRecordedAt: z.string().nullable(),
  locale: z.string().nullable(),
});
export type ContactDto = z.infer<typeof contactDto>;

export const contractDto = z.object({
  id: z.string(),
  customer: ref,
  reference: z.string(),
  title: z.string(),
  status: z.enum(CONTRACT_STATUSES),
  startDate: z.string(),
  endDate: z.string().nullable(),
  turnaroundHours: z.number().int(),
  maxLossRatePct: z.string(),
  minimumMonthlyValue: z.string().nullable(),
  priceList: named.nullable(),
  notes: z.string().nullable(),
  approvedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type ContractDto = z.infer<typeof contractDto>;

export const customerSummaryDto = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  type: z.enum(CUSTOMER_TYPES),
  city: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  currency: z.string(),
  isActive: z.boolean(),
  openOrders: z.number().int(),
  outstanding: z.string(),
  createdAt: z.string(),
});
export type CustomerSummaryDto = z.infer<typeof customerSummaryDto>;

export const customerBalanceDto = z.object({
  outstanding: z.string(),
  overdue: z.string(),
  unapplied: z.string(),
  creditAvailable: z.string().nullable(),
});
export type CustomerBalanceDto = z.infer<typeof customerBalanceDto>;

export const customerDto = customerSummaryDto.extend({
  tin: z.string().nullable(),
  vrn: z.string().nullable(),
  billingAddress: z.string().nullable(),
  paymentTermsDays: z.number().int(),
  creditLimit: z.string().nullable(),
  notes: z.string().nullable(),
  locations: z.array(locationDto),
  contacts: z.array(contactDto),
  balance: customerBalanceDto,
});
export type CustomerDto = z.infer<typeof customerDto>;

// ── Orders ─────────────────────────────────────────────────────────────────

export const orderSummaryDto = z.object({
  id: z.string(),
  orderNumber: z.string(),
  status,
  statusBeforeHold: status.nullable(),
  priority: z.enum(ORDER_PRIORITIES),
  isExpress: z.boolean(),
  customer: ref,
  branch: ref,
  location: named.nullable(),
  currency: z.string(),
  subtotal: z.string(),
  pieces: z.number().int(),
  collectionDate: z.string().nullable(),
  dueAt: z.string().nullable(),
  isOverdue: z.boolean(),
  openDiscrepancies: z.number().int(),
  invoice: z.object({ id: z.string(), invoiceNumber: z.string().nullable() }).nullable(),
  version: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type OrderSummaryDto = z.infer<typeof orderSummaryDto>;

export const orderItemDto = z.object({
  id: z.string(),
  service: ref,
  linenCategory: ref,
  unit: z.enum(PRICING_UNITS),
  unitPrice: z.string(),
  expressSurchargePct: z.string(),
  qtyExpected: z.number().int(),
  qtyCollected: z.number().int().nullable(),
  qtyReceived: z.number().int().nullable(),
  qtyDelivered: z.number().int().nullable(),
  weightKg: z.string().nullable(),
  lineTotal: z.string(),
  notes: z.string().nullable(),
});
export type OrderItemDto = z.infer<typeof orderItemDto>;

export const orderHistoryDto = z.object({
  id: z.string(),
  fromStatus: status.nullable(),
  toStatus: status,
  note: z.string().nullable(),
  actor: named.nullable(),
  createdAt: z.string(),
});
export type OrderHistoryDto = z.infer<typeof orderHistoryDto>;

export const discrepancyDto = z.object({
  id: z.string(),
  order: z.object({ id: z.string(), orderNumber: z.string() }),
  customer: ref,
  item: z.object({ id: z.string(), label: z.string() }).nullable(),
  checkpoint: z.enum(COUNT_CHECKPOINTS).nullable(),
  type: z.enum(DISCREPANCY_TYPES),
  quantity: z.number().int(),
  isAutomatic: z.boolean(),
  status: z.enum(DISCREPANCY_STATUSES),
  note: z.string().nullable(),
  resolution: z.string().nullable(),
  resolvedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type DiscrepancyDto = z.infer<typeof discrepancyDto>;

export const orderStopDto = z.object({
  id: z.string(),
  runId: z.string(),
  runNumber: z.string(),
  runStatus: z.enum(RUN_STATUSES),
  type: z.enum(STOP_TYPES),
  status: z.enum(STOP_STATUSES),
  scheduledDate: z.string(),
  driver: named,
  recipientName: z.string().nullable(),
  failureReason: z.string().nullable(),
  completedAt: z.string().nullable(),
  signedAt: z.string().nullable(),
  /** Signed URL of the hand-over signature image, when one was captured. */
  signatureUrl: z.string().nullable(),
  photos: z.array(stopPhotoDto),
});
export type OrderStopDto = z.infer<typeof orderStopDto>;

export const orderDetailDto = orderSummaryDto.extend({
  customerReference: z.string().nullable(),
  notes: z.string().nullable(),
  priceList: named.nullable(),
  receivedAt: z.string().nullable(),
  deliveredAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  cancelledAt: z.string().nullable(),
  cancelReason: z.string().nullable(),
  items: z.array(orderItemDto),
  history: z.array(orderHistoryDto),
  discrepancies: z.array(discrepancyDto),
  stops: z.array(orderStopDto),
  bags: z.array(orderBagDto),
});
export type OrderDetailDto = z.infer<typeof orderDetailDto>;

// ── Logistics ──────────────────────────────────────────────────────────────

export const vehicleDto = z.object({
  id: z.string(),
  registration: z.string(),
  description: z.string().nullable(),
  capacityKg: z.string().nullable(),
  isActive: z.boolean(),
});
export type VehicleDto = z.infer<typeof vehicleDto>;

export const runSummaryDto = z.object({
  id: z.string(),
  runNumber: z.string(),
  scheduledDate: z.string(),
  status: z.enum(RUN_STATUSES),
  branch: ref,
  driver: named,
  vehicle: z.object({ id: z.string(), registration: z.string() }).nullable(),
  stopCount: z.number().int(),
  completedStops: z.number().int(),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  notes: z.string().nullable(),
});
export type RunSummaryDto = z.infer<typeof runSummaryDto>;

export const runStopDto = z.object({
  id: z.string(),
  sequence: z.number().int(),
  type: z.enum(STOP_TYPES),
  status: z.enum(STOP_STATUSES),
  recipientName: z.string().nullable(),
  failureReason: z.string().nullable(),
  notes: z.string().nullable(),
  completedAt: z.string().nullable(),
  signedAt: z.string().nullable(),
  signatureUrl: z.string().nullable(),
  photos: z.array(stopPhotoDto),
  order: z.object({
    id: z.string(),
    orderNumber: z.string(),
    status,
    version: z.number().int(),
    customer: ref,
    location: locationDto.nullable(),
    items: z.array(
      z.object({
        id: z.string(),
        label: z.string(),
        qtyExpected: z.number().int(),
        qtyCollected: z.number().int().nullable(),
        qtyReceived: z.number().int().nullable(),
        qtyDelivered: z.number().int().nullable(),
      }),
    ),
  }),
});
export type RunStopDto = z.infer<typeof runStopDto>;
export const runDetailDto = runSummaryDto.extend({ stops: z.array(runStopDto) });
export type RunDetailDto = z.infer<typeof runDetailDto>;

// ── Invoicing ──────────────────────────────────────────────────────────────

export const invoiceSummaryDto = z.object({
  id: z.string(),
  invoiceNumber: z.string().nullable(),
  status: z.enum(INVOICE_STATUSES),
  customer: ref,
  branch: ref,
  currency: z.string(),
  issueDate: z.string().nullable(),
  dueDate: z.string().nullable(),
  total: z.string(),
  amountPaid: z.string(),
  amountCredited: z.string(),
  balance: z.string(),
  isOverdue: z.boolean(),
  createdAt: z.string(),
});
export type InvoiceSummaryDto = z.infer<typeof invoiceSummaryDto>;

export const invoiceDetailDto = invoiceSummaryDto.extend({
  subtotal: z.string(),
  vatRatePct: z.string(),
  taxTotal: z.string(),
  notes: z.string().nullable(),
  billingName: z.string().nullable(),
  billingAddress: z.string().nullable(),
  billingTin: z.string().nullable(),
  billingVrn: z.string().nullable(),
  issuedAt: z.string().nullable(),
  voidedAt: z.string().nullable(),
  voidReason: z.string().nullable(),
  lines: z.array(
    z.object({
      id: z.string(),
      orderId: z.string().nullable(),
      description: z.string(),
      quantity: z.string(),
      unit: z.string(),
      unitPrice: z.string(),
      amount: z.string(),
    }),
  ),
  orders: z.array(z.object({ id: z.string(), orderNumber: z.string(), status })),
  /** The recurring schedule and period this invoice was made for, if any. */
  recurring: z
    .object({ id: z.string(), name: z.string(), periodStart: z.string(), periodEnd: z.string() })
    .nullable(),
  payments: z.array(
    z.object({
      paymentId: z.string(),
      receiptNumber: z.string(),
      method: z.enum(PAYMENT_METHODS),
      receivedAt: z.string(),
      amount: z.string(),
    }),
  ),
  creditNotes: z.array(
    z.object({
      id: z.string(),
      creditNoteNumber: z.string(),
      status: z.enum(CREDIT_NOTE_STATUSES),
      issueDate: z.string(),
      reason: z.string(),
      total: z.string(),
    }),
  ),
});
export type InvoiceDetailDto = z.infer<typeof invoiceDetailDto>;

export const creditNoteSummaryDto = z.object({
  id: z.string(),
  creditNoteNumber: z.string(),
  status: z.enum(CREDIT_NOTE_STATUSES),
  customer: ref,
  branch: ref,
  invoice: z.object({ id: z.string(), invoiceNumber: z.string().nullable() }),
  currency: z.string(),
  issueDate: z.string(),
  reason: z.string(),
  subtotal: z.string(),
  vatRatePct: z.string(),
  taxTotal: z.string(),
  total: z.string(),
  createdAt: z.string(),
});
export type CreditNoteSummaryDto = z.infer<typeof creditNoteSummaryDto>;

export const creditNoteDetailDto = creditNoteSummaryDto.extend({
  issuedAt: z.string(),
  issuedBy: z.string().nullable(),
  voidedAt: z.string().nullable(),
  voidReason: z.string().nullable(),
  billingName: z.string().nullable(),
  billingAddress: z.string().nullable(),
  billingTin: z.string().nullable(),
  billingVrn: z.string().nullable(),
  lines: z.array(
    z.object({
      id: z.string(),
      description: z.string(),
      quantity: z.string(),
      unit: z.string(),
      unitPrice: z.string(),
      amount: z.string(),
    }),
  ),
});
export type CreditNoteDetailDto = z.infer<typeof creditNoteDetailDto>;

export const paymentDto = z.object({
  id: z.string(),
  receiptNumber: z.string(),
  customer: ref,
  amount: z.string(),
  currency: z.string(),
  method: z.enum(PAYMENT_METHODS),
  reference: z.string().nullable(),
  receivedAt: z.string(),
  notes: z.string().nullable(),
  status: z.enum(['RECORDED', 'VOID']),
  allocated: z.string(),
  unapplied: z.string(),
  allocations: z.array(
    z.object({ invoiceId: z.string(), invoiceNumber: z.string().nullable(), amount: z.string() }),
  ),
  voidedAt: z.string().nullable(),
  voidReason: z.string().nullable(),
  createdAt: z.string(),
});
export type PaymentDto = z.infer<typeof paymentDto>;

// ── Dashboard & reports ───────────────────────────────────────────────────

const money = z.object({ currency: z.string(), amount: z.string() });

export const dashboardDto = z.object({
  generatedAt: z.string(),
  orders: z
    .object({
      open: z.number().int(),
      dueToday: z.number().int(),
      overdue: z.number().int(),
      onHold: z.number().int(),
      createdToday: z.number().int(),
      byLane: z.array(z.object({ lane: z.string(), count: z.number().int() })),
      recent: z.array(orderSummaryDto),
    })
    .nullable(),
  logistics: z
    .object({
      collectionsToday: z.number().int(),
      deliveriesToday: z.number().int(),
      runsInProgress: z.number().int(),
    })
    .nullable(),
  quality: z.object({ openDiscrepancies: z.number().int() }).nullable(),
  finance: z
    .object({
      invoicedThisMonth: z.array(money),
      collectedThisMonth: z.array(money),
      outstanding: z.array(money),
      overdue: z.array(money),
      revenueByMonth: z.array(
        z.object({ month: z.string(), currency: z.string(), amount: z.string() }),
      ),
    })
    .nullable(),
  throughput: z
    .array(z.object({ date: z.string(), received: z.number().int(), delivered: z.number().int() }))
    .nullable(),
});
export type DashboardDto = z.infer<typeof dashboardDto>;

export const salesReportDto = z.object({
  from: z.string(),
  to: z.string(),
  rows: z.array(
    z.object({
      customer: ref,
      currency: z.string(),
      invoiceCount: z.number().int(),
      invoiced: z.string(),
      /** Credit notes against these invoices (issued, not void). */
      credited: z.string(),
      paid: z.string(),
      outstanding: z.string(),
    }),
  ),
  totals: z.array(
    z.object({
      currency: z.string(),
      invoiced: z.string(),
      credited: z.string(),
      paid: z.string(),
      outstanding: z.string(),
    }),
  ),
});
export type SalesReportDto = z.infer<typeof salesReportDto>;

export const agingReportDto = z.object({
  asOf: z.string(),
  rows: z.array(
    z.object({
      customer: ref,
      currency: z.string(),
      current: z.string(),
      days1to30: z.string(),
      days31to60: z.string(),
      days61to90: z.string(),
      over90: z.string(),
      total: z.string(),
    }),
  ),
});
export type AgingReportDto = z.infer<typeof agingReportDto>;

export const productionReportDto = z.object({
  from: z.string(),
  to: z.string(),
  ordersCreated: z.number().int(),
  ordersDelivered: z.number().int(),
  piecesReceived: z.number().int(),
  piecesDelivered: z.number().int(),
  averageTurnaroundHours: z.number().nullable(),
  onTimeRatePct: z.number().nullable(),
  byService: z.array(
    z.object({
      service: ref,
      pieces: z.number().int(),
      weightKg: z.string(),
      orders: z.number().int(),
    }),
  ),
  byDay: z.array(
    z.object({ date: z.string(), received: z.number().int(), delivered: z.number().int() }),
  ),
});
export type ProductionReportDto = z.infer<typeof productionReportDto>;

export const lossReportDto = z.object({
  from: z.string(),
  to: z.string(),
  rows: z.array(
    z.object({
      customer: ref,
      piecesReceived: z.number().int(),
      shortage: z.number().int(),
      damaged: z.number().int(),
      stained: z.number().int(),
      lost: z.number().int(),
      lossRatePct: z.number().nullable(),
      contractMaxLossRatePct: z.string().nullable(),
      overThreshold: z.boolean(),
    }),
  ),
});
export type LossReportDto = z.infer<typeof lossReportDto>;

// ── Customer account statements ─────────────────────────────────────────────

/**
 * What moved a customer's account. Voids appear as their own entries on the day they happened, so
 * a statement printed earlier stays true: nothing on it is rewritten later.
 */
export const STATEMENT_ENTRY_TYPES = [
  'INVOICE',
  'INVOICE_VOID',
  'CREDIT_NOTE',
  'CREDIT_NOTE_VOID',
  'PAYMENT',
  'PAYMENT_VOID',
] as const;
export type StatementEntryType = (typeof STATEMENT_ENTRY_TYPES)[number];

/** The longest period one statement may cover. */
export const STATEMENT_MAX_DAYS = 1830;

export const statementQuerySchema = z
  .object({
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    currency: currencySchema.optional(),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, {
    path: ['to'],
    message: 'The end date must be on or after the start date',
  });

export const statementEntryDto = z.object({
  date: z.string(),
  type: z.enum(STATEMENT_ENTRY_TYPES),
  /** The invoice, credit note or payment the entry belongs to. */
  documentId: z.string(),
  number: z.string(),
  /** Invoice the credit note is against. */
  relatedNumber: z.string().nullable(),
  dueDate: z.string().nullable(),
  method: z.string().nullable(),
  reference: z.string().nullable(),
  debit: z.string(),
  credit: z.string(),
  /** Running balance after this entry: positive means the customer owes. */
  balance: z.string(),
});
export type StatementEntryDto = z.infer<typeof statementEntryDto>;

export const statementAgingDto = z.object({
  current: z.string(),
  days1to30: z.string(),
  days31to60: z.string(),
  days61to90: z.string(),
  over90: z.string(),
});

export const customerStatementDto = z.object({
  customer: z.object({
    id: z.string(),
    code: z.string(),
    name: z.string(),
    billingAddress: z.string().nullable(),
    city: z.string().nullable(),
    tin: z.string().nullable(),
    vrn: z.string().nullable(),
  }),
  currency: z.string(),
  /** Currencies the customer has issued invoices or payments in. */
  currencies: z.array(z.string()),
  from: z.string(),
  to: z.string(),
  generatedAt: z.string(),
  openingBalance: z.string(),
  totalDebits: z.string(),
  totalCredits: z.string(),
  closingBalance: z.string(),
  entries: z.array(statementEntryDto),
  /** Open invoices and aging today (the `asOf` date), whatever the statement period. */
  asOf: z.string(),
  openInvoices: z.array(
    z.object({
      id: z.string(),
      invoiceNumber: z.string(),
      issueDate: z.string(),
      dueDate: z.string().nullable(),
      total: z.string(),
      balance: z.string(),
      daysOverdue: z.number().int(),
    }),
  ),
  aging: statementAgingDto,
  unapplied: z.string(),
});
export type CustomerStatementDto = z.infer<typeof customerStatementDto>;

// ── Quotations ──────────────────────────────────────────────────────────────

export const quotationSummaryDto = z.object({
  id: z.string(),
  /** Assigned when the quotation is sent. */
  quotationNumber: z.string().nullable(),
  status: z.enum(QUOTATION_STATUSES),
  /** Sent, unanswered and past its validity date. */
  expired: z.boolean(),
  customer: ref,
  title: z.string(),
  currency: z.string(),
  issueDate: z.string().nullable(),
  validUntil: z.string(),
  subtotal: z.string(),
  vatRatePct: z.string(),
  taxTotal: z.string(),
  total: z.string(),
  priceList: z.object({ id: z.string(), name: z.string() }).nullable(),
  createdAt: z.string(),
});
export type QuotationSummaryDto = z.infer<typeof quotationSummaryDto>;

export const quotationLineDto = z.object({
  id: z.string(),
  service: z.object({ id: z.string(), name: z.string() }).nullable(),
  linenCategory: z.object({ id: z.string(), name: z.string() }).nullable(),
  description: z.string(),
  quantity: z.string(),
  unit: z.enum(PRICING_UNITS),
  unitPrice: z.string(),
  amount: z.string(),
});

export const quotationDetailDto = quotationSummaryDto.extend({
  notes: z.string().nullable(),
  lines: z.array(quotationLineDto),
  createdBy: z.string().nullable(),
  sentAt: z.string().nullable(),
  sentBy: z.string().nullable(),
  respondedAt: z.string().nullable(),
  /** Who answered for the customer: a staff member recording it, or a portal user. */
  responseChannel: z.enum(['STAFF', 'PORTAL']).nullable(),
  respondedBy: z.string().nullable(),
  responseNote: z.string().nullable(),
  cancelledAt: z.string().nullable(),
  cancelReason: z.string().nullable(),
  convertedAt: z.string().nullable(),
  copiedFrom: z.object({ id: z.string(), quotationNumber: z.string().nullable() }).nullable(),
  /** Lines priced for a service and linen type (the ones a price list can be made from). */
  priceableLines: z.number().int(),
  customerCurrency: z.string(),
});
export type QuotationDetailDto = z.infer<typeof quotationDetailDto>;

/** What a new quotation starts from: the workspace's today, a default validity and its VAT. */
export const quotationDefaultsDto = z.object({
  today: z.string(),
  validUntil: z.string(),
  /** 0 when VAT is turned off for the workspace. */
  vatRatePct: z.string(),
});
export type QuotationDefaultsDto = z.infer<typeof quotationDefaultsDto>;

// ── Recurring invoices ──────────────────────────────────────────────────────

export const recurringInvoiceSummaryDto = z.object({
  id: z.string(),
  name: z.string(),
  customer: ref,
  branch: ref,
  currency: z.string(),
  frequency: z.enum(RECURRING_FREQUENCIES),
  status: z.enum(RECURRING_INVOICE_STATUSES),
  startDate: z.string(),
  endDate: z.string().nullable(),
  includeOrders: z.boolean(),
  autoIssue: z.boolean(),
  /** Sum of the fixed charges, before VAT. */
  fixedSubtotal: z.string(),
  /** The next period to bill and the day it is billed (the day after it ends); null once ended. */
  nextPeriod: z.object({ start: z.string(), end: z.string(), runDate: z.string() }).nullable(),
  lastRun: z.object({ status: z.enum(RECURRING_RUN_STATUSES), createdAt: z.string() }).nullable(),
});
export type RecurringInvoiceSummaryDto = z.infer<typeof recurringInvoiceSummaryDto>;

export const recurringInvoiceRunDto = z.object({
  id: z.string(),
  periodStart: z.string(),
  periodEnd: z.string(),
  status: z.enum(RECURRING_RUN_STATUSES),
  invoice: z
    .object({
      id: z.string(),
      invoiceNumber: z.string().nullable(),
      status: z.enum(INVOICE_STATUSES),
      total: z.string(),
    })
    .nullable(),
  orders: z.number().int(),
  message: z.string().nullable(),
  createdAt: z.string(),
});
export type RecurringInvoiceRunDto = z.infer<typeof recurringInvoiceRunDto>;

export const recurringInvoiceDetailDto = recurringInvoiceSummaryDto.extend({
  notes: z.string().nullable(),
  lines: z.array(
    z.object({
      id: z.string(),
      description: z.string(),
      quantity: z.string(),
      unit: z.enum(['pcs', 'kg']),
      unitPrice: z.string(),
      amount: z.string(),
    }),
  ),
  /** Invoices are made with this person's permissions: whoever last saved the schedule. */
  actingUser: z.object({ id: z.string(), name: z.string() }),
  /** Frequency and start date can change only until the first period is billed. */
  started: z.boolean(),
  runs: z.array(recurringInvoiceRunDto),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type RecurringInvoiceDetailDto = z.infer<typeof recurringInvoiceDetailDto>;

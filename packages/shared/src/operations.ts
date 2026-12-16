/**
 * Request schemas for Phase 2 operations (catalog, customers, orders, logistics, invoicing).
 * Shared by the API (validation) and the web app (forms).
 */
import { z } from 'zod';
import { COUNT_CHECKPOINTS, ORDER_PRIORITIES, ORDER_STATUSES } from './orders.js';
import { MAX_STOP_PHOTOS, signatureDataUrlSchema, stopPhotoDataUrlSchema } from './scanning.js';
import { SUPPORTED_CURRENCIES, emailSchema, tzPhoneSchema } from './validation.js';

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

const codeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .min(2, 'Must be at least 2 characters')
  .max(20, 'Must be at most 20 characters')
  .regex(/^[A-Z0-9][A-Z0-9-_]*$/, 'Use letters, numbers, hyphens and underscores');

/** Money as a decimal string with up to 2 decimal places, e.g. "12500" or "12.50". */
export const moneySchema = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,2})?$/, 'Enter an amount with up to 2 decimal places');
/** Positive money amount. */
export const positiveMoneySchema = moneySchema.refine((v) => Number(v) > 0, 'Must be more than 0');
export const percentSchema = z
  .string()
  .trim()
  .regex(/^\d{1,3}(\.\d{1,2})?$/, 'Enter a percentage')
  .refine((v) => Number(v) <= 100, 'Must be at most 100');
export const weightSchema = z
  .string()
  .trim()
  .regex(/^\d{1,7}(\.\d{1,3})?$/, 'Enter a weight in kg with up to 3 decimal places');

/** Calendar date `yyyy-MM-dd`. */
export const dateOnlySchema = z.iso.date('Enter a valid date');
export const dateTimeSchema = z.iso.datetime({
  offset: true,
  message: 'Enter a valid date and time',
});

export const currencySchema = z.enum(SUPPORTED_CURRENCIES);
export const PRICING_UNITS = ['PIECE', 'KG'] as const;
export type PricingUnit = (typeof PRICING_UNITS)[number];

// ── Catalog ────────────────────────────────────────────────────────────────

export const serviceInputSchema = z.object({
  code: codeSchema,
  name: z.string().trim().min(2).max(80),
  description: optionalText(255),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(9999).default(0),
});
export type ServiceInput = z.input<typeof serviceInputSchema>;
export const serviceUpdateSchema = serviceInputSchema.partial();

export const linenCategoryInputSchema = z.object({
  code: codeSchema,
  name: z.string().trim().min(2).max(80),
  defaultUnit: z.enum(PRICING_UNITS).default('PIECE'),
  standardWeightKg: weightSchema.nullable().optional(),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(9999).default(0),
});
export type LinenCategoryInput = z.input<typeof linenCategoryInputSchema>;
export const linenCategoryUpdateSchema = linenCategoryInputSchema.partial();

export const priceListInputSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    currency: currencySchema.default('TZS'),
    customerId: z.string().min(1).nullable().optional(),
    isDefault: z.boolean().default(false),
    isActive: z.boolean().default(true),
    validFrom: dateOnlySchema.nullable().optional(),
    validTo: dateOnlySchema.nullable().optional(),
    notes: optionalText(500),
  })
  .refine((v) => !(v.isDefault && v.customerId), {
    message: 'A customer price list cannot be the default list',
    path: ['isDefault'],
  })
  .refine((v) => !v.validFrom || !v.validTo || v.validFrom <= v.validTo, {
    message: 'Must be on or after the start date',
    path: ['validTo'],
  });
export type PriceListInput = z.input<typeof priceListInputSchema>;
export const priceListUpdateSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  isDefault: z.boolean().optional(),
  isActive: z.boolean().optional(),
  validFrom: dateOnlySchema.nullable().optional(),
  validTo: dateOnlySchema.nullable().optional(),
  notes: optionalText(500),
});
export type PriceListUpdateInput = z.input<typeof priceListUpdateSchema>;

export const priceListItemsSchema = z.object({
  items: z
    .array(
      z.object({
        serviceId: z.string().min(1),
        linenCategoryId: z.string().min(1),
        unit: z.enum(PRICING_UNITS),
        unitPrice: moneySchema,
        expressSurchargePct: percentSchema.default('50'),
      }),
    )
    .max(2000)
    .refine(
      (items) =>
        new Set(items.map((i) => `${i.serviceId}:${i.linenCategoryId}`)).size === items.length,
      'Each service and linen category pair may appear only once',
    ),
});
export type PriceListItemsInput = z.input<typeof priceListItemsSchema>;

// ── Customers ──────────────────────────────────────────────────────────────

export const CUSTOMER_TYPES = [
  'HOTEL',
  'VILLA',
  'HOSPITAL',
  'RESTAURANT',
  'SPA',
  'TOUR_OPERATOR',
  'OTHER',
] as const;
export type CustomerType = (typeof CUSTOMER_TYPES)[number];

export const customerInputSchema = z.object({
  code: codeSchema,
  name: z.string().trim().min(2).max(160),
  type: z.enum(CUSTOMER_TYPES).default('HOTEL'),
  email: emailSchema.nullable().optional(),
  phone: tzPhoneSchema.nullable().optional(),
  tin: optionalText(32),
  vrn: optionalText(32),
  billingAddress: optionalText(255),
  city: optionalText(80),
  currency: currencySchema.default('TZS'),
  paymentTermsDays: z.number().int().min(0).max(365).default(30),
  creditLimit: moneySchema.nullable().optional(),
  notes: optionalText(1000),
  isActive: z.boolean().default(true),
});
export type CustomerInput = z.input<typeof customerInputSchema>;
export const customerUpdateSchema = customerInputSchema.partial();
export type CustomerUpdateInput = z.input<typeof customerUpdateSchema>;

export const locationInputSchema = z.object({
  name: z.string().trim().min(2).max(120),
  address: z.string().trim().min(3).max(255),
  city: optionalText(80),
  contactName: optionalText(120),
  phone: tzPhoneSchema.nullable().optional(),
  deliveryNotes: optionalText(500),
  isDefault: z.boolean().default(false),
  isActive: z.boolean().default(true),
});
export type LocationInput = z.input<typeof locationInputSchema>;
export const locationUpdateSchema = locationInputSchema.partial();

const contactFields = {
  name: z.string().trim().min(2).max(120),
  jobTitle: optionalText(80),
  email: emailSchema.nullable().optional(),
  phone: tzPhoneSchema.nullable().optional(),
  isPrimary: z.boolean(),
  receivesInvoices: z.boolean(),
  /** The contact agreed to receive service messages by SMS / WhatsApp (recorded by staff). */
  smsOptIn: z.boolean(),
  whatsappOptIn: z.boolean(),
  /** Language of messages to this contact; null = the workspace's language. */
  locale: z.enum(['en', 'sw']).nullable().optional(),
};
export const contactInputSchema = z.object({
  ...contactFields,
  isPrimary: z.boolean().default(false),
  receivesInvoices: z.boolean().default(false),
  smsOptIn: z.boolean().default(false),
  whatsappOptIn: z.boolean().default(false),
});
export type ContactInput = z.input<typeof contactInputSchema>;
/** Partial update without defaults, so a field that is not sent is left unchanged. */
export const contactUpdateSchema = z.object(contactFields).partial();

export const CONTRACT_STATUSES = ['DRAFT', 'ACTIVE', 'EXPIRED', 'TERMINATED'] as const;
export type ContractStatus = (typeof CONTRACT_STATUSES)[number];

const contractFields = {
  reference: z.string().trim().min(2).max(40),
  title: z.string().trim().min(2).max(160),
  startDate: dateOnlySchema,
  endDate: dateOnlySchema.nullable().optional(),
  turnaroundHours: z.number().int().min(1).max(720).default(48),
  maxLossRatePct: percentSchema.default('0.5'),
  minimumMonthlyValue: moneySchema.nullable().optional(),
  priceListId: z.string().min(1).nullable().optional(),
  notes: optionalText(2000),
};
export const contractInputSchema = z
  .object(contractFields)
  .refine((v) => !v.endDate || v.endDate >= v.startDate, {
    message: 'Must be on or after the start date',
    path: ['endDate'],
  });
export type ContractInput = z.input<typeof contractInputSchema>;
export const contractUpdateSchema = z.object(contractFields).partial();
export type ContractUpdateInput = z.input<typeof contractUpdateSchema>;
export const contractStatusSchema = z.object({
  status: z.enum(['ACTIVE', 'TERMINATED']),
});

// ── Orders ─────────────────────────────────────────────────────────────────

const orderItemInput = z.object({
  serviceId: z.string().min(1),
  linenCategoryId: z.string().min(1),
  qtyExpected: z.number().int().min(1, 'Must be at least 1').max(100000),
  weightKg: weightSchema.nullable().optional(),
  notes: optionalText(255),
});
export type OrderItemInput = z.input<typeof orderItemInput>;

export const orderCreateSchema = z.object({
  customerId: z.string().min(1, 'Select a customer'),
  branchId: z.string().min(1, 'Select a branch'),
  locationId: z.string().min(1).nullable().optional(),
  /**
   * SCHEDULED_COLLECTION: the laundry will collect the linen. RECEIVED: the linen was dropped off
   * and counted at the counter (the declared quantities become the received counts).
   */
  initialStatus: z.enum(['SCHEDULED_COLLECTION', 'RECEIVED']).default('SCHEDULED_COLLECTION'),
  priority: z.enum(ORDER_PRIORITIES).default('NORMAL'),
  isExpress: z.boolean().default(false),
  collectionDate: dateTimeSchema.nullable().optional(),
  dueAt: dateTimeSchema.nullable().optional(),
  customerReference: optionalText(60),
  notes: optionalText(1000),
  items: z.array(orderItemInput).min(1, 'Add at least one item').max(100),
});
export type OrderCreateInput = z.input<typeof orderCreateSchema>;

export const orderUpdateSchema = z.object({
  version: z.number().int().min(1),
  locationId: z.string().min(1).nullable().optional(),
  priority: z.enum(ORDER_PRIORITIES).optional(),
  isExpress: z.boolean().optional(),
  collectionDate: dateTimeSchema.nullable().optional(),
  dueAt: dateTimeSchema.nullable().optional(),
  customerReference: optionalText(60),
  notes: optionalText(1000),
});
export type OrderUpdateInput = z.input<typeof orderUpdateSchema>;

export const orderItemsReplaceSchema = z.object({
  version: z.number().int().min(1),
  items: z
    .array(orderItemInput.extend({ id: z.string().min(1).optional() }))
    .min(1, 'Add at least one item')
    .max(100),
});
export type OrderItemsReplaceInput = z.input<typeof orderItemsReplaceSchema>;

const countEntry = z.object({
  itemId: z.string().min(1),
  quantity: z.number().int().min(0).max(100000),
});
const weightEntry = z.object({ itemId: z.string().min(1), weightKg: weightSchema });

export const orderTransitionSchema = z
  .object({
    to: z.enum(ORDER_STATUSES),
    /** Optimistic lock: the order's version when the user saw it. */
    version: z.number().int().min(1).optional(),
    /**
     * Alternative to `version` for actions captured offline: the move applies only if the order
     * is still in this status (other changes in between, such as counts, do not block it).
     */
    fromStatus: z.enum(ORDER_STATUSES).optional(),
    note: optionalText(500),
    /** Required when the target status needs a count (collection, receipt, delivery). */
    counts: z.array(countEntry).max(100).optional(),
    /** Optional weights recorded on receipt (required before invoicing per-kg items). */
    weights: z.array(weightEntry).max(100).optional(),
  })
  .refine((v) => (v.version === undefined) !== (v.fromStatus === undefined), {
    message: 'Send either the order version or the status it is moving from',
    path: ['version'],
  });
export type OrderTransitionInput = z.input<typeof orderTransitionSchema>;

export const orderHoldSchema = z.object({
  version: z.number().int().min(1),
  reason: z.string().trim().min(3).max(500),
});
export const orderResumeSchema = z.object({ version: z.number().int().min(1) });
export const orderCancelSchema = z.object({
  version: z.number().int().min(1),
  reason: z.string().trim().min(3).max(255),
});

export const countCorrectionSchema = z.object({
  version: z.number().int().min(1),
  checkpoint: z.enum(COUNT_CHECKPOINTS),
  counts: z.array(countEntry).min(1).max(100),
  weights: z.array(weightEntry).max(100).optional(),
  reason: z.string().trim().min(3).max(500),
});
export type CountCorrectionInput = z.input<typeof countCorrectionSchema>;

export const DISCREPANCY_TYPES = ['SHORTAGE', 'EXCESS', 'DAMAGED', 'STAINED', 'LOST'] as const;
export type DiscrepancyType = (typeof DISCREPANCY_TYPES)[number];
export const DISCREPANCY_STATUSES = ['OPEN', 'RESOLVED', 'WRITTEN_OFF'] as const;
export type DiscrepancyStatus = (typeof DISCREPANCY_STATUSES)[number];

export const discrepancyCreateSchema = z.object({
  orderItemId: z.string().min(1),
  type: z.enum(['DAMAGED', 'STAINED', 'LOST']),
  quantity: z.number().int().min(1).max(100000),
  note: optionalText(500),
});
export type DiscrepancyCreateInput = z.input<typeof discrepancyCreateSchema>;
export const discrepancyResolveSchema = z.object({
  status: z.enum(['RESOLVED', 'WRITTEN_OFF']),
  resolution: z.string().trim().min(3).max(500),
});
export type DiscrepancyResolveInput = z.input<typeof discrepancyResolveSchema>;

// ── Logistics ──────────────────────────────────────────────────────────────

export const vehicleInputSchema = z.object({
  registration: z
    .string()
    .trim()
    .toUpperCase()
    .min(2)
    .max(20)
    .regex(/^[A-Z0-9 -]+$/, 'Use letters, numbers, spaces and hyphens'),
  description: optionalText(120),
  capacityKg: weightSchema.nullable().optional(),
  isActive: z.boolean().default(true),
});
export type VehicleInput = z.input<typeof vehicleInputSchema>;
export const vehicleUpdateSchema = vehicleInputSchema.partial();

export const STOP_TYPES = ['COLLECTION', 'DELIVERY'] as const;
export type StopType = (typeof STOP_TYPES)[number];
export const RUN_STATUSES = ['PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];
export const STOP_STATUSES = ['PENDING', 'COMPLETED', 'FAILED'] as const;
export type StopStatus = (typeof STOP_STATUSES)[number];

export const runCreateSchema = z.object({
  branchId: z.string().min(1, 'Select a branch'),
  scheduledDate: dateOnlySchema,
  driverId: z.string().min(1, 'Select a driver'),
  vehicleId: z.string().min(1).nullable().optional(),
  notes: optionalText(500),
  stops: z
    .array(z.object({ orderId: z.string().min(1), type: z.enum(STOP_TYPES) }))
    .min(1, 'Add at least one stop')
    .max(60),
});
export type RunCreateInput = z.input<typeof runCreateSchema>;

export const stopCompleteSchema = z
  .object({
    outcome: z.enum(['COMPLETED', 'FAILED']),
    recipientName: optionalText(120),
    failureReason: optionalText(255),
    notes: optionalText(500),
    counts: z.array(countEntry).max(100).optional(),
    /** Delivery stops: part of the linen stays behind and will follow on another run. */
    partialDelivery: z.boolean().default(false),
    /** Signature of the person receiving (delivery) or handing over (collection) the linen. */
    signature: signatureDataUrlSchema.optional(),
    /** Photos of the hand-over (bags at the door, damage noticed …). */
    photos: z.array(stopPhotoDataUrlSchema).max(MAX_STOP_PHOTOS).optional(),
    /** When the driver recorded it on the device (offline captures sync later). */
    capturedAt: dateTimeSchema.optional(),
  })
  .refine((v) => v.outcome !== 'FAILED' || !!v.failureReason, {
    message: 'Say why the stop failed',
    path: ['failureReason'],
  });
export type StopCompleteInput = z.input<typeof stopCompleteSchema>;

export const runUpdateSchema = z.object({
  scheduledDate: dateOnlySchema.optional(),
  driverId: z.string().min(1).optional(),
  vehicleId: z.string().min(1).nullable().optional(),
  notes: optionalText(500),
});
export type RunUpdateInput = z.input<typeof runUpdateSchema>;

// ── Invoicing ──────────────────────────────────────────────────────────────

/** CREDITED: settled entirely by credit notes, with nothing paid. */
export const INVOICE_STATUSES = [
  'DRAFT',
  'ISSUED',
  'PARTIALLY_PAID',
  'PAID',
  'CREDITED',
  'VOID',
] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];
export const PAYMENT_METHODS = ['CASH', 'BANK_TRANSFER', 'MOBILE_MONEY', 'CHEQUE', 'CARD'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const invoiceCreateSchema = z.object({
  customerId: z.string().min(1, 'Select a customer'),
  orderIds: z.array(z.string().min(1)).min(1, 'Select at least one order').max(200),
  notes: optionalText(1000),
});
export type InvoiceCreateInput = z.input<typeof invoiceCreateSchema>;
export const invoiceUpdateSchema = z.object({ notes: optionalText(1000) });
export const invoiceIssueSchema = z.object({
  issueDate: dateOnlySchema.optional(),
});
export const voidSchema = z.object({ reason: z.string().trim().min(3).max(255) });

// ── Credit notes ───────────────────────────────────────────────────────────

export const CREDIT_NOTE_STATUSES = ['ISSUED', 'VOID'] as const;
export type CreditNoteStatus = (typeof CREDIT_NOTE_STATUSES)[number];

export const creditNoteLineSchema = z.object({
  description: z
    .string()
    .trim()
    .min(2, 'Must be at least 2 characters')
    .max(255, 'Must be at most 255 characters'),
  quantity: z
    .string()
    .trim()
    .regex(/^\d{1,8}(\.\d{1,3})?$/, 'Enter a quantity with up to 3 decimal places')
    .refine((v) => Number(v) > 0, 'Must be more than 0'),
  unit: z.enum(['pcs', 'kg']),
  unitPrice: positiveMoneySchema,
});
export type CreditNoteLineInput = z.input<typeof creditNoteLineSchema>;

/**
 * Issues a credit note against an issued invoice. The VAT rate is the invoice's; the total
 * (lines plus VAT) cannot exceed what is still owed on the invoice.
 */
export const creditNoteCreateSchema = z.object({
  issueDate: dateOnlySchema.optional(),
  reason: z
    .string()
    .trim()
    .min(3, 'Must be at least 3 characters')
    .max(255, 'Must be at most 255 characters'),
  lines: z.array(creditNoteLineSchema).min(1, 'Add at least one line').max(100),
});
export type CreditNoteCreateInput = z.input<typeof creditNoteCreateSchema>;

// ── Quotations ─────────────────────────────────────────────────────────────

/**
 * DRAFT can be changed or deleted; SENT has a number and is frozen; the customer then ACCEPTS or
 * DECLINES it, or the laundry CANCELS it. A sent quotation past its validity date is shown as
 * expired (it is not changed in the database) and can no longer be accepted.
 */
export const QUOTATION_STATUSES = ['DRAFT', 'SENT', 'ACCEPTED', 'DECLINED', 'CANCELLED'] as const;
export type QuotationStatus = (typeof QUOTATION_STATUSES)[number];
/** List filter: the stored statuses plus EXPIRED (sent and past its validity date). */
export const QUOTATION_FILTERS = [...QUOTATION_STATUSES, 'EXPIRED'] as const;

export const quotationLineSchema = z
  .object({
    /** A line priced for a service and linen type can become a price-list entry. */
    serviceId: z.string().min(1).max(40).nullable().optional(),
    linenCategoryId: z.string().min(1).max(40).nullable().optional(),
    description: z
      .string()
      .trim()
      .min(2, 'Must be at least 2 characters')
      .max(255, 'Must be at most 255 characters'),
    quantity: z
      .string()
      .trim()
      .regex(/^\d{1,8}(\.\d{1,3})?$/, 'Enter a quantity with up to 3 decimal places')
      .refine((v) => Number(v) > 0, 'Must be more than 0'),
    unit: z.enum(PRICING_UNITS),
    unitPrice: positiveMoneySchema,
  })
  .refine((l) => !!l.serviceId === !!l.linenCategoryId, {
    path: ['linenCategoryId'],
    message: 'Choose both a service and a linen type, or neither',
  });
export type QuotationLineInput = z.input<typeof quotationLineSchema>;

/** Creates or replaces a draft quotation. VAT follows the workspace setting at the time. */
export const quotationInputSchema = z
  .object({
    customerId: z.string().min(1, 'Select a customer').max(40),
    title: z
      .string()
      .trim()
      .min(3, 'Must be at least 3 characters')
      .max(160, 'Must be at most 160 characters'),
    currency: currencySchema.optional(),
    validUntil: dateOnlySchema,
    /** Terms and notes printed on the quotation. */
    notes: optionalText(2000),
    lines: z.array(quotationLineSchema).min(1, 'Add at least one line').max(100),
  })
  .superRefine((q, ctx) => {
    const seen = new Set<string>();
    q.lines.forEach((l, i) => {
      if (!l.serviceId || !l.linenCategoryId) return;
      const key = `${l.serviceId}:${l.linenCategoryId}`;
      if (seen.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['lines', i, 'linenCategoryId'],
          message: 'This service and linen type is already quoted on another line',
        });
      }
      seen.add(key);
    });
  });
export type QuotationInput = z.input<typeof quotationInputSchema>;

/** Staff record that the customer accepted (by email, phone, signed copy …). */
export const quotationAcceptSchema = z.object({ note: optionalText(255) });
export const quotationDeclineSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(3, 'Must be at least 3 characters')
    .max(255, 'Must be at most 255 characters'),
});

// ── Recurring invoices ─────────────────────────────────────────────────────

/**
 * A schedule bills a customer every period, in arrears: once a period has ended, a draft invoice
 * is made with the schedule's fixed charges and, if chosen, the customer's delivered orders not
 * yet invoiced. ACTIVE schedules run; PAUSED ones skip the periods that pass while paused; ENDED
 * is final.
 */
export const RECURRING_FREQUENCIES = ['WEEKLY', 'MONTHLY', 'QUARTERLY'] as const;
export type RecurringFrequency = (typeof RECURRING_FREQUENCIES)[number];
export const RECURRING_INVOICE_STATUSES = ['ACTIVE', 'PAUSED', 'ENDED'] as const;
export type RecurringInvoiceStatus = (typeof RECURRING_INVOICE_STATUSES)[number];
/** CREATED: a draft was made; ISSUED: it was issued too; SKIPPED: nothing to bill; FAILED. */
export const RECURRING_RUN_STATUSES = ['CREATED', 'ISSUED', 'SKIPPED', 'FAILED'] as const;
export type RecurringRunStatus = (typeof RECURRING_RUN_STATUSES)[number];
/** How far back a schedule may start, so a new one never bills years of periods at once. */
export const RECURRING_MAX_BACKDATE_DAYS = 92;

export const recurringInvoiceInputSchema = z
  .object({
    customerId: z.string().min(1, 'Select a customer').max(40),
    branchId: z.string().min(1, 'Select a branch').max(40),
    name: z
      .string()
      .trim()
      .min(3, 'Must be at least 3 characters')
      .max(120, 'Must be at most 120 characters'),
    frequency: z.enum(RECURRING_FREQUENCIES),
    /** First day of the first period billed. */
    startDate: dateOnlySchema,
    /** No period starting after this day is billed. */
    endDate: dateOnlySchema.nullable().optional(),
    /** Add the customer's delivered, not yet invoiced orders of the branch to each invoice. */
    includeOrders: z.boolean(),
    /** Issue each invoice at once instead of leaving a draft for review. */
    autoIssue: z.boolean(),
    notes: optionalText(1000),
    /** Fixed charges added every period (linen rental, a service fee …). */
    lines: z.array(creditNoteLineSchema).max(50),
  })
  .refine((r) => r.includeOrders || r.lines.length > 0, {
    path: ['lines'],
    message: 'Add a fixed charge or include delivered orders',
  })
  .refine((r) => !r.endDate || r.endDate >= r.startDate, {
    path: ['endDate'],
    message: 'The end date cannot be before the start date',
  });
export type RecurringInvoiceInput = z.input<typeof recurringInvoiceInputSchema>;

export const paymentCreateSchema = z
  .object({
    customerId: z.string().min(1, 'Select a customer'),
    amount: positiveMoneySchema,
    method: z.enum(PAYMENT_METHODS),
    reference: optionalText(80),
    receivedAt: dateTimeSchema,
    notes: optionalText(500),
    // Keys starting with "mm-" are reserved for payments recorded from mobile-money callbacks.
    idempotencyKey: z
      .string()
      .trim()
      .min(8)
      .max(64)
      .refine((v) => !/^mm-/i.test(v), 'This idempotency key is reserved'),
    allocations: z
      .array(z.object({ invoiceId: z.string().min(1), amount: positiveMoneySchema }))
      .max(100)
      .default([]),
  })
  .refine(
    (v) =>
      Math.round(v.allocations.reduce((s, a) => s + Number(a.amount) * 100, 0)) <=
      Math.round(Number(v.amount) * 100),
    { message: 'Allocations cannot exceed the payment amount', path: ['allocations'] },
  );
export type PaymentCreateInput = z.input<typeof paymentCreateSchema>;

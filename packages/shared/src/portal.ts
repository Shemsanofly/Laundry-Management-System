/**
 * Phase 4 — B2B customer portal, collection requests and complaints.
 * Request schemas validate in the API and drive the web forms; DTO schemas document responses.
 */
import { z } from 'zod';
import { emailSchema, passwordSchema, tzPhoneSchema } from './validation.js';
import { dateOnlySchema, orderCreateSchema } from './operations.js';
import { ORDER_PRIORITIES, ORDER_STATUSES } from './orders.js';

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

const ref = z.object({ id: z.string(), code: z.string(), name: z.string() });
const nameRef = z.object({ id: z.string(), name: z.string() });

// ── Enums ──────────────────────────────────────────────────────────────────

export const COLLECTION_WINDOWS = ['ANY', 'MORNING', 'AFTERNOON', 'EVENING'] as const;
export type CollectionWindow = (typeof COLLECTION_WINDOWS)[number];
export const COLLECTION_REQUEST_STATUSES = [
  'REQUESTED',
  'SCHEDULED',
  'DECLINED',
  'CANCELLED',
] as const;
export type CollectionRequestStatus = (typeof COLLECTION_REQUEST_STATUSES)[number];

export const COMPLAINT_CATEGORIES = [
  'MISSING_ITEMS',
  'DAMAGED_ITEMS',
  'QUALITY',
  'LATE_SERVICE',
  'BILLING',
  'STAFF_CONDUCT',
  'OTHER',
] as const;
export type ComplaintCategory = (typeof COMPLAINT_CATEGORIES)[number];
export const COMPLAINT_STATUSES = ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'] as const;
export type ComplaintStatus = (typeof COMPLAINT_STATUSES)[number];
/** Complaints the laundry still has to act on. */
export const OPEN_COMPLAINT_STATUSES: readonly ComplaintStatus[] = ['OPEN', 'IN_PROGRESS'];
export const DELIVERY_CONFIRMATIONS = ['CONFIRMED', 'DISPUTED'] as const;
export type DeliveryConfirmation = (typeof DELIVERY_CONFIRMATIONS)[number];

/** Order statuses a customer can confirm or dispute. */
export const CONFIRMABLE_STATUSES = ['DELIVERED', 'PARTIALLY_DELIVERED', 'COMPLETED'] as const;

// ── Collection requests ────────────────────────────────────────────────────

export const collectionRequestCreateSchema = z.object({
  locationId: z.string().min(1).nullable().optional(),
  requestedDate: dateOnlySchema,
  timeWindow: z.enum(COLLECTION_WINDOWS).default('ANY'),
  isExpress: z.boolean().default(false),
  notes: optionalText(1000),
  /** Estimated pieces per linen category; the real counts are taken at collection. */
  lines: z
    .array(
      z.object({
        linenCategoryId: z.string().min(1),
        quantity: z.number().int().min(1, 'Must be at least 1').max(100000),
      }),
    )
    .max(50)
    .default([]),
});
export type CollectionRequestCreateInput = z.input<typeof collectionRequestCreateSchema>;

/** Staff: schedule a request by creating its order (the customer and location come from it). */
export const collectionRequestScheduleSchema = orderCreateSchema
  .omit({ customerId: true, initialStatus: true })
  .extend({ version: z.number().int().min(1) });
export type CollectionRequestScheduleInput = z.input<typeof collectionRequestScheduleSchema>;

export const collectionRequestDeclineSchema = z.object({
  version: z.number().int().min(1),
  reason: z.string().trim().min(3, 'Say why the request is declined').max(255),
});
export type CollectionRequestDeclineInput = z.input<typeof collectionRequestDeclineSchema>;

export const collectionRequestDto = z.object({
  id: z.string(),
  requestNumber: z.string(),
  customer: ref,
  location: z.object({ id: z.string(), name: z.string(), address: z.string() }).nullable(),
  requestedDate: z.string(),
  timeWindow: z.enum(COLLECTION_WINDOWS),
  isExpress: z.boolean(),
  notes: z.string().nullable(),
  status: z.enum(COLLECTION_REQUEST_STATUSES),
  declineReason: z.string().nullable(),
  order: z
    .object({
      id: z.string(),
      orderNumber: z.string(),
      status: z.enum(ORDER_STATUSES),
      collectionDate: z.string().nullable(),
    })
    .nullable(),
  lines: z.array(
    z.object({
      linenCategory: ref,
      quantity: z.number().int(),
    }),
  ),
  estimatedPieces: z.number().int(),
  requestedBy: nameRef.nullable(),
  handledBy: nameRef.nullable(),
  handledAt: z.string().nullable(),
  version: z.number().int(),
  createdAt: z.string(),
});
export type CollectionRequestDto = z.infer<typeof collectionRequestDto>;

// ── Complaints ─────────────────────────────────────────────────────────────

export const portalComplaintCreateSchema = z.object({
  category: z.enum(COMPLAINT_CATEGORIES),
  subject: z.string().trim().min(3, 'Must be at least 3 characters').max(160),
  description: z.string().trim().min(10, 'Describe the problem in a few words').max(2000),
  orderId: z.string().min(1).nullable().optional(),
  invoiceId: z.string().min(1).nullable().optional(),
});
export type PortalComplaintCreateInput = z.input<typeof portalComplaintCreateSchema>;

/** Staff: record a complaint received by phone, email or in person. */
export const complaintCreateSchema = portalComplaintCreateSchema.extend({
  customerId: z.string().min(1, 'Select a customer'),
  priority: z.enum(ORDER_PRIORITIES).default('NORMAL'),
  assignedToId: z.string().min(1).nullable().optional(),
});
export type ComplaintCreateInput = z.input<typeof complaintCreateSchema>;

export const complaintUpdateSchema = z.object({
  version: z.number().int().min(1),
  status: z.enum(['OPEN', 'IN_PROGRESS']).optional(),
  priority: z.enum(ORDER_PRIORITIES).optional(),
  assignedToId: z.string().min(1).nullable().optional(),
});
export type ComplaintUpdateInput = z.input<typeof complaintUpdateSchema>;

export const complaintMessageSchema = z.object({
  body: z.string().trim().min(1, 'Write a message').max(2000),
  /** Staff only: a note the customer never sees. */
  isInternal: z.boolean().default(false),
});
export type ComplaintMessageInput = z.input<typeof complaintMessageSchema>;
export const portalComplaintMessageSchema = complaintMessageSchema.omit({ isInternal: true });

export const complaintResolveSchema = z.object({
  version: z.number().int().min(1),
  resolution: z.string().trim().min(3, 'Describe how it was resolved').max(1000),
});
export type ComplaintResolveInput = z.input<typeof complaintResolveSchema>;
export const complaintVersionSchema = z.object({ version: z.number().int().min(1) });

export const complaintSummaryDto = z.object({
  id: z.string(),
  complaintNumber: z.string(),
  customer: ref,
  order: z.object({ id: z.string(), orderNumber: z.string() }).nullable(),
  invoice: z.object({ id: z.string(), invoiceNumber: z.string().nullable() }).nullable(),
  category: z.enum(COMPLAINT_CATEGORIES),
  subject: z.string(),
  status: z.enum(COMPLAINT_STATUSES),
  priority: z.enum(ORDER_PRIORITIES),
  source: z.enum(['PORTAL', 'STAFF']),
  assignedTo: nameRef.nullable(),
  messageCount: z.number().int(),
  lastActivityAt: z.string(),
  createdAt: z.string(),
});
export type ComplaintSummaryDto = z.infer<typeof complaintSummaryDto>;

export const complaintMessageDto = z.object({
  id: z.string(),
  body: z.string(),
  fromCustomer: z.boolean(),
  isInternal: z.boolean(),
  /** Staff see names; the portal sees "you" or the laundry's name. */
  author: nameRef.nullable(),
  createdAt: z.string(),
});
export type ComplaintMessageDto = z.infer<typeof complaintMessageDto>;

export const complaintDetailDto = complaintSummaryDto.extend({
  description: z.string(),
  raisedBy: nameRef.nullable(),
  resolution: z.string().nullable(),
  resolvedBy: nameRef.nullable(),
  resolvedAt: z.string().nullable(),
  closedAt: z.string().nullable(),
  version: z.number().int(),
  messages: z.array(complaintMessageDto),
});
export type ComplaintDetailDto = z.infer<typeof complaintDetailDto>;

// ── Portal accounts (managed by staff from the customer profile) ───────────

export const portalUserCreateSchema = z.object({
  name: z.string().trim().min(2, 'Must be at least 2 characters').max(120),
  email: emailSchema,
  phone: tzPhoneSchema.nullable().optional(),
  jobTitle: optionalText(80),
  password: passwordSchema,
  locale: z.enum(['en', 'sw']).default('en'),
  /** A customer-portal role; defaults to the workspace's "B2B Customer" role. */
  roleId: z.string().min(1).optional(),
});
export type PortalUserCreateInput = z.input<typeof portalUserCreateSchema>;

export const portalUserUpdateSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  phone: tzPhoneSchema.nullable().optional(),
  jobTitle: optionalText(80),
  status: z.enum(['ACTIVE', 'DISABLED']).optional(),
  roleId: z.string().min(1).optional(),
});
export type PortalUserUpdateInput = z.input<typeof portalUserUpdateSchema>;
export const portalUserPasswordSchema = z.object({ password: passwordSchema });

export const portalUserDto = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  phone: z.string().nullable(),
  jobTitle: z.string().nullable(),
  status: z.enum(['ACTIVE', 'INVITED', 'DISABLED']),
  locale: z.string(),
  role: nameRef,
  lastLoginAt: z.string().nullable(),
  createdAt: z.string(),
});
export type PortalUserDto = z.infer<typeof portalUserDto>;

// ── Portal ─────────────────────────────────────────────────────────────────

export const deliveryConfirmSchema = z
  .object({
    confirmation: z.enum(DELIVERY_CONFIRMATIONS),
    note: optionalText(500),
  })
  .refine((v) => v.confirmation !== 'DISPUTED' || !!v.note, {
    message: 'Tell us what is wrong with the delivery',
    path: ['note'],
  });
export type DeliveryConfirmInput = z.input<typeof deliveryConfirmSchema>;

export const portalMonthSchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use the format YYYY-MM');

export const portalAccountDto = z.object({
  customer: z.object({
    id: z.string(),
    code: z.string(),
    name: z.string(),
    currency: z.string(),
    paymentTermsDays: z.number().int(),
  }),
  locations: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      address: z.string(),
      city: z.string().nullable(),
      isDefault: z.boolean(),
    }),
  ),
  linenCategories: z.array(ref),
});
export type PortalAccountDto = z.infer<typeof portalAccountDto>;

export const portalOrderSummaryDto = z.object({
  id: z.string(),
  orderNumber: z.string(),
  status: z.enum(ORDER_STATUSES),
  location: nameRef.nullable(),
  isExpress: z.boolean(),
  collectionDate: z.string().nullable(),
  dueAt: z.string().nullable(),
  deliveredAt: z.string().nullable(),
  pieces: z.number().int(),
  customerReference: z.string().nullable(),
  customerConfirmation: z.enum(DELIVERY_CONFIRMATIONS).nullable(),
  openIssues: z.number().int(),
  createdAt: z.string(),
});
export type PortalOrderSummaryDto = z.infer<typeof portalOrderSummaryDto>;

export const portalDeliveryDto = z.object({
  stopId: z.string(),
  order: z.object({ id: z.string(), orderNumber: z.string() }),
  runNumber: z.string(),
  completedAt: z.string().nullable(),
  recipientName: z.string().nullable(),
  signedAt: z.string().nullable(),
  /** Short-lived signed link to the signature image, when one was captured. */
  signatureUrl: z.string().nullable(),
  partial: z.boolean(),
  pieces: z.number().int(),
});
export type PortalDeliveryDto = z.infer<typeof portalDeliveryDto>;

export const portalIssueDto = z.object({
  id: z.string(),
  order: z.object({ id: z.string(), orderNumber: z.string() }),
  item: z.string().nullable(),
  type: z.string(),
  quantity: z.number().int(),
  status: z.string(),
  note: z.string().nullable(),
  resolution: z.string().nullable(),
  createdAt: z.string(),
  resolvedAt: z.string().nullable(),
});
export type PortalIssueDto = z.infer<typeof portalIssueDto>;

export const portalOrderDetailDto = portalOrderSummaryDto.extend({
  receivedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  notes: z.string().nullable(),
  customerConfirmedAt: z.string().nullable(),
  customerConfirmationNote: z.string().nullable(),
  canConfirm: z.boolean(),
  items: z.array(
    z.object({
      id: z.string(),
      linenCategory: z.string(),
      service: z.string(),
      unit: z.enum(['PIECE', 'KG']),
      qtyExpected: z.number().int(),
      qtyCollected: z.number().int().nullable(),
      qtyReceived: z.number().int().nullable(),
      qtyDelivered: z.number().int().nullable(),
      weightKg: z.string().nullable(),
    }),
  ),
  timeline: z.array(z.object({ status: z.enum(ORDER_STATUSES), at: z.string() })),
  issues: z.array(portalIssueDto),
  deliveries: z.array(portalDeliveryDto),
  invoice: z.object({ id: z.string(), invoiceNumber: z.string().nullable() }).nullable(),
});
export type PortalOrderDetailDto = z.infer<typeof portalOrderDetailDto>;

export const portalInvoiceDto = z.object({
  id: z.string(),
  invoiceNumber: z.string().nullable(),
  status: z.string(),
  currency: z.string(),
  issueDate: z.string().nullable(),
  dueDate: z.string().nullable(),
  total: z.string(),
  amountPaid: z.string(),
  amountCredited: z.string(),
  balance: z.string(),
  isOverdue: z.boolean(),
});
export type PortalInvoiceDto = z.infer<typeof portalInvoiceDto>;

export const portalCreditNoteDto = z.object({
  id: z.string(),
  creditNoteNumber: z.string(),
  status: z.string(),
  invoiceId: z.string(),
  invoiceNumber: z.string().nullable(),
  currency: z.string(),
  issueDate: z.string(),
  reason: z.string(),
  total: z.string(),
});
export type PortalCreditNoteDto = z.infer<typeof portalCreditNoteDto>;

export const portalPaymentDto = z.object({
  id: z.string(),
  receiptNumber: z.string(),
  receivedAt: z.string(),
  method: z.string(),
  reference: z.string().nullable(),
  amount: z.string(),
  currency: z.string(),
  status: z.string(),
});
export type PortalPaymentDto = z.infer<typeof portalPaymentDto>;

export const portalBalanceDto = z.object({
  currency: z.string(),
  outstanding: z.string(),
  overdue: z.string(),
  unapplied: z.string(),
  aging: z.object({
    current: z.string(),
    days1to30: z.string(),
    days31to60: z.string(),
    days61to90: z.string(),
    over90: z.string(),
  }),
  openInvoices: z.number().int(),
});
export type PortalBalanceDto = z.infer<typeof portalBalanceDto>;

export const portalOverviewDto = z.object({
  activeOrders: z.number().int(),
  readyForDelivery: z.number().int(),
  awaitingConfirmation: z.number().int(),
  openIssues: z.number().int(),
  openComplaints: z.number().int(),
  pendingRequests: z.number().int(),
  balance: portalBalanceDto.nullable(),
  upcomingCollections: z.array(
    z.object({
      kind: z.enum(['ORDER', 'REQUEST']),
      id: z.string(),
      number: z.string(),
      date: z.string().nullable(),
      status: z.string(),
    }),
  ),
  recentDeliveries: z.array(portalDeliveryDto),
  activeOrderList: z.array(portalOrderSummaryDto),
});
export type PortalOverviewDto = z.infer<typeof portalOverviewDto>;

export const portalAgreementDto = z.object({
  id: z.string(),
  reference: z.string(),
  title: z.string(),
  status: z.string(),
  startDate: z.string(),
  endDate: z.string().nullable(),
  turnaroundHours: z.number().int(),
  maxLossRatePct: z.string(),
  minimumMonthlyValue: z.string().nullable(),
  notes: z.string().nullable(),
  priceList: z
    .object({
      id: z.string(),
      name: z.string(),
      currency: z.string(),
      items: z.array(
        z.object({
          service: z.string(),
          linenCategory: z.string(),
          unit: z.enum(['PIECE', 'KG']),
          unitPrice: z.string(),
          expressSurchargePct: z.string(),
        }),
      ),
    })
    .nullable(),
});
export type PortalAgreementDto = z.infer<typeof portalAgreementDto>;

export const portalMonthlyReportDto = z.object({
  month: z.string(),
  customer: z.object({ code: z.string(), name: z.string() }),
  orders: z.number().int(),
  ordersDelivered: z.number().int(),
  piecesCollected: z.number().int(),
  piecesDelivered: z.number().int(),
  weightKg: z.string(),
  discrepancies: z.array(z.object({ type: z.string(), quantity: z.number().int() })),
  lostOrDamagedPieces: z.number().int(),
  /** Lost and damaged pieces as a % of pieces collected; null without collections. */
  lossRatePct: z.string().nullable(),
  contractMaxLossRatePct: z.string().nullable(),
  /** Delivered on or before the due time, as a % of delivered orders. */
  onTimeRatePct: z.string().nullable(),
  contractTurnaroundHours: z.number().int().nullable(),
  complaints: z.number().int(),
  billing: z
    .object({
      currency: z.string(),
      invoiced: z.string(),
      paid: z.string(),
      invoices: z.number().int(),
    })
    .nullable(),
});
export type PortalMonthlyReportDto = z.infer<typeof portalMonthlyReportDto>;

export const portalQuotationDto = z.object({
  id: z.string(),
  quotationNumber: z.string(),
  status: z.enum(['SENT', 'ACCEPTED', 'DECLINED', 'CANCELLED']),
  expired: z.boolean(),
  title: z.string(),
  currency: z.string(),
  issueDate: z.string(),
  validUntil: z.string(),
  subtotal: z.string(),
  vatRatePct: z.string(),
  taxTotal: z.string(),
  total: z.string(),
  notes: z.string().nullable(),
  respondedAt: z.string().nullable(),
  responseNote: z.string().nullable(),
  lines: z.array(
    z.object({
      description: z.string(),
      quantity: z.string(),
      unit: z.enum(['PIECE', 'KG']),
      unitPrice: z.string(),
      amount: z.string(),
    }),
  ),
});
export type PortalQuotationDto = z.infer<typeof portalQuotationDto>;

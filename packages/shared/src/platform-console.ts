/**
 * Platform console contracts (Phase 5, spec section O): what LinenFlow's own operators send to and
 * receive from /api/platform/v1, plus the workspace side of support requests (/api/v1/support).
 * Money is a decimal string; dates are ISO strings.
 */
import { z } from 'zod';
import { moneySchema } from './operations.js';
import {
  PLATFORM_FLAG_KEYS,
  PLATFORM_ROLES,
  platformOperatorCreateSchema,
  TENANT_FEATURES,
  planFeaturesSchema,
  type FeatureSet,
  type PlatformFlag,
  type PlatformRole,
  type SubscriptionAccess,
  type SubscriptionStatus,
  type TenantFeature,
} from './platform.js';
import type { TenantStatus } from './api-types.js';
import { emailSchema, slugSchema } from './validation.js';

// ─── Enumerations ────────────────────────────────────────────────────────────

export const TENANT_STATUSES = [
  'TRIAL',
  'ACTIVE',
  'SUSPENDED',
  'CANCELLED',
] as const satisfies readonly TenantStatus[];

export const SUBSCRIPTION_ACCESS_LEVELS = ['trial', 'active', 'grace', 'inactive'] as const;

export const SUBSCRIPTION_PAYMENT_METHODS = [
  'BANK_TRANSFER',
  'MOBILE_MONEY',
  'CARD',
  'CASH',
  'OTHER',
] as const;
export type SubscriptionPaymentMethod = (typeof SUBSCRIPTION_PAYMENT_METHODS)[number];

export const SUPPORT_TICKET_STATUSES = [
  'OPEN',
  'IN_PROGRESS',
  'WAITING_ON_CUSTOMER',
  'RESOLVED',
  'CLOSED',
] as const;
export type SupportTicketStatus = (typeof SUPPORT_TICKET_STATUSES)[number];
export const SUPPORT_CATEGORIES = [
  'QUESTION',
  'PROBLEM',
  'BILLING',
  'FEATURE_REQUEST',
  'ACCOUNT',
] as const;
export type SupportCategory = (typeof SUPPORT_CATEGORIES)[number];
export const SUPPORT_PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'URGENT'] as const;
export type SupportPriority = (typeof SUPPORT_PRIORITIES)[number];
/** Statuses in which a request still needs attention. */
export const SUPPORT_OPEN_STATUSES: readonly SupportTicketStatus[] = [
  'OPEN',
  'IN_PROGRESS',
  'WAITING_ON_CUSTOMER',
];

/** Days before the end of a trial when the workspace's owners are reminded. */
export const TRIAL_ENDING_NOTICE_DAYS = 3;

// ─── Shared field schemas ────────────────────────────────────────────────────

/** A reason an operator gives for a privileged change; stored in the audit log. */
export const operatorReasonSchema = z
  .string()
  .trim()
  .min(3, 'Must be at least 3 characters')
  .max(255, 'Must be at most 255 characters');

export const currencyCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, 'Use a three-letter currency code, e.g. USD');

const versionSchema = z.number().int().min(1);
const isoDateTime = z.iso.datetime({ offset: true });

// ─── Workspaces (tenants) ────────────────────────────────────────────────────

export const platformOnboardSchema = z
  .object({
    name: z.string().trim().min(2, 'Must be at least 2 characters').max(120),
    slug: slugSchema,
    planCode: z.string().trim().min(1, 'Choose a plan').max(40),
    /** TRIAL: a free trial of `trialDays`; ACTIVE: a paid first period of `periodMonths`. */
    start: z.enum(['TRIAL', 'ACTIVE']),
    trialDays: z.number().int().min(1).max(90).optional(),
    periodMonths: z.number().int().min(1).max(24).optional(),
    owner: z.object({
      name: z.string().trim().min(2, 'Must be at least 2 characters').max(120),
      email: emailSchema,
      phone: z
        .string()
        .trim()
        .max(20)
        .regex(/^\+?[0-9 ]{7,20}$/, 'Enter a valid phone number')
        .optional()
        .or(z.literal('').transform(() => undefined)),
    }),
  })
  .superRefine((v, ctx) => {
    if (v.start === 'TRIAL' && !v.trialDays)
      ctx.addIssue({ code: 'custom', path: ['trialDays'], message: 'Enter the trial length' });
    if (v.start === 'ACTIVE' && !v.periodMonths)
      ctx.addIssue({ code: 'custom', path: ['periodMonths'], message: 'Enter the first period' });
  });
export type PlatformOnboardInput = z.input<typeof platformOnboardSchema>;

export const tenantStatusChangeSchema = z.object({ reason: operatorReasonSchema });
export type TenantStatusChangeInput = z.infer<typeof tenantStatusChangeSchema>;

const limitOverride = z.number().int().min(0).max(100_000).nullable();
export const tenantLimitsSchema = z.object({
  /** null = use the plan's limit. */
  maxUsersOverride: limitOverride,
  maxBranchesOverride: limitOverride,
  reason: operatorReasonSchema,
});
export type TenantLimitsInput = z.infer<typeof tenantLimitsSchema>;

export const tenantFeatureOverrideSchema = z.object({
  /** true / false overrides the plan; null removes the override. */
  enabled: z.boolean().nullable(),
  reason: operatorReasonSchema,
});
export type TenantFeatureOverrideInput = z.infer<typeof tenantFeatureOverrideSchema>;

export interface PlatformTenantRow {
  id: string;
  name: string;
  slug: string;
  status: TenantStatus;
  createdAt: string;
  plan: { id: string; code: string; name: string } | null;
  subscription: { status: SubscriptionStatus; access: SubscriptionAccess } | null;
  users: number;
  branches: number;
  /** Newest use of a workspace session; null when nobody has signed in. */
  lastActivityAt: string | null;
}

export interface PlatformSubscriptionDto {
  id: string;
  status: SubscriptionStatus;
  access: SubscriptionAccess;
  plan: { id: string; code: string; name: string; monthlyPrice: string; currency: string };
  trialEndsAt: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  pastDueAt: string | null;
  cancelledAt: string | null;
  notes: string | null;
  version: number;
  createdAt: string;
}

export interface PlatformPaymentDto {
  id: string;
  subscriptionId: string;
  plan: { id: string; code: string; name: string };
  amount: string;
  currency: string;
  method: SubscriptionPaymentMethod;
  reference: string | null;
  paidAt: string;
  periodStart: string;
  periodEnd: string;
  notes: string | null;
  recordedBy: { id: string; name: string } | null;
  voidedAt: string | null;
  voidedBy: { id: string; name: string } | null;
  voidReason: string | null;
  createdAt: string;
}

export interface PlatformFeatureOverrideDto {
  feature: TenantFeature;
  enabled: boolean;
  reason: string | null;
  setBy: { id: string; name: string } | null;
  updatedAt: string;
}

export interface PlatformTenantUsage {
  users: number;
  branches: number;
  customers: number;
  ordersLast30Days: number;
  /** Total size of uploaded files, in bytes. */
  storageBytes: number;
}

export interface PlatformAuditEntryDto {
  id: string;
  createdAt: string;
  action: string;
  actorType: 'USER' | 'PLATFORM_USER' | 'SYSTEM';
  actor: { id: string; name: string } | null;
  tenant: { id: string; name: string; slug: string } | null;
  entityType: string | null;
  entityId: string | null;
  changes: unknown;
  ip: string | null;
}

export interface PlatformTenantDetail {
  id: string;
  name: string;
  slug: string;
  legalName: string | null;
  email: string | null;
  phone: string | null;
  city: string | null;
  country: string;
  status: TenantStatus;
  statusReason: string | null;
  statusChangedAt: string | null;
  createdAt: string;
  owner: { id: string; name: string; email: string } | null;
  subscription: PlatformSubscriptionDto | null;
  subscriptionHistory: PlatformSubscriptionDto[];
  payments: PlatformPaymentDto[];
  limits: {
    plan: { maxUsers: number; maxBranches: number } | null;
    maxUsersOverride: number | null;
    maxBranchesOverride: number | null;
    effective: { maxUsers: number; maxBranches: number };
  };
  /** Features of the plan, then after overrides. */
  planFeatures: FeatureSet;
  features: FeatureSet;
  featureOverrides: PlatformFeatureOverrideDto[];
  usage: PlatformTenantUsage;
  lastActivityAt: string | null;
  recentAudit: PlatformAuditEntryDto[];
}

export interface PlatformOnboardResponse {
  tenant: { id: string; slug: string; name: string };
  owner: { id: string; name: string; email: string };
  /** True when the password-set link was emailed to the owner. */
  emailed: boolean;
  /**
   * The owner's password-set link, returned only when it could not be emailed (no SMTP). Shown
   * once: it is not stored anywhere readable and cannot be fetched again.
   */
  passwordSetUrl: string | null;
  passwordSetExpiresAt: string;
}

// ─── Subscriptions ───────────────────────────────────────────────────────────

export const subscriptionPlanChangeSchema = z.object({
  planCode: z.string().trim().min(1).max(40),
  version: versionSchema,
});
export type SubscriptionPlanChangeInput = z.infer<typeof subscriptionPlanChangeSchema>;

export const subscriptionExtendTrialSchema = z.object({
  days: z.number().int().min(1).max(90),
  version: versionSchema,
});
export type SubscriptionExtendTrialInput = z.infer<typeof subscriptionExtendTrialSchema>;

export const subscriptionPaymentSchema = z
  .object({
    amount: moneySchema.refine((v) => Number(v) > 0, 'Must be more than 0'),
    currency: currencyCodeSchema,
    method: z.enum(SUBSCRIPTION_PAYMENT_METHODS),
    reference: z.string().trim().max(80).optional().nullable(),
    paidAt: isoDateTime,
    periodStart: isoDateTime,
    periodEnd: isoDateTime,
    notes: z.string().trim().max(500).optional().nullable(),
    version: versionSchema,
  })
  .superRefine((v, ctx) => {
    const start = Date.parse(v.periodStart);
    const end = Date.parse(v.periodEnd);
    if (end <= start)
      ctx.addIssue({
        code: 'custom',
        path: ['periodEnd'],
        message: 'The period must end after it starts',
      });
    else if (end - start > 400 * 86_400_000)
      ctx.addIssue({
        code: 'custom',
        path: ['periodEnd'],
        message: 'A payment can cover at most 400 days',
      });
    if (Date.parse(v.paidAt) > Date.now() + 86_400_000)
      ctx.addIssue({
        code: 'custom',
        path: ['paidAt'],
        message: 'The payment date is in the future',
      });
  });
export type SubscriptionPaymentInput = z.input<typeof subscriptionPaymentSchema>;

export const subscriptionVoidPaymentSchema = z.object({
  reason: operatorReasonSchema,
  version: versionSchema,
});
export type SubscriptionVoidPaymentInput = z.infer<typeof subscriptionVoidPaymentSchema>;

export const subscriptionCancelSchema = z.object({
  reason: operatorReasonSchema,
  version: versionSchema,
});
export type SubscriptionCancelInput = z.infer<typeof subscriptionCancelSchema>;

// ─── Plans ───────────────────────────────────────────────────────────────────

const planFields = {
  name: z.string().trim().min(2, 'Must be at least 2 characters').max(80),
  description: z.string().trim().max(255).nullable().optional(),
  monthlyPrice: moneySchema,
  currency: currencyCodeSchema,
  maxUsers: z.number().int().min(1).max(100_000),
  maxBranches: z.number().int().min(1).max(10_000),
  features: planFeaturesSchema,
  isPublic: z.boolean(),
  isActive: z.boolean(),
  sortOrder: z.number().int().min(0).max(1000),
};
export const planCreateSchema = z.object({
  code: z
    .string()
    .trim()
    .toLowerCase()
    .min(2, 'Must be at least 2 characters')
    .max(40, 'Must be at most 40 characters')
    .regex(/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/, 'Use lowercase letters, numbers and hyphens only'),
  ...planFields,
});
export type PlanCreateInput = z.input<typeof planCreateSchema>;
/** The code of a plan never changes. */
export const planUpdateSchema = z.object(planFields).partial();
export type PlanUpdateInput = z.input<typeof planUpdateSchema>;

export interface PlatformPlanDto {
  id: string;
  code: string;
  name: string;
  description: string | null;
  monthlyPrice: string;
  currency: string;
  maxUsers: number;
  maxBranches: number;
  features: FeatureSet;
  isPublic: boolean;
  isActive: boolean;
  sortOrder: number;
  /** Subscriptions that are not cancelled or expired. */
  activeSubscriptions: number;
  createdAt: string;
  updatedAt: string;
}

// ─── Revenue ─────────────────────────────────────────────────────────────────

const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use the format YYYY-MM');
export const revenueQuerySchema = z.object({
  from: monthSchema.optional(),
  to: monthSchema.optional(),
});

export interface RevenueReport {
  from: string;
  to: string;
  /** Per month and currency. Currencies are never converted or added together. */
  byMonth: { month: string; currency: string; total: string; count: number }[];
  byPlan: {
    plan: { id: string; code: string; name: string };
    currency: string;
    total: string;
    count: number;
  }[];
  totals: { currency: string; total: string; count: number }[];
  /** Monthly recurring revenue computed from the current prices of active subscriptions' plans. */
  contractedMrr: { currency: string; amount: string; subscriptions: number }[];
}

// ─── Usage analytics ─────────────────────────────────────────────────────────

export interface PlatformAnalytics {
  tenants: {
    total: number;
    byStatus: Record<TenantStatus, number>;
    byAccess: Record<SubscriptionAccess, number>;
    byPlan: { plan: { id: string; code: string; name: string } | null; count: number }[];
  };
  newTenantsByMonth: { month: string; count: number }[];
  activeUsersLast30Days: number;
  ordersByMonth: { month: string; count: number }[];
  generatedAt: string;
}

export interface PlatformTenantUsageRow extends PlatformTenantUsage {
  tenant: { id: string; name: string; slug: string; status: TenantStatus };
  plan: { code: string; name: string } | null;
  lastActivityAt: string | null;
}

// ─── Platform flags ──────────────────────────────────────────────────────────

export const platformFlagUpdateSchema = z.object({ enabled: z.boolean() });

export interface PlatformFlagDto {
  key: PlatformFlag;
  enabled: boolean;
  default: boolean;
  /** True when an operator has set it (a stored row), false when it follows the default. */
  overridden: boolean;
  updatedAt: string | null;
  updatedBy: { id: string; name: string } | null;
}
export const PLATFORM_FLAG_KEY_SCHEMA = z.enum(
  PLATFORM_FLAG_KEYS as [PlatformFlag, ...PlatformFlag[]],
);

// ─── System health ───────────────────────────────────────────────────────────

export interface PlatformHealth {
  checkedAt: string;
  database: { ok: boolean; roundTripMs: number | null; error: string | null };
  migrations: {
    latest: { name: string; finishedAt: string | null } | null;
    applied: number;
    failed: { name: string; startedAt: string }[];
  };
  jobs: {
    name: string;
    lastRun: {
      status: string;
      startedAt: string;
      finishedAt: string | null;
      durationMs: number | null;
      error: string | null;
      instance: string | null;
      stale: boolean;
    } | null;
    failedLast24h: number;
  }[];
  failedJobsLast24h: number;
  process: {
    uptimeSeconds: number;
    nodeVersion: string;
    instance: string;
    memory: { rssBytes: number; heapUsedBytes: number; heapTotalBytes: number };
    environment: string;
  };
  integrations: { email: boolean; sms: boolean; whatsapp: boolean };
  outboundMessagesLast24h: { channel: string; status: string; count: number }[];
}

// ─── Platform audit log ──────────────────────────────────────────────────────

export const platformAuditQuerySchema = z.object({
  action: z.string().trim().max(80).optional(),
  operatorId: z.string().trim().max(40).optional(),
  tenantId: z.string().trim().max(40).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});

// ─── Operators ───────────────────────────────────────────────────────────────

// Every change to an operator account carries a written reason, kept in the audit log.
export const operatorCreateRequestSchema = platformOperatorCreateSchema.extend({
  reason: operatorReasonSchema,
});
export type OperatorCreateRequest = z.input<typeof operatorCreateRequestSchema>;

export const operatorRoleChangeSchema = z.object({
  role: z.enum(PLATFORM_ROLES),
  reason: operatorReasonSchema,
});

/** Disable, enable, unlock or reset two-step verification. */
export const operatorActionSchema = z.object({ reason: operatorReasonSchema });

export interface PlatformOperatorRow {
  id: string;
  name: string;
  email: string;
  role: PlatformRole;
  isActive: boolean;
  twoFactorEnabled: boolean;
  locked: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

// ─── Support requests ────────────────────────────────────────────────────────

export const supportTicketCreateSchema = z.object({
  subject: z.string().trim().min(3, 'Must be at least 3 characters').max(160),
  category: z.enum(SUPPORT_CATEGORIES),
  priority: z.enum(SUPPORT_PRIORITIES).default('NORMAL'),
  message: z.string().trim().min(1, 'Write a message').max(5000),
});
export type SupportTicketCreateInput = z.input<typeof supportTicketCreateSchema>;

export const supportMessageSchema = z.object({
  body: z.string().trim().min(1, 'Write a message').max(5000),
});
export type SupportMessageInput = z.infer<typeof supportMessageSchema>;

export const platformSupportMessageSchema = supportMessageSchema.extend({
  /** An operator-only note the workspace never sees. */
  internal: z.boolean().default(false),
});
export type PlatformSupportMessageInput = z.input<typeof platformSupportMessageSchema>;

export const platformSupportUpdateSchema = z
  .object({
    status: z.enum(SUPPORT_TICKET_STATUSES).optional(),
    priority: z.enum(SUPPORT_PRIORITIES).optional(),
    assignedToId: z.string().trim().min(1).max(40).nullable().optional(),
    version: versionSchema,
  })
  .refine(
    (v) => v.status !== undefined || v.priority !== undefined || v.assignedToId !== undefined,
    'Nothing to change',
  );
export type PlatformSupportUpdateInput = z.infer<typeof platformSupportUpdateSchema>;

export interface SupportMessageDto {
  id: string;
  body: string;
  /** Written by LinenFlow support (an operator). */
  fromSupport: boolean;
  /** Only ever true in the platform console. */
  isInternal: boolean;
  author: { id: string; name: string } | null;
  createdAt: string;
}

export interface SupportTicketDto {
  id: string;
  ticketNumber: string;
  subject: string;
  category: SupportCategory;
  priority: SupportPriority;
  status: SupportTicketStatus;
  createdBy: { id: string; name: string } | null;
  lastMessageAt: string;
  resolvedAt: string | null;
  createdAt: string;
  version: number;
}

export interface SupportTicketDetailDto extends SupportTicketDto {
  messages: SupportMessageDto[];
}

export interface PlatformSupportTicketDto extends SupportTicketDto {
  tenant: { id: string; name: string; slug: string };
  assignedTo: { id: string; name: string } | null;
  createdByEmail: string | null;
}

export interface PlatformSupportTicketDetailDto extends PlatformSupportTicketDto {
  messages: SupportMessageDto[];
}

export const TENANT_FEATURE_SCHEMA = z.enum(TENANT_FEATURES);

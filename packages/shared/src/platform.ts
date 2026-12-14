/**
 * SaaS platform contracts (Phase 5): operator roles, plan features, platform flags and the rules
 * that decide what a workspace may do with its subscription. Shared by the API and the web app.
 */
import { z } from 'zod';
import { emailSchema, passwordSchema } from './validation.js';

// ─── Operators ───────────────────────────────────────────────────────────────

export const PLATFORM_ROLES = ['SUPER_ADMIN', 'SUPPORT', 'BILLING'] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export const PLATFORM_PERMISSIONS = [
  'tenants.view',
  'tenants.manage', // onboard, suspend, reactivate, limits and feature overrides
  'subscriptions.view',
  'subscriptions.manage', // change plan, extend trial, record and void payments
  'plans.manage',
  'revenue.view',
  'support.view',
  'support.reply',
  'flags.manage',
  'health.view',
  'audit.view',
  'operators.manage',
] as const;
export type PlatformPermission = (typeof PLATFORM_PERMISSIONS)[number];

/** Fixed permissions per operator role. Checked by the API on every platform route. */
export const PLATFORM_ROLE_PERMISSIONS: Record<PlatformRole, readonly PlatformPermission[]> = {
  SUPER_ADMIN: PLATFORM_PERMISSIONS,
  SUPPORT: [
    'tenants.view',
    'tenants.manage',
    'subscriptions.view',
    'support.view',
    'support.reply',
    'health.view',
    'audit.view',
  ],
  BILLING: [
    'tenants.view',
    'subscriptions.view',
    'subscriptions.manage',
    'revenue.view',
    'support.view',
    'audit.view',
  ],
};

export function platformCan(role: PlatformRole, permission: PlatformPermission): boolean {
  return PLATFORM_ROLE_PERMISSIONS[role].includes(permission);
}

// ─── Plan features (per workspace) ───────────────────────────────────────────

/**
 * Features a plan can include. A workspace gets a feature from its plan unless an operator has
 * overridden it for that workspace. Unknown keys in a plan's JSON are ignored.
 */
export const TENANT_FEATURES = [
  'customerPortal',
  'advancedReports',
  'smsMessages',
  'whatsappMessages',
  'mobileMoneyPayments',
] as const;
export type TenantFeature = (typeof TENANT_FEATURES)[number];
export type FeatureSet = Record<TenantFeature, boolean>;

export function featureSet(
  planFeatures: unknown,
  overrides: { feature: string; enabled: boolean }[] = [],
): FeatureSet {
  const plan =
    planFeatures && typeof planFeatures === 'object'
      ? (planFeatures as Record<string, unknown>)
      : {};
  const out = Object.fromEntries(TENANT_FEATURES.map((f) => [f, plan[f] === true])) as FeatureSet;
  for (const o of overrides) {
    if ((TENANT_FEATURES as readonly string[]).includes(o.feature))
      out[o.feature as TenantFeature] = o.enabled;
  }
  return out;
}

export const planFeaturesSchema = z
  .object(
    Object.fromEntries(TENANT_FEATURES.map((f) => [f, z.boolean()])) as Record<
      TenantFeature,
      z.ZodBoolean
    >,
  )
  .strict();

// ─── Platform flags (whole platform) ─────────────────────────────────────────

/** Platform-wide switches. A missing database row means the default below. */
export const PLATFORM_FLAGS = {
  /** Self-service sign-up (also needs ALLOW_PUBLIC_SIGNUP=true on the server). */
  publicSignup: { default: true },
  /** Sending SMS to customers, for every workspace. */
  outboundSms: { default: true },
  /** Sending WhatsApp messages to customers, for every workspace. */
  outboundWhatsapp: { default: true },
  /** Mobile-money payment requests, for every workspace. */
  paymentCollection: { default: true },
} as const;
export type PlatformFlag = keyof typeof PLATFORM_FLAGS;
export const PLATFORM_FLAG_KEYS = Object.keys(PLATFORM_FLAGS) as PlatformFlag[];

// ─── Subscription access ─────────────────────────────────────────────────────

export const SUBSCRIPTION_STATUSES = [
  'TRIALING',
  'ACTIVE',
  'PAST_DUE',
  'CANCELLED',
  'EXPIRED',
] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

/** Days a paid workspace keeps full access after its period ends without a new payment. */
export const SUBSCRIPTION_GRACE_DAYS = 7;

/**
 * What a workspace may do with its subscription:
 *  - `trial` / `active`: everything its plan allows;
 *  - `grace`: everything, with a warning (the paid period ended less than 7 days ago);
 *  - `inactive`: read-only (no subscription, trial over, grace over, cancelled or expired).
 *    People can still sign in, export data, read billing and contact support.
 */
export type SubscriptionAccess = 'trial' | 'active' | 'grace' | 'inactive';

export function subscriptionAccess(
  sub: {
    status: string;
    trialEndsAt: Date | string | null;
    currentPeriodEnd: Date | string | null;
  } | null,
  now: Date = new Date(),
): SubscriptionAccess {
  if (!sub) return 'inactive';
  const t = (d: Date | string | null) => (d === null ? null : new Date(d).getTime());
  const nowMs = now.getTime();
  const graceMs = SUBSCRIPTION_GRACE_DAYS * 86_400_000;
  switch (sub.status) {
    case 'TRIALING': {
      const end = t(sub.trialEndsAt);
      return end === null || end > nowMs ? 'trial' : 'inactive';
    }
    case 'ACTIVE':
    case 'PAST_DUE': {
      const end = t(sub.currentPeriodEnd);
      if (end === null) return sub.status === 'ACTIVE' ? 'active' : 'grace';
      if (end > nowMs) return sub.status === 'ACTIVE' ? 'active' : 'grace';
      return nowMs < end + graceMs ? 'grace' : 'inactive';
    }
    default:
      return 'inactive';
  }
}

// ─── Operator sign-in ────────────────────────────────────────────────────────

export const platformLoginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Password is required').max(128),
});
export type PlatformLoginInput = z.infer<typeof platformLoginSchema>;

export const platformCodeSchema = z.object({
  challengeToken: z.string().min(1),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Enter the 6-digit code'),
});
export type PlatformCodeInput = z.infer<typeof platformCodeSchema>;

export const platformOperatorCreateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: emailSchema,
  role: z.enum(PLATFORM_ROLES),
  password: passwordSchema,
});
export type PlatformOperatorCreateInput = z.input<typeof platformOperatorCreateSchema>;

export interface PlatformOperator {
  id: string;
  name: string;
  email: string;
  role: PlatformRole;
  twoFactorEnabled: boolean;
}

export interface PlatformSessionResponse {
  operator: PlatformOperator;
  permissions: PlatformPermission[];
  accessToken: string;
  accessTokenExpiresAt: string;
}

/**
 * Operator sign-in answers with one of:
 *  - `codeRequired`: enter the TOTP code with the challenge token;
 *  - `setupRequired`: two-step verification is mandatory; scan `otpauthUrl` (or type `secret`),
 *    then send the first code with the challenge token to finish setting it up and sign in.
 */
export type PlatformLoginResponse =
  | { step: 'codeRequired'; challengeToken: string }
  | {
      step: 'setupRequired';
      challengeToken: string;
      otpauthUrl: string;
      qrCodeDataUrl: string;
      secret: string;
    };

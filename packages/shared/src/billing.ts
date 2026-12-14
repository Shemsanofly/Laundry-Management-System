/**
 * Workspace billing (Phase 5): what a workspace sees about its own subscription on the Billing
 * page. Payments are recorded by LinenFlow staff in the platform console; workspaces only read.
 */
import {
  SUBSCRIPTION_GRACE_DAYS,
  type FeatureSet,
  type SubscriptionAccess,
  type SubscriptionStatus,
} from './platform.js';

export const BILLING_PAYMENT_METHODS = [
  'BANK_TRANSFER',
  'MOBILE_MONEY',
  'CARD',
  'CASH',
  'OTHER',
] as const;
export type BillingPaymentMethod = (typeof BILLING_PAYMENT_METHODS)[number];

/** A plan as offered to workspaces (public and active plans only, plus the current plan). */
export interface BillingPlanDto {
  code: string;
  name: string;
  description: string | null;
  /** Decimal string. */
  monthlyPrice: string;
  currency: string;
  maxUsers: number;
  maxBranches: number;
  features: FeatureSet;
  /** The workspace's current plan. */
  current: boolean;
}

/**
 * A payment the workspace made for its subscription. Who recorded it and internal notes are never
 * sent to the workspace.
 */
export interface BillingPaymentDto {
  id: string;
  /** Decimal string. */
  amount: string;
  currency: string;
  method: BillingPaymentMethod;
  reference: string | null;
  paidAt: string;
  periodStart: string;
  periodEnd: string;
  planName: string;
  voided: boolean;
  voidedAt: string | null;
  voidReason: string | null;
}

export interface BillingSubscriptionDto {
  status: SubscriptionStatus;
  planCode: string;
  planName: string;
  /** Decimal string. */
  monthlyPrice: string;
  currency: string;
  trialEndsAt: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  /** End of the grace period: the paid period's end plus the grace days. Null without a period. */
  graceEndsAt: string | null;
  cancelledAt: string | null;
}

export interface BillingOverviewDto {
  /** The current subscription; null when the workspace has none. */
  subscription: BillingSubscriptionDto | null;
  access: SubscriptionAccess;
  /** Effective limits: the plan's, or the workspace's agreed override. */
  limits: { maxUsers: number; maxBranches: number };
  usage: { users: number; branches: number };
  /** Plan features after per-workspace overrides. */
  features: FeatureSet;
  /** Newest first, at most `BILLING_PAYMENT_HISTORY_LIMIT`. */
  payments: BillingPaymentDto[];
  plans: BillingPlanDto[];
}

export const BILLING_PAYMENT_HISTORY_LIMIT = 100;

/** When a paid period's grace ends (the workspace becomes read-only after this). */
export function graceEndsAt(currentPeriodEnd: Date | string | null): Date | null {
  if (currentPeriodEnd === null) return null;
  return new Date(new Date(currentPeriodEnd).getTime() + SUBSCRIPTION_GRACE_DAYS * 86_400_000);
}

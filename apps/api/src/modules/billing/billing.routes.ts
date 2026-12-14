import { BILLING_PAYMENT_METHODS, SUBSCRIPTION_STATUSES, TENANT_FEATURES } from '@linenflow/shared';
import { z } from 'zod';
import { ApiRouter } from '../../lib/api-router.js';
import * as billing from './billing.service.js';

const features = z.object(
  Object.fromEntries(TENANT_FEATURES.map((f) => [f, z.boolean()])) as Record<
    (typeof TENANT_FEATURES)[number],
    z.ZodBoolean
  >,
);

const billingResponse = z.object({
  subscription: z
    .object({
      status: z.enum(SUBSCRIPTION_STATUSES),
      planCode: z.string(),
      planName: z.string(),
      monthlyPrice: z.string(),
      currency: z.string(),
      trialEndsAt: z.string().nullable(),
      currentPeriodStart: z.string().nullable(),
      currentPeriodEnd: z.string().nullable(),
      graceEndsAt: z.string().nullable(),
      cancelledAt: z.string().nullable(),
    })
    .nullable(),
  access: z.enum(['trial', 'active', 'grace', 'inactive']),
  limits: z.object({ maxUsers: z.number().int(), maxBranches: z.number().int() }),
  usage: z.object({ users: z.number().int(), branches: z.number().int() }),
  features,
  payments: z.array(
    z.object({
      id: z.string(),
      amount: z.string(),
      currency: z.string(),
      method: z.enum(BILLING_PAYMENT_METHODS),
      reference: z.string().nullable(),
      paidAt: z.string(),
      periodStart: z.string(),
      periodEnd: z.string(),
      planName: z.string(),
      voided: z.boolean(),
      voidedAt: z.string().nullable(),
      voidReason: z.string().nullable(),
    }),
  ),
  plans: z.array(
    z.object({
      code: z.string(),
      name: z.string(),
      description: z.string().nullable(),
      monthlyPrice: z.string(),
      currency: z.string(),
      maxUsers: z.number().int(),
      maxBranches: z.number().int(),
      features,
      current: z.boolean(),
    }),
  ),
});

export const billingRouter = new ApiRouter('/tenant/billing', 'Workspace').route({
  method: 'get',
  path: '/',
  summary: 'Subscription, limits and usage, payment history and plans on offer',
  description:
    'Read-only, so it also answers while the subscription is inactive. Payments are recorded by ' +
    'LinenFlow staff; voided payments are listed with their reason.',
  permission: 'settings.view',
  response: billingResponse,
  handler: ({ auth }) => billing.billingOverview(auth),
});

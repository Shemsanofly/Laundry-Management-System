import { z } from 'zod';

const roleRef = z.object({
  id: z.string(),
  key: z.string().nullable(),
  name: z.string(),
  audience: z.enum(['STAFF', 'CUSTOMER']),
});

export const meResponse = z.object({
  user: z.object({
    id: z.string(),
    name: z.string(),
    email: z.string(),
    phone: z.string().nullable(),
    locale: z.enum(['en', 'sw']),
    avatarUrl: z.string().nullable(),
    twoFactorEnabled: z.boolean(),
    role: roleRef,
    permissions: z.array(z.string()),
    branchIds: z.array(z.string()),
    allBranches: z.boolean(),
  }),
  tenant: z.object({
    id: z.string(),
    slug: z.string(),
    name: z.string(),
    status: z.enum(['TRIAL', 'ACTIVE', 'SUSPENDED', 'CANCELLED']),
    logoUrl: z.string().nullable(),
    brandColor: z.string().nullable(),
    settings: z.object({
      defaultCurrency: z.enum(['TZS', 'USD']),
      timezone: z.string(),
      locale: z.enum(['en', 'sw']),
      dateFormat: z.string(),
    }),
    subscription: z
      .object({
        planCode: z.string(),
        planName: z.string(),
        status: z.string(),
        trialEndsAt: z.string().nullable(),
        currentPeriodEnd: z.string().nullable(),
        access: z.enum(['trial', 'active', 'grace', 'inactive']),
      })
      .nullable(),
    features: z.record(z.string(), z.boolean()),
  }),
});

export const tokenResponse = meResponse.extend({
  accessToken: z.string(),
  accessTokenExpiresAt: z.string(),
});

export const loginResponse = z.union([
  tokenResponse,
  z.object({ twoFactorRequired: z.literal(true), challengeToken: z.string() }),
]);

export const sessionsResponse = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      ip: z.string().nullable(),
      userAgent: z.string().nullable(),
      createdAt: z.string(),
      lastUsedAt: z.string(),
      current: z.boolean(),
    }),
  ),
});

export const twoFactorSetupResponse = z.object({
  otpauthUrl: z.string(),
  qrCodeDataUrl: z.string(),
  secret: z.string(),
});

export const idParams = z.object({ id: z.string().min(1).max(40) });

import { tenantProfileUpdateSchema, tenantSettingsUpdateSchema } from '@linenflow/shared';
import multer from 'multer';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { ApiRouter } from '../../lib/api-router.js';
import { requestMeta } from '../../lib/request-meta.js';
import * as tenant from './tenant.service.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.MAX_UPLOAD_MB * 1024 * 1024, files: 1, fields: 5 },
});

const tenantResponse = z.object({
  profile: z.object({
    id: z.string(),
    slug: z.string(),
    name: z.string(),
    legalName: z.string().nullable(),
    tin: z.string().nullable(),
    vrn: z.string().nullable(),
    email: z.string().nullable(),
    phone: z.string().nullable(),
    address: z.string().nullable(),
    city: z.string().nullable(),
    country: z.string(),
    website: z.string().nullable(),
    brandColor: z.string().nullable(),
    logoUrl: z.string().nullable(),
    status: z.string(),
    createdAt: z.string(),
  }),
  settings: z.object({
    defaultCurrency: z.string(),
    timezone: z.string(),
    locale: z.string(),
    dateFormat: z.string(),
    vatEnabled: z.boolean(),
    vatRatePercent: z.string(),
    invoicePrefix: z.string(),
    orderPrefix: z.string(),
    sessionTimeoutMinutes: z.number().int(),
    electricityTariffPerKwh: z.string().nullable(),
    waterTariffPerM3: z.string().nullable(),
  }),
});

export const tenantRouter = new ApiRouter('/tenant', 'Workspace')
  .route({
    method: 'get',
    path: '/',
    summary: 'Workspace profile and settings',
    permission: 'settings.view',
    response: tenantResponse,
    handler: ({ auth }) => tenant.getTenant(auth),
  })
  .route({
    method: 'patch',
    path: '/profile',
    summary: 'Update company profile and branding',
    permission: 'settings.edit',
    body: tenantProfileUpdateSchema,
    response: tenantResponse,
    handler: ({ req, auth, body }) => tenant.updateProfile(auth, body, requestMeta(req)),
  })
  .route({
    method: 'patch',
    path: '/settings',
    summary: 'Update business settings (currency, timezone, taxes, numbering, security)',
    permission: 'settings.edit',
    body: tenantSettingsUpdateSchema,
    response: tenantResponse,
    handler: ({ req, auth, body }) => tenant.updateSettings(auth, body, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/logo',
    summary: 'Upload company logo (PNG, JPEG or WebP, max 2 MB)',
    permission: 'settings.edit',
    middleware: [upload.single('file')],
    multipart: { field: 'file', description: 'Logo image' },
    response: tenantResponse,
    handler: ({ req, auth }) => tenant.uploadLogo(auth, req.file, requestMeta(req)),
  })
  .route({
    method: 'delete',
    path: '/logo',
    summary: 'Remove company logo',
    permission: 'settings.edit',
    response: tenantResponse,
    handler: ({ req, auth }) => tenant.removeLogo(auth, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/subscription',
    summary: 'Current plan, limits, usage and integration channel status',
    permission: 'settings.view',
    response: z.object({
      plan: z
        .object({
          code: z.string(),
          name: z.string(),
          monthlyPrice: z.string(),
          currency: z.string(),
          maxUsers: z.number(),
          maxBranches: z.number(),
          features: z.record(z.string(), z.boolean()),
        })
        .nullable(),
      status: z.string().nullable(),
      access: z.enum(['trial', 'active', 'grace', 'inactive']),
      trialEndsAt: z.string().nullable(),
      currentPeriodEnd: z.string().nullable(),
      usage: z.object({ users: z.number(), branches: z.number() }),
      channels: z.array(
        z.object({ name: z.string(), enabled: z.boolean(), disabledReason: z.string().optional() }),
      ),
    }),
    handler: ({ auth }) => tenant.subscriptionInfo(auth),
  })
  .route({
    method: 'get',
    path: '/overview',
    summary: 'Workspace overview (team, branches, setup progress, recent activity)',
    permission: 'dashboard.view',
    response: z.object({
      counts: z.record(z.string(), z.number()),
      setup: z.object({
        profileComplete: z.boolean(),
        logoUploaded: z.boolean(),
        hasTeam: z.boolean(),
        twoFactorAdoptionPercent: z.number(),
      }),
      recentActivity: z.array(
        z.object({
          id: z.string(),
          action: z.string(),
          entityType: z.string().nullable(),
          entityId: z.string().nullable(),
          actor: z.object({ id: z.string(), name: z.string() }).nullable(),
          actorType: z.string(),
          createdAt: z.string(),
        }),
      ),
    }),
    handler: ({ auth }) => tenant.overview(auth),
  });

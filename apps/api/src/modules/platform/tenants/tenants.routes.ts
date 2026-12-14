import {
  platformOnboardSchema,
  SUBSCRIPTION_ACCESS_LEVELS,
  TENANT_FEATURE_SCHEMA,
  TENANT_STATUSES,
  tenantFeatureOverrideSchema,
  tenantLimitsSchema,
  tenantStatusChangeSchema,
} from '@linenflow/shared';
import { z } from 'zod';
import { paginationQuery, searchQuery } from '../../../lib/pagination.js';
import { PlatformRouter } from '../../../lib/platform-router.js';
import { requestMeta } from '../../../lib/request-meta.js';
import { listTenantAudit } from '../audit/audit.service.js';
import { operatorAudit, platformIdParams } from '../common.js';
import { prisma } from '../../../lib/prisma.js';
import * as tenants from './tenants.service.js';
import { notFound } from '../../../lib/errors.js';

export const platformTenantsRouter = new PlatformRouter('/tenants', 'Workspaces')
  .route({
    method: 'get',
    path: '/',
    summary: 'Workspaces, with plan, subscription, user and branch counts and last activity',
    permission: 'tenants.view',
    query: z
      .object({
        search: searchQuery,
        status: z.enum(TENANT_STATUSES).optional(),
        planId: z.string().min(1).max(40).optional(),
        access: z.enum(SUBSCRIPTION_ACCESS_LEVELS).optional(),
      })
      .extend(paginationQuery),
    handler: ({ query }) => tenants.listTenants(query),
  })
  .route({
    method: 'post',
    path: '/',
    summary: 'Onboard a workspace',
    description:
      'Creates the workspace, its owner account, main branch and subscription. The owner sets ' +
      'their own password through a link: emailed when SMTP is configured, otherwise returned ' +
      'once in `passwordSetUrl`. The operator never chooses or sees the password.',
    permission: 'tenants.manage',
    body: platformOnboardSchema,
    status: 201,
    handler: ({ req, operator, body }) => tenants.onboardTenant(operator, body, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/:id',
    summary: 'A workspace in detail (this read is audited)',
    permission: 'tenants.view',
    params: platformIdParams,
    handler: ({ req, operator, params }) =>
      tenants.getTenant(operator, params.id, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/:id/audit',
    summary: "A workspace's audit log (this read is audited)",
    permission: ['tenants.view', 'audit.view'],
    params: platformIdParams,
    query: z.object({ action: z.string().trim().max(80).optional() }).extend(paginationQuery),
    handler: async ({ req, operator, params, query }) => {
      const t = await prisma.tenant.findUnique({ where: { id: params.id }, select: { id: true } });
      if (!t) throw notFound('Workspace');
      const page = await listTenantAudit(params.id, query);
      await operatorAudit(prisma, operator, requestMeta(req), 'platform.tenant.audit_viewed', {
        tenantId: params.id,
        entityType: 'tenant',
        entityId: params.id,
        changes: { page: query.page, ...(query.action ? { action: query.action } : {}) },
      });
      return page;
    },
  })
  .route({
    method: 'post',
    path: '/:id/owner-link',
    summary: "Issue a new password-set link for the workspace's owner",
    permission: 'tenants.manage',
    params: platformIdParams,
    handler: ({ req, operator, params }) =>
      tenants.reissueOwnerLink(operator, params.id, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/suspend',
    summary: 'Suspend a workspace (signs everybody in it out)',
    permission: 'tenants.manage',
    params: platformIdParams,
    body: tenantStatusChangeSchema,
    handler: ({ req, operator, params, body }) =>
      tenants.changeTenantStatus(operator, params.id, 'suspend', body.reason, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/reactivate',
    summary: 'Reactivate a suspended or cancelled workspace',
    permission: 'tenants.manage',
    params: platformIdParams,
    body: tenantStatusChangeSchema,
    handler: ({ req, operator, params, body }) =>
      tenants.changeTenantStatus(operator, params.id, 'reactivate', body.reason, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/cancel',
    summary: 'Cancel a workspace (signs everybody out and cancels its subscription)',
    // Cancelling ends the subscription too, so it needs both permissions (super-admins only).
    permission: ['tenants.manage', 'subscriptions.manage'],
    params: platformIdParams,
    body: tenantStatusChangeSchema,
    handler: ({ req, operator, params, body }) =>
      tenants.changeTenantStatus(operator, params.id, 'cancel', body.reason, requestMeta(req)),
  })
  .route({
    method: 'put',
    path: '/:id/limits',
    summary: 'Set or clear the per-workspace user and branch limits (null = the plan limit)',
    permission: 'tenants.manage',
    params: platformIdParams,
    body: tenantLimitsSchema,
    handler: ({ req, operator, params, body }) =>
      tenants.setLimits(operator, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'put',
    path: '/:id/features/:feature',
    summary: 'Override a plan feature for this workspace (enabled null clears the override)',
    permission: 'tenants.manage',
    params: platformIdParams.extend({ feature: TENANT_FEATURE_SCHEMA }),
    body: tenantFeatureOverrideSchema,
    handler: ({ req, operator, params, body }) =>
      tenants.setFeatureOverride(operator, params.id, params.feature, body, requestMeta(req)),
  });

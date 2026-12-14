import {
  subscriptionCancelSchema,
  subscriptionExtendTrialSchema,
  subscriptionPaymentSchema,
  subscriptionPlanChangeSchema,
  subscriptionVoidPaymentSchema,
} from '@linenflow/shared';
import { z } from 'zod';
import { PlatformRouter } from '../../../lib/platform-router.js';
import { prisma } from '../../../lib/prisma.js';
import { requestMeta } from '../../../lib/request-meta.js';
import { operatorAudit } from '../common.js';
import * as subs from './subscriptions.service.js';

const tenantParams = z.object({ tenantId: z.string().min(1).max(40) });
const paymentParams = tenantParams.extend({ paymentId: z.string().min(1).max(40) });

/** A workspace's subscription, keyed by the workspace (tenant) id. */
export const platformSubscriptionsRouter = new PlatformRouter('/subscriptions', 'Subscriptions')
  .route({
    method: 'get',
    path: '/:tenantId',
    summary: "A workspace's current subscription, its history and its payments",
    permission: 'subscriptions.view',
    params: tenantParams,
    // Payments and history are financial records: each read is audited.
    handler: async ({ req, operator, params }) => {
      const result = await subs.getSubscription(params.tenantId);
      await operatorAudit(prisma, operator, requestMeta(req), 'platform.subscription.viewed', {
        tenantId: params.tenantId,
        entityType: 'tenant',
        entityId: params.tenantId,
      });
      return result;
    },
  })
  .route({
    method: 'post',
    path: '/:tenantId/plan',
    summary: 'Move the current subscription to another plan',
    description: 'Recorded payments keep the plan and amount they were recorded with.',
    permission: 'subscriptions.manage',
    params: tenantParams,
    body: subscriptionPlanChangeSchema,
    handler: ({ req, operator, params, body }) =>
      subs.changePlan(operator, params.tenantId, body, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:tenantId/extend-trial',
    summary: 'Extend a trial (also revives a trial that ran out without a payment)',
    permission: 'subscriptions.manage',
    params: tenantParams,
    body: subscriptionExtendTrialSchema,
    handler: ({ req, operator, params, body }) =>
      subs.extendTrial(operator, params.tenantId, body, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:tenantId/payments',
    summary: 'Record a payment received for the subscription',
    description:
      'The subscription becomes ACTIVE for the period of its newest payment, and a workspace on ' +
      'a trial becomes ACTIVE. Recording a payment never contacts a payment provider.',
    permission: 'subscriptions.manage',
    params: tenantParams,
    body: subscriptionPaymentSchema,
    status: 201,
    handler: ({ req, operator, params, body }) =>
      subs.recordPayment(operator, params.tenantId, body, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:tenantId/payments/:paymentId/void',
    summary: 'Void a recorded payment (payments are never edited or deleted)',
    description: 'The paid period is recomputed from the payments that remain.',
    permission: 'subscriptions.manage',
    params: paymentParams,
    body: subscriptionVoidPaymentSchema,
    handler: ({ req, operator, params, body }) =>
      subs.voidPayment(operator, params.tenantId, params.paymentId, body, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:tenantId/cancel',
    summary: 'Cancel the subscription (the workspace becomes read-only)',
    permission: 'subscriptions.manage',
    params: tenantParams,
    body: subscriptionCancelSchema,
    handler: ({ req, operator, params, body }) =>
      subs.cancelSubscription(operator, params.tenantId, body, requestMeta(req)),
  });

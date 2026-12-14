import type { PlatformRouter } from '../../lib/platform-router.js';
import { platformAnalyticsRouter } from './analytics/analytics.routes.js';
import { platformAuditRouter } from './audit/audit.routes.js';
import { platformAuthRouter } from './auth/platform-auth.routes.js';
import { platformFlagsRouter } from './flags/flags.routes.js';
import { platformHealthRouter } from './health/health.routes.js';
import { platformOperatorsRouter } from './operators/operators.routes.js';
import { platformPlansRouter } from './plans/plans.routes.js';
import { platformRevenueRouter } from './revenue/revenue.routes.js';
import { platformSubscriptionsRouter } from './subscriptions/subscriptions.routes.js';
import { platformSupportRouter } from './support/support.routes.js';
import { platformTenantsRouter } from './tenants/tenants.routes.js';

/** Routers of the platform API, mounted under /api/platform/v1 (see app.ts). */
export const platformModules: PlatformRouter[] = [
  platformAuthRouter,
  platformTenantsRouter,
  platformSubscriptionsRouter,
  platformPlansRouter,
  platformRevenueRouter,
  platformAnalyticsRouter,
  platformFlagsRouter,
  platformHealthRouter,
  platformAuditRouter,
  platformOperatorsRouter,
  platformSupportRouter,
];

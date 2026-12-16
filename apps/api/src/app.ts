import compression from 'compression';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import { env } from './config/env.js';
import type { ApiRouter } from './lib/api-router.js';
import { logger } from './lib/logger.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { globalLimiter } from './middleware/rate-limit.js';
import { requestId } from './middleware/request-id.js';
import { auditRouter } from './modules/audit/audit.routes.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { branchesRouter } from './modules/branches/branches.routes.js';
import { filesRouter } from './modules/files/files.routes.js';
import { healthRouter } from './modules/health/health.routes.js';
import { notificationsRouter } from './modules/notifications/notifications.routes.js';
import { rolesRouter } from './modules/roles/roles.routes.js';
import { searchRouter } from './modules/search/search.routes.js';
import { tenantRouter } from './modules/tenant/tenant.routes.js';
import { billingRouter } from './modules/billing/billing.routes.js';
import { usersRouter } from './modules/users/users.routes.js';
import { linenCategoriesRouter, servicesRouter } from './modules/catalog/catalog.routes.js';
import { contractsRouter, customersRouter } from './modules/customers/customers.routes.js';
import {
  creditNotesRouter,
  invoicesRouter,
  paymentsRouter,
} from './modules/finance/finance.routes.js';
import { quotationsRouter } from './modules/finance/quotations.routes.js';
import { recurringInvoicesRouter } from './modules/finance/recurring-invoices.routes.js';
import { runsRouter, vehiclesRouter } from './modules/logistics/logistics.routes.js';
import { discrepanciesRouter, ordersRouter } from './modules/orders/orders.routes.js';
import { priceListsRouter } from './modules/pricing/pricing.routes.js';
import { dashboardRouter, reportsRouter } from './modules/reports/reports.routes.js';
import {
  batchesRouter,
  inspectionsRouter,
  machinesRouter,
  maintenanceRouter,
  productionRouter,
} from './modules/production/production.routes.js';
import {
  expensesRouter,
  inventoryRouter,
  purchaseOrdersRouter,
  suppliersRouter,
  utilityReadingsRouter,
} from './modules/inventory/inventory.routes.js';
import {
  attendanceRouter,
  departmentsRouter,
  employeesRouter,
  shiftsRouter,
} from './modules/people/people.routes.js';
import { costingRouter } from './modules/costing/costing.routes.js';
import {
  batchLabelRouter,
  orderLabelsRouter,
  scanEventsRouter,
  scanRouter,
} from './modules/scanning/scanning.routes.js';
import { portalRouter } from './modules/portal/portal.routes.js';
import { supportRouter } from './modules/support/support.routes.js';
import { complaintsRouter } from './modules/complaints/complaints.routes.js';
import { integrationsRouter, messagingRouter } from './modules/messaging/messaging.routes.js';
import { paymentCollectionRouter } from './modules/payment-collection/payment-collection.routes.js';
import { collectionRequestsRouter } from './modules/collection-requests/requests.routes.js';
import { customerPortalUsersRouter } from './modules/customers/portal-users.routes.js';
import { generateOpenApiDocument } from './openapi/registry.js';
import { generatePlatformOpenApiDocument } from './openapi/platform-registry.js';
import { ipAllowlist } from './middleware/ip-allowlist.js';
import { platformLimiter } from './middleware/rate-limit.js';
import { platformModules } from './modules/platform/index.js';

/** Prefix of the operator API, kept apart from /api/v1 so a proxy can restrict it on its own. */
export const PLATFORM_API_PREFIX = '/api/platform/v1';

const modules: ApiRouter[] = [
  healthRouter,
  authRouter,
  tenantRouter,
  billingRouter,
  usersRouter,
  rolesRouter,
  branchesRouter,
  auditRouter,
  notificationsRouter,
  searchRouter,
  filesRouter,
  servicesRouter,
  linenCategoriesRouter,
  priceListsRouter,
  customersRouter,
  contractsRouter,
  ordersRouter,
  orderLabelsRouter,
  discrepanciesRouter,
  vehiclesRouter,
  runsRouter,
  creditNotesRouter,
  invoicesRouter,
  paymentsRouter,
  quotationsRouter,
  recurringInvoicesRouter,
  machinesRouter,
  maintenanceRouter,
  batchesRouter,
  batchLabelRouter,
  scanRouter,
  scanEventsRouter,
  inspectionsRouter,
  productionRouter,
  inventoryRouter,
  suppliersRouter,
  purchaseOrdersRouter,
  expensesRouter,
  utilityReadingsRouter,
  departmentsRouter,
  employeesRouter,
  shiftsRouter,
  attendanceRouter,
  costingRouter,
  dashboardRouter,
  reportsRouter,
  customerPortalUsersRouter,
  collectionRequestsRouter,
  complaintsRouter,
  messagingRouter,
  integrationsRouter,
  paymentCollectionRouter,
  portalRouter,
  supportRouter,
];

export function createApp(): Express {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', env.TRUST_PROXY_HOPS);
  // JSON-serialise BigInt ids (audit log) as strings.
  app.set('json replacer', (_key: string, value: unknown) =>
    typeof value === 'bigint' ? value.toString() : value,
  );

  app.use(requestId);
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => (req as express.Request).requestId,
      autoLogging: { ignore: (req) => req.url?.startsWith('/api/v1/health') ?? false },
      customLogLevel: (_req, res, err) =>
        err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
      serializers: {
        req: (req: { method: string; url: string; id: string }) => ({
          method: req.method,
          url: req.url?.split('?')[0],
          id: req.id,
        }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      },
    }),
  );
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'none'"],
          // Swagger UI needs its own assets and inline styles.
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:'],
          connectSrc: ["'self'"],
          frameAncestors: ["'none'"],
        },
      },
      crossOriginResourcePolicy: { policy: 'same-site' },
      strictTransportSecurity: env.isProduction
        ? { maxAge: 31536000, includeSubDomains: true }
        : false,
    }),
  );
  app.use(
    cors({
      origin: (origin, cb) => cb(null, !origin || env.corsOrigins.includes(origin)),
      credentials: true,
      allowedHeaders: [
        'Content-Type',
        'Authorization',
        'X-CSRF-Token',
        'X-Request-Id',
        'Idempotency-Key',
      ],
      exposedHeaders: ['X-Request-Id', 'Content-Disposition', 'Idempotent-Replayed'],
      maxAge: 600,
    }),
  );
  app.use(compression());
  // Completing a stop may carry a signature and up to 3 photos (decoded sizes are checked by
  // the route); every other JSON body stays under 1 MB.
  app.use('/api/v1/runs/:runId/stops/:stopId/complete', express.json({ limit: '5mb' }));
  // Payment-provider callbacks keep their raw bytes: the signature is checked over them.
  app.use('/api/v1/payment-collection/webhooks', express.raw({ type: () => true, limit: '64kb' }));
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '100kb' }));
  app.use(cookieParser());
  app.use('/api/v1', globalLimiter);

  for (const m of modules) app.use(`/api/v1${m.basePath}`, m.router);

  // Platform console API: optional client-address allow list, its own rate limit and routers.
  app.use(PLATFORM_API_PREFIX, ipAllowlist(env.platformAllowedIps), platformLimiter);
  for (const m of platformModules) app.use(`${PLATFORM_API_PREFIX}${m.basePath}`, m.router);

  if (env.SWAGGER_ENABLED) {
    const document = generateOpenApiDocument();
    app.get('/api/v1/openapi.json', (_req, res) => {
      res.json(document);
    });
    if (!env.isProduction) {
      const platformDocument = generatePlatformOpenApiDocument();
      app.get(`${PLATFORM_API_PREFIX}/openapi.json`, (_req, res) => {
        res.json(platformDocument);
      });
    }
    app.use(
      '/api/docs',
      swaggerUi.serve,
      swaggerUi.setup(document, { customSiteTitle: 'LinenFlow API' }),
    );
  }

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

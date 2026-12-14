import { platformAuditQuerySchema } from '@linenflow/shared';
import { paginationQuery } from '../../../lib/pagination.js';
import { PlatformRouter } from '../../../lib/platform-router.js';
import { auditOperators, listPlatformAudit } from './audit.service.js';

export const platformAuditRouter = new PlatformRouter('/audit', 'Platform audit log')
  .route({
    method: 'get',
    path: '/',
    summary: 'Platform audit log: platform-level events and every operator action',
    description:
      'A workspace\'s own audit log is read through GET /tenants/{id}/audit, which is audited.',
    permission: 'audit.view',
    query: platformAuditQuerySchema.extend(paginationQuery),
    handler: ({ query }) => listPlatformAudit(query),
  })
  .route({
    method: 'get',
    path: '/operators',
    summary: 'Operators, for the audit log filter',
    permission: 'audit.view',
    handler: () => auditOperators(),
  });

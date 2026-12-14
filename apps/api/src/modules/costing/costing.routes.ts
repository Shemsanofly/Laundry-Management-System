import {
  batchCostDetailDto,
  batchCostListDto,
  costPerKgDto,
  customerProfitabilityDto,
} from '@linenflow/shared';
import { z } from 'zod';
import { ApiRouter } from '../../lib/api-router.js';
import { auditByUser } from '../../lib/audit.js';
import { sendCsv } from '../../lib/csv.js';
import { paginationQuery } from '../../lib/pagination.js';
import { requestMeta } from '../../lib/request-meta.js';
import { idParams } from '../auth/auth.schemas.js';
import * as costing from './costing.service.js';

const period = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
  branchId: z.string().min(1).max(40).optional(),
});
const batchQuery = period.extend({
  stage: z.enum(['WASH', 'DRY', 'IRON']).optional(),
  ...paginationQuery,
});

const BASIS_NOTE =
  'Each component states its basis: MEASURED (recorded amounts), CALCULATED (measured quantities × configured rates), ESTIMATED (equipment ratings), ALLOCATED (shared costs) or MISSING (no data; left out of the total).';

export const costingRouter = new ApiRouter('/costing', 'Costing')
  .route({
    method: 'get',
    feature: 'advancedReports',
    path: '/batches',
    summary: 'Cost of completed production batches',
    description: `Chemicals from the stock ledger, electricity and water from the batch meter or machine ratings. ${BASIS_NOTE}`,
    permission: 'reports.view',
    query: batchQuery,
    response: batchCostListDto,
    handler: ({ auth, query }) => costing.listBatchCosts(auth, query),
  })
  .route({
    method: 'get',
    feature: 'advancedReports',
    path: '/batches/export',
    summary: 'Export batch costs as CSV',
    permission: 'reports.export',
    query: period.extend({ stage: z.enum(['WASH', 'DRY', 'IRON']).optional() }),
    handler: async ({ auth, query, req, res }) => {
      const all = await costing.listBatchCosts(auth, { ...query, page: 1, pageSize: 100_000 });
      await auditByUser(
        auth.db,
        auth,
        requestMeta(req),
        'report.exported',
        'report',
        'batch-costs',
        {
          from: query.from,
          to: query.to,
        },
      );
      const amount = (row: (typeof all.data)[number], key: string) => {
        const c = row.components.find((x) => x.key === key);
        return c ? [c.amount ?? '', c.basis] : ['', ''];
      };
      sendCsv(
        res,
        `batch-costs-${query.from}-${query.to}.csv`,
        [
          'Batch',
          'Stage',
          'Branch',
          'Machine',
          'Completed',
          'Weight (kg)',
          'Chemicals (TZS)',
          'Chemicals basis',
          'Electricity (TZS)',
          'Electricity basis',
          'Water (TZS)',
          'Water basis',
          'Total (TZS)',
          'Cost per kg (TZS)',
        ],
        all.data.map((r) => [
          r.batch.batchNumber,
          r.batch.stage,
          r.batch.branch.code,
          r.batch.machine?.code ?? '',
          r.batch.completedAt ?? '',
          r.weightKg ?? '',
          ...amount(r, 'CHEMICALS'),
          ...amount(r, 'ELECTRICITY'),
          ...amount(r, 'WATER'),
          r.totalCost,
          r.costPerKg ?? '',
        ]),
      );
    },
  })
  .route({
    method: 'get',
    feature: 'advancedReports',
    path: '/batches/:id',
    summary: 'Cost of one batch, its consumption and how it is shared among orders',
    permission: 'reports.view',
    params: idParams,
    response: batchCostDetailDto,
    handler: ({ auth, params }) => costing.getBatchCost(auth, params.id),
  })
  .route({
    method: 'get',
    feature: 'advancedReports',
    path: '/cost-per-kg',
    summary: 'Cost per kilogram washed in a period',
    description: `Kilograms are the measured weight of wash batches completed in the period. ${BASIS_NOTE}`,
    permission: 'reports.view',
    query: period,
    response: costPerKgDto,
    handler: ({ auth, query }) => costing.costPerKg(auth, query),
  })
  .route({
    method: 'get',
    feature: 'advancedReports',
    path: '/customers',
    summary: 'Customer profitability',
    description:
      'Revenue from TZS invoices issued in the period (excluding VAT), batch costs shared by order, and the remaining period cost shared by washed kg (allocated).',
    permission: 'reports.view',
    query: period,
    response: customerProfitabilityDto,
    handler: ({ auth, query }) => costing.customerProfitability(auth, query),
  })
  .route({
    method: 'get',
    feature: 'advancedReports',
    path: '/customers/export',
    summary: 'Export customer profitability as CSV',
    permission: 'reports.export',
    query: period,
    handler: async ({ auth, query, req, res }) => {
      const report = await costing.customerProfitability(auth, query);
      await auditByUser(
        auth.db,
        auth,
        requestMeta(req),
        'report.exported',
        'report',
        'customer-profitability',
        { from: query.from, to: query.to },
      );
      sendCsv(
        res,
        `customer-profitability-${query.from}-${query.to}.csv`,
        [
          'Customer code',
          'Customer',
          'Revenue (TZS)',
          'Washed kg',
          'Direct cost (TZS)',
          'Allocated cost (TZS)',
          'Profit (TZS)',
          'Margin %',
        ],
        report.rows.map((r) => [
          r.customer.code,
          r.customer.name,
          r.revenue,
          r.kgProcessed,
          r.directCost,
          r.allocatedCost,
          r.profit,
          r.marginPercent ?? '',
        ]),
      );
    },
  });

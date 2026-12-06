import {
  agingReportDto,
  dashboardDto,
  lossReportDto,
  productionReportDto,
  salesReportDto,
} from '@linenflow/shared';
import { z } from 'zod';
import { ApiRouter } from '../../lib/api-router.js';
import { auditByUser } from '../../lib/audit.js';
import { sendCsv } from '../../lib/csv.js';
import { formatDateOnly } from '../../lib/dates.js';
import { badRequest } from '../../lib/errors.js';
import { requestMeta } from '../../lib/request-meta.js';
import * as reports from './reports.service.js';

const period = z.object({ from: z.iso.date(), to: z.iso.date() });
const asOfQuery = z.object({
  asOf: z.iso
    .date()
    .optional()
    .transform((v) => v ?? formatDateOnly(new Date())),
});

export const dashboardRouter = new ApiRouter('/dashboard', 'Reports').route({
  method: 'get',
  path: '/',
  summary: 'Operational dashboard',
  description:
    'Each section is returned only when the user holds the permission behind it (orders, logistics, linen tracking, invoices); otherwise it is null.',
  response: dashboardDto,
  handler: ({ auth }) => reports.dashboard(auth),
});

const REPORTS = ['sales', 'aging', 'production', 'linen-loss'] as const;

export const reportsRouter = new ApiRouter('/reports', 'Reports')
  .route({
    method: 'get',
    path: '/sales',
    summary: 'Invoiced, paid and outstanding by customer',
    permission: 'reports.view',
    query: period,
    response: salesReportDto,
    handler: ({ auth, query }) => reports.salesReport(auth, query),
  })
  .route({
    method: 'get',
    path: '/aging',
    summary: 'Receivables aging by customer',
    permission: 'reports.view',
    query: asOfQuery,
    response: agingReportDto,
    handler: ({ auth, query }) => reports.agingReport(auth, query.asOf),
  })
  .route({
    method: 'get',
    path: '/production',
    summary: 'Throughput, turnaround and on-time delivery',
    permission: 'reports.view',
    query: period,
    response: productionReportDto,
    handler: ({ auth, query }) => reports.productionReport(auth, query),
  })
  .route({
    method: 'get',
    path: '/linen-loss',
    summary: 'Shortages, damage and loss rate by customer',
    permission: 'reports.view',
    query: period,
    response: lossReportDto,
    handler: ({ auth, query }) => reports.lossReport(auth, query),
  })
  .route({
    method: 'get',
    path: '/:report/export',
    summary: 'Export a report as CSV',
    permission: 'reports.export',
    params: z.object({ report: z.enum(REPORTS) }),
    query: z.object({
      from: z.iso.date().optional(),
      to: z.iso.date().optional(),
      asOf: z.iso.date().optional(),
    }),
    handler: async ({ req, res, auth, params, query }) => {
      let header: string[];
      let rows: unknown[][];
      let label: string;
      if (params.report === 'aging') {
        const r = await reports.agingReport(auth, query.asOf ?? formatDateOnly(new Date()));
        label = `aging-${r.asOf}`;
        header = [
          'customer_code',
          'customer',
          'currency',
          'current',
          '1_30',
          '31_60',
          '61_90',
          'over_90',
          'total',
        ];
        rows = r.rows.map((x) => [
          x.customer.code,
          x.customer.name,
          x.currency,
          x.current,
          x.days1to30,
          x.days31to60,
          x.days61to90,
          x.over90,
          x.total,
        ]);
      } else {
        if (!query.from || !query.to) throw badRequest('Choose a period (from and to)');
        const range = { from: query.from, to: query.to };
        label = `${params.report}-${range.from}-${range.to}`;
        if (params.report === 'sales') {
          const r = await reports.salesReport(auth, range);
          header = [
            'customer_code',
            'customer',
            'currency',
            'invoices',
            'invoiced',
            'paid',
            'outstanding',
          ];
          rows = r.rows.map((x) => [
            x.customer.code,
            x.customer.name,
            x.currency,
            x.invoiceCount,
            x.invoiced,
            x.paid,
            x.outstanding,
          ]);
        } else if (params.report === 'production') {
          const r = await reports.productionReport(auth, range);
          header = ['date', 'orders_received', 'orders_delivered'];
          rows = r.byDay.map((d) => [d.date, d.received, d.delivered]);
        } else {
          const r = await reports.lossReport(auth, range);
          header = [
            'customer_code',
            'customer',
            'pieces_received',
            'shortage',
            'damaged',
            'stained',
            'lost',
            'loss_rate_pct',
            'contract_max_pct',
            'over_threshold',
          ];
          rows = r.rows.map((x) => [
            x.customer.code,
            x.customer.name,
            x.piecesReceived,
            x.shortage,
            x.damaged,
            x.stained,
            x.lost,
            x.lossRatePct,
            x.contractMaxLossRatePct,
            x.overThreshold ? 'yes' : 'no',
          ]);
        }
      }
      await auditByUser(
        auth.db,
        auth,
        requestMeta(req),
        'report.exported',
        'report',
        params.report,
        {
          rows: rows.length,
          ...query,
        },
      );
      sendCsv(res, `${label}.csv`, header, rows);
    },
  });

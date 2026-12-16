/**
 * Bills recurring invoice schedules whose billing day has come, across tenants, from the API
 * process (see `modules/finance/recurring-invoices.service.ts`). Each period is billed once
 * even when runs overlap; a failed period is retried on the next run.
 */
import { scheduleJob } from '../lib/jobs.js';
import { logger } from '../lib/logger.js';
import { runRecurringInvoices } from '../modules/finance/recurring-invoices.service.js';

const INTERVAL_MS = 30 * 60 * 1000;

export function startRecurringInvoices(): () => void {
  return scheduleJob(
    'recurring-invoices',
    INTERVAL_MS,
    async () => {
      const s = await runRecurringInvoices();
      if (s.created || s.skipped || s.failed) logger.info(s, 'recurring invoices billed');
      return { ...s };
    },
    120_000,
  );
}

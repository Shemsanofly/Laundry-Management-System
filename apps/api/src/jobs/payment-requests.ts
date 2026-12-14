/**
 * The `payment-requests` job (every minute, one API instance at a time): asks providers that
 * support status queries about mobile-money requests still open after 2 minutes, and expires
 * requests the customer did not approve in time. The work is `runPaymentRequestJob` in the
 * payment-collection module, so tests can call it directly.
 */
import { scheduleJob } from '../lib/jobs.js';
import { logger } from '../lib/logger.js';
import { runPaymentRequestJob } from '../modules/payment-collection/settlement.js';

const INTERVAL_MS = 60_000;

export function startPaymentRequestJob(): () => void {
  return scheduleJob(
    'payment-requests',
    INTERVAL_MS,
    async () => {
      const s = await runPaymentRequestJob();
      if (s.settled || s.expired) logger.info(s, 'payment requests reconciled');
      return { ...s };
    },
    75_000,
  );
}

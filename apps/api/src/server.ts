import { createServer } from 'node:http';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { startMaintenanceReminders } from './jobs/maintenance-reminders.js';
import { startPaymentRequestJob } from './jobs/payment-requests.js';
import { startRecurringInvoices } from './jobs/recurring-invoices.js';
import { startReminders } from './jobs/reminders.js';
import { startSubscriptionLifecycle } from './jobs/subscription-lifecycle.js';
import { startOutboundMessages } from './modules/messaging/outbound.job.js';
import { logger } from './lib/logger.js';
import { syncPermissionCatalog } from './lib/permission-sync.js';
import { prisma } from './lib/prisma.js';
import { markShuttingDown } from './modules/health/health.routes.js';
import { initRealtime, realtime } from './realtime/realtime.js';

async function main() {
  await prisma.$connect();
  await syncPermissionCatalog();

  const app = createApp();
  const server = createServer(app);
  server.keepAliveTimeout = 65_000; // above typical load-balancer idle timeouts
  server.headersTimeout = 66_000;
  initRealtime(server);
  const stopMaintenanceReminders = startMaintenanceReminders();
  const stopReminders = startReminders();
  const stopSubscriptionLifecycle = startSubscriptionLifecycle();
  const stopOutboundMessages = startOutboundMessages();
  const stopPaymentRequestJob = startPaymentRequestJob();
  const stopRecurringInvoices = startRecurringInvoices();

  server.listen(env.PORT, env.HOST, () => {
    logger.info({ port: env.PORT, env: env.NODE_ENV }, 'LinenFlow API listening');
  });

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    logger.info({ signal }, 'shutting down gracefully');
    markShuttingDown();
    stopMaintenanceReminders();
    stopReminders();
    stopSubscriptionLifecycle();
    stopOutboundMessages();
    stopPaymentRequestJob();
    stopRecurringInvoices();
    const force = setTimeout(() => {
      logger.error('forced shutdown after timeout');
      process.exit(1);
    }, 20_000);
    force.unref();
    try {
      await realtime.close();
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
      await prisma.$disconnect();
      logger.info('shutdown complete');
      process.exit(0);
    } catch (err) {
      logger.error({ err }, 'error during shutdown');
      process.exit(1);
    }
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) =>
    logger.error({ err: reason }, 'unhandled promise rejection'),
  );
}

main().catch((err) => {
  logger.fatal({ err }, 'failed to start');
  process.exit(1);
});

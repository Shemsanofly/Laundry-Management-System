import { afterAll, beforeAll } from 'vitest';
import { Prisma } from '@prisma/client';
import { setEmailSender, type EmailMessage } from '../src/integrations/email/email.js';
import { syncPermissionCatalog } from '../src/lib/permission-sync.js';
import { prisma } from '../src/lib/prisma.js';

/** In-memory outbox so tests can read emails (e.g. password reset links). */
export const outbox: EmailMessage[] = [];
setEmailSender({ enabled: true, send: async (m) => void outbox.push(m) });

beforeAll(async () => {
  await syncPermissionCatalog();
  const plans = [
    { code: 'starter', name: 'Starter', maxBranches: 1, maxUsers: 3 },
    { code: 'professional', name: 'Professional', maxBranches: 5, maxUsers: 50 },
  ];
  for (const p of plans) {
    await prisma.subscriptionPlan.upsert({
      where: { code: p.code },
      update: {},
      create: { ...p, monthlyPrice: new Prisma.Decimal('10.00'), features: {} },
    });
  }
});

afterAll(async () => {
  await prisma.$disconnect();
});

import { featureSet, TENANT_FEATURES } from '@linenflow/shared';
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
  const none = featureSet({});
  const plans = [
    // Small limits for limit tests; includes the portal so portal-account limits can be tested.
    {
      code: 'starter',
      name: 'Starter',
      maxBranches: 1,
      maxUsers: 3,
      features: { ...none, customerPortal: true },
    },
    {
      code: 'professional',
      name: 'Professional',
      maxBranches: 5,
      maxUsers: 50,
      features: Object.fromEntries(TENANT_FEATURES.map((f) => [f, true])),
    },
    // No plan features at all: for feature-gating tests.
    { code: 'basic', name: 'Basic', maxBranches: 2, maxUsers: 10, features: none },
  ];
  for (const p of plans) {
    await prisma.subscriptionPlan.upsert({
      where: { code: p.code },
      update: { features: p.features },
      create: { ...p, monthlyPrice: new Prisma.Decimal('10.00') },
    });
  }
});

afterAll(async () => {
  await prisma.$disconnect();
});

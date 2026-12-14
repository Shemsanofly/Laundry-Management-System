/**
 * DEVELOPMENT / DEMO SEED — creates subscription plans, the permission catalog, a platform admin
 * and two demo laundry workspaces with one account per default role. The first workspace also gets
 * demo operations data (see seed-operations.ts).
 *
 * Demo data exists ONLY through this script. With NODE_ENV=production it only seeds the plans and
 * the permission catalog (safe and idempotent) and never creates demo workspaces or accounts.
 *
 *   pnpm db:seed
 */
import { DEFAULT_ROLES } from '@linenflow/shared';
import { PrismaClient } from '@prisma/client';
import { seedDefaultPlans } from '../src/lib/default-plans.js';
import { hashPassword } from '../src/lib/password.js';
import { syncPermissionCatalog } from '../src/lib/permission-sync.js';
import { provisionTenant } from '../src/modules/tenant/provisioning.js';
import { seedOperations } from './seed-operations.js';
import { seedPlatformDemo } from './seed-platform.js';
import { seedPortal } from './seed-portal.js';
import { seedProduction } from './seed-production.js';

const prisma = new PrismaClient();
const DEMO_PASSWORD = 'LinenFlow#2026';
const isProduction = process.env.NODE_ENV === 'production';

const ROLE_USERS: Record<
  string,
  { name: string; email: string; jobTitle: string; branch?: 'STN' | 'NGW' }
> = {
  branch_manager: {
    name: 'Asha Mwinyi',
    email: 'manager@zanzibar-linen.test',
    jobTitle: 'Branch Manager',
    branch: 'STN',
  },
  receptionist: {
    name: 'Fatma Juma',
    email: 'reception@zanzibar-linen.test',
    jobTitle: 'Front Desk',
    branch: 'STN',
  },
  production_supervisor: {
    name: 'Hamisi Bakari',
    email: 'supervisor@zanzibar-linen.test',
    jobTitle: 'Production Supervisor',
    branch: 'STN',
  },
  laundry_operator: {
    name: 'Salum Omar',
    email: 'operator@zanzibar-linen.test',
    jobTitle: 'Washer Operator',
    branch: 'STN',
  },
  qc_officer: {
    name: 'Mwanaisha Said',
    email: 'qc@zanzibar-linen.test',
    jobTitle: 'QC Officer',
    branch: 'STN',
  },
  driver: {
    name: 'Juma Haji',
    email: 'driver@zanzibar-linen.test',
    jobTitle: 'Driver',
    branch: 'STN',
  },
  accountant: { name: 'Zuhura Ali', email: 'accounts@zanzibar-linen.test', jobTitle: 'Accountant' },
};

async function seedPlans() {
  await seedDefaultPlans(prisma);
}

async function seedPlatformAdmin() {
  // Two-step verification is mandatory for operators: it is set up at the first sign-in.
  await prisma.platformUser.upsert({
    where: { email: 'platform@linenflow.test' },
    update: {},
    create: {
      email: 'platform@linenflow.test',
      name: 'Platform Admin',
      role: 'SUPER_ADMIN',
      passwordHash: await hashPassword(DEMO_PASSWORD),
    },
  });
}

/** The main demo workspace is a paying customer: an active monthly subscription. */
async function activateDemoSubscription(tenantId: string) {
  const now = new Date();
  const periodEnd = new Date(now.getTime() + 30 * 24 * 3600 * 1000);
  await prisma.subscription.updateMany({
    where: { tenantId },
    data: { status: 'ACTIVE', currentPeriodStart: now, currentPeriodEnd: periodEnd },
  });
  await prisma.tenant.update({ where: { id: tenantId }, data: { status: 'ACTIVE' } });
}

async function seedDemoTenant() {
  const existing = await prisma.tenant.findUnique({ where: { slug: 'zanzibar-linen' } });
  if (existing) {
    console.log('  demo workspace "zanzibar-linen" already exists — skipping accounts');
    return existing.id;
  }
  const { tenant } = await provisionTenant({
    name: 'Zanzibar Linen Services',
    slug: 'zanzibar-linen',
    owner: {
      name: 'Khamis Suleiman',
      email: 'owner@zanzibar-linen.test',
      password: DEMO_PASSWORD,
      phone: '+255777123456',
    },
    planCode: 'professional',
    trialDays: 30,
    mainBranch: { code: 'STN', name: 'Stone Town', city: 'Zanzibar City' },
    actor: { type: 'SYSTEM' },
  });

  await activateDemoSubscription(tenant.id);
  await prisma.tenant.update({
    where: { id: tenant.id },
    data: {
      legalName: 'Zanzibar Linen Services Ltd',
      address: 'Malindi Road, Stone Town',
      city: 'Zanzibar City',
      brandColor: '#0D9488',
    },
  });
  const nungwi = await prisma.branch.create({
    data: {
      tenantId: tenant.id,
      code: 'NGW',
      name: 'Nungwi',
      city: 'Nungwi',
      address: 'Nungwi Main Road',
    },
  });
  const stoneTown = await prisma.branch.findUniqueOrThrow({
    where: { tenantId_code: { tenantId: tenant.id, code: 'STN' } },
  });

  const roles = await prisma.role.findMany({ where: { tenantId: tenant.id } });
  const passwordHash = await hashPassword(DEMO_PASSWORD);
  for (const def of DEFAULT_ROLES) {
    const info = ROLE_USERS[def.key];
    if (!info) continue;
    const role = roles.find((r) => r.key === def.key)!;
    const user = await prisma.user.create({
      data: {
        tenantId: tenant.id,
        roleId: role.id,
        email: info.email,
        name: info.name,
        jobTitle: info.jobTitle,
        passwordHash,
      },
    });
    if (info.branch) {
      await prisma.userBranch.create({
        data: {
          tenantId: tenant.id,
          userId: user.id,
          branchId: info.branch === 'STN' ? stoneTown.id : nungwi.id,
        },
      });
    }
  }
  console.log('  demo workspace "zanzibar-linen" created');
  return tenant.id;
}

async function seedSecondTenant() {
  // A second workspace makes tenant isolation visible during development.
  if (await prisma.tenant.findUnique({ where: { slug: 'pemba-laundry' } })) return;
  await provisionTenant({
    name: 'Pemba Laundry Co.',
    slug: 'pemba-laundry',
    owner: { name: 'Rehema Khamis', email: 'owner@pemba-laundry.test', password: DEMO_PASSWORD },
    planCode: 'starter',
    trialDays: 14,
    mainBranch: { code: 'CHK', name: 'Chake Chake', city: 'Chake Chake' },
    actor: { type: 'SYSTEM' },
  });
  console.log('  demo workspace "pemba-laundry" created');
}

async function main() {
  console.log('Seeding LinenFlow…');
  await syncPermissionCatalog();
  await seedPlans();
  console.log('  subscription plans and permission catalog ready');

  if (isProduction) {
    console.log(
      '  NODE_ENV=production: only plans and permissions were seeded; demo accounts are never created.',
    );
    return;
  }
  await seedPlatformAdmin();
  const demoTenantId = await seedDemoTenant();
  await seedOperations(prisma, demoTenantId);
  await seedProduction(prisma, demoTenantId);
  await seedPortal(prisma, demoTenantId, DEMO_PASSWORD);
  await seedSecondTenant();
  await seedPlatformDemo(prisma, demoTenantId);
  console.log(`\nDemo accounts (development only) — password for all: ${DEMO_PASSWORD}`);
  console.log(
    '  workspace zanzibar-linen: owner@, manager@, reception@, supervisor@, operator@, qc@, driver@, accounts@ (zanzibar-linen.test)',
  );
  console.log('  customer portal (zanzibar-linen): portal@shangani-heritage.test');
  console.log('  workspace pemba-laundry:  owner@pemba-laundry.test (on a trial)');
  console.log(
    '  platform console (/platform): platform@linenflow.test — set up an authenticator app at first sign-in',
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

/**
 * DEVELOPMENT / DEMO SEED — creates subscription plans, the permission catalog, a platform admin
 * and two demo laundry workspaces with one account per default role.
 *
 * Demo data exists ONLY through this script. With NODE_ENV=production it only seeds the plans and
 * the permission catalog (safe and idempotent) and never creates demo workspaces or accounts.
 *
 *   pnpm db:seed
 */
import { DEFAULT_ROLES } from '@linenflow/shared';
import { PrismaClient, Prisma } from '@prisma/client';
import { hashPassword } from '../src/lib/password.js';
import { syncPermissionCatalog } from '../src/lib/permission-sync.js';
import { provisionTenant } from '../src/modules/tenant/provisioning.js';

const prisma = new PrismaClient();
const DEMO_PASSWORD = 'LinenFlow#2026';
const isProduction = process.env.NODE_ENV === 'production';

const PLANS: Prisma.SubscriptionPlanCreateInput[] = [
  {
    code: 'starter',
    name: 'Starter',
    description: 'One branch and a small team getting started with digital operations.',
    currency: 'USD',
    monthlyPrice: new Prisma.Decimal('49.00'),
    maxBranches: 1,
    maxUsers: 10,
    features: { customerPortal: false, advancedReports: false, offlineMode: true, api: false },
    sortOrder: 1,
  },
  {
    code: 'professional',
    name: 'Professional',
    description: 'Multi-branch laundries serving hotels and resorts.',
    currency: 'USD',
    monthlyPrice: new Prisma.Decimal('149.00'),
    maxBranches: 5,
    maxUsers: 50,
    features: { customerPortal: true, advancedReports: true, offlineMode: true, api: false },
    sortOrder: 2,
  },
  {
    code: 'enterprise',
    name: 'Enterprise',
    description: 'Large operations with custom limits and integrations.',
    currency: 'USD',
    monthlyPrice: new Prisma.Decimal('399.00'),
    maxBranches: 50,
    maxUsers: 500,
    features: { customerPortal: true, advancedReports: true, offlineMode: true, api: true },
    sortOrder: 3,
  },
];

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
    branch: 'NGW',
  },
  accountant: { name: 'Zuhura Ali', email: 'accounts@zanzibar-linen.test', jobTitle: 'Accountant' },
};

async function seedPlans() {
  for (const plan of PLANS) {
    await prisma.subscriptionPlan.upsert({ where: { code: plan.code }, update: {}, create: plan });
  }
}

async function seedPlatformAdmin() {
  await prisma.platformUser.upsert({
    where: { email: 'platform@linenflow.test' },
    update: {},
    create: {
      email: 'platform@linenflow.test',
      name: 'Platform Admin',
      passwordHash: await hashPassword(DEMO_PASSWORD),
    },
  });
}

async function seedDemoTenant() {
  const existing = await prisma.tenant.findUnique({ where: { slug: 'zanzibar-linen' } });
  if (existing) {
    console.log('  demo workspace "zanzibar-linen" already exists — skipping');
    return;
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
  await seedDemoTenant();
  await seedSecondTenant();
  console.log(`\nDemo accounts (development only) — password for all: ${DEMO_PASSWORD}`);
  console.log(
    '  workspace zanzibar-linen: owner@, manager@, reception@, supervisor@, operator@, qc@, driver@, accounts@ (zanzibar-linen.test)',
  );
  console.log('  workspace pemba-laundry:  owner@pemba-laundry.test');
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

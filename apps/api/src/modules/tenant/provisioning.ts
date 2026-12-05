import { DEFAULT_ROLES, type SignupInput } from '@linenflow/shared';
import { recordAudit, type AuditActor } from '../../lib/audit.js';
import { conflict, validationError } from '../../lib/errors.js';
import { hashPassword } from '../../lib/password.js';
import { isUniqueViolation, prisma } from '../../lib/prisma.js';
import type { RequestMeta } from '../../lib/request-meta.js';

/** Slugs that would collide with routes or be confusing as workspace names. */
const RESERVED_SLUGS = new Set([
  'admin',
  'api',
  'app',
  'auth',
  'billing',
  'help',
  'linenflow',
  'login',
  'platform',
  'portal',
  'root',
  'signup',
  'status',
  'support',
  'system',
  'www',
]);

export interface ProvisionTenantInput {
  name: string;
  slug: string;
  owner: { name: string; email: string; password: string; phone?: string | null };
  planCode?: string;
  trialDays: number;
  mainBranch?: { code: string; name: string; city?: string | null };
  actor?: AuditActor;
  meta?: RequestMeta;
}

/**
 * Creates a complete, ready-to-use workspace in one transaction: tenant, settings, default roles,
 * owner account, main branch and a trial subscription.
 */
export async function provisionTenant(input: ProvisionTenantInput) {
  if (RESERVED_SLUGS.has(input.slug))
    throw validationError([{ path: 'workspace', message: 'This address is reserved' }]);

  const plan = await prisma.subscriptionPlan.findUnique({
    where: { code: input.planCode ?? 'starter' },
  });
  if (!plan) throw new Error(`Subscription plan "${input.planCode ?? 'starter'}" is not seeded`);

  const passwordHash = await hashPassword(input.owner.password);
  const now = new Date();
  const trialEndsAt = new Date(now.getTime() + input.trialDays * 24 * 3600 * 1000);

  try {
    return await prisma.$transaction(async (tx) => {
      const tenant = await tx.tenant.create({
        data: {
          name: input.name,
          slug: input.slug,
          status: 'TRIAL',
          email: input.owner.email,
          phone: input.owner.phone ?? null,
        },
      });
      await tx.tenantSettings.create({ data: { tenantId: tenant.id } });

      let ownerRoleId = '';
      for (const def of DEFAULT_ROLES) {
        const role = await tx.role.create({
          data: {
            tenantId: tenant.id,
            key: def.key,
            name: def.name,
            description: def.description,
            audience: def.audience,
            isSystem: true,
            isProtected: def.isProtected,
          },
        });
        if (def.permissions.length) {
          await tx.rolePermission.createMany({
            data: def.permissions.map((permissionKey) => ({ roleId: role.id, permissionKey })),
          });
        }
        if (def.key === 'owner') ownerRoleId = role.id;
      }

      const branch = await tx.branch.create({
        data: {
          tenantId: tenant.id,
          code: input.mainBranch?.code ?? 'MAIN',
          name: input.mainBranch?.name ?? 'Main Branch',
          city: input.mainBranch?.city ?? null,
        },
      });

      const owner = await tx.user.create({
        data: {
          tenantId: tenant.id,
          roleId: ownerRoleId,
          email: input.owner.email,
          name: input.owner.name,
          phone: input.owner.phone ?? null,
          jobTitle: 'Owner',
          passwordHash,
        },
      });

      await tx.subscription.create({
        data: {
          tenantId: tenant.id,
          planId: plan.id,
          status: 'TRIALING',
          trialEndsAt,
          currentPeriodEnd: trialEndsAt,
        },
      });

      await recordAudit(tx, {
        tenantId: tenant.id,
        actor: input.actor ?? { type: 'USER', userId: owner.id },
        action: 'tenant.created',
        entityType: 'tenant',
        entityId: tenant.id,
        changes: {
          name: tenant.name,
          slug: tenant.slug,
          plan: plan.code,
          trialEndsAt: trialEndsAt.toISOString(),
        },
        meta: input.meta,
      });

      return { tenant, owner, branch };
    });
  } catch (err) {
    if (isUniqueViolation(err, 'slug')) {
      throw conflict('This workspace address is already taken', 'WORKSPACE_TAKEN');
    }
    throw err;
  }
}

export function signupToProvisionInput(
  input: SignupInput,
  trialDays: number,
  meta: RequestMeta,
): ProvisionTenantInput {
  return {
    name: input.companyName,
    slug: input.workspace,
    owner: {
      name: input.ownerName,
      email: input.email,
      password: input.password,
      phone: input.phone ?? null,
    },
    trialDays,
    meta,
  };
}

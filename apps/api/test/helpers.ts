import { randomBytes } from 'node:crypto';
import type { SystemRoleKey } from '@linenflow/shared';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/lib/password.js';
import { prisma } from '../src/lib/prisma.js';
import { provisionTenant } from '../src/modules/tenant/provisioning.js';

export const app = createApp();
export const PASSWORD = 'Correct-horse-42';

export function uniqueSlug(prefix: string) {
  return `${prefix}-${randomBytes(4).toString('hex')}`;
}

export async function createTenant(prefix = 't', planCode = 'professional') {
  const slug = uniqueSlug(prefix);
  const email = `owner@${slug}.test`;
  const { tenant, owner, branch } = await provisionTenant({
    name: `Tenant ${slug}`,
    slug,
    owner: { name: 'Owner', email, password: PASSWORD },
    planCode,
    trialDays: 14,
  });
  return { tenant, owner, branch, slug, email };
}

let passwordHash: string | null = null;

export async function createUser(
  tenantId: string,
  roleKey: SystemRoleKey | { roleId: string },
  /** A portal (`customer`) account without `customerId` gets a new customer of its own. */
  opts: { branchIds?: string[]; email?: string; customerId?: string } = {},
) {
  passwordHash ??= await hashPassword(PASSWORD);
  const roleId =
    typeof roleKey === 'string'
      ? (
          await prisma.role.findUniqueOrThrow({
            where: { tenantId_key: { tenantId, key: roleKey } },
          })
        ).id
      : roleKey.roleId;
  const email =
    opts.email ??
    `${typeof roleKey === 'string' ? roleKey : 'custom'}-${randomBytes(3).toString('hex')}@example.test`;
  const role = await prisma.role.findUniqueOrThrow({ where: { id: roleId } });
  let customerId: string | null = null;
  if (role.audience === 'CUSTOMER') {
    customerId =
      opts.customerId ??
      (
        await prisma.customer.create({
          data: {
            tenantId,
            code: `C${randomBytes(3).toString('hex').toUpperCase()}`,
            name: `Customer of ${email}`,
          },
        })
      ).id;
  }
  const user = await prisma.user.create({
    data: { tenantId, roleId, email, name: `User ${email}`, passwordHash, customerId },
  });
  for (const branchId of opts.branchIds ?? []) {
    await prisma.userBranch.create({ data: { tenantId, userId: user.id, branchId } });
  }
  return user;
}

export interface Session {
  token: string;
  cookies: string[];
  csrf: string;
  auth: (r: request.Test) => request.Test;
}

export function cookieValue(cookies: string[], name: string): string | undefined {
  const c = cookies.find((x) => x.startsWith(`${name}=`));
  return c?.split(';')[0]?.slice(name.length + 1);
}

export function sessionFrom(res: request.Response): Session {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  const cookies = (raw ?? []).map((c) => c.split(';')[0]!);
  const token = res.body.accessToken as string;
  const csrf = cookieValue(cookies, 'lf_csrf') ?? '';
  return { token, cookies, csrf, auth: (r) => r.set('Authorization', `Bearer ${token}`) };
}

export async function login(
  workspace: string,
  email: string,
  password = PASSWORD,
): Promise<Session> {
  const res = await request(app).post('/api/v1/auth/login').send({ workspace, email, password });
  if (res.status !== 200)
    throw new Error(`login failed: ${res.status} ${JSON.stringify(res.body)}`);
  return sessionFrom(res);
}

export async function loginAs(workspace: string, user: { email: string }) {
  return login(workspace, user.email);
}

export function api() {
  return request(app);
}

/**
 * Manages platform operators (the people who use the platform console) from the server.
 * Every change is written to the audit log as a SYSTEM action.
 *
 *   pnpm operator list
 *   pnpm operator create --email ops@example.com --name "Asha Ops" --role SUPER_ADMIN --password-stdin
 *   pnpm operator reset-2fa --email ops@example.com   # lost phone: set it up again at next sign-in
 *   pnpm operator unlock --email ops@example.com
 *   pnpm operator disable --email ops@example.com
 *   pnpm operator enable --email ops@example.com
 *
 * In a production container use `node dist/scripts/operator.js …` instead of `pnpm operator`.
 * The password is read from standard input (`--password-stdin`), never from the command line,
 * so it does not end up in the shell history or the process list.
 */
import { parseArgs } from 'node:util';
import {
  emailSchema,
  passwordSchema,
  PLATFORM_ROLES,
  type PlatformRole,
  type AuditAction,
} from '@linenflow/shared';
import { recordAudit } from '../lib/audit.js';
import { hashPassword } from '../lib/password.js';
import { prisma } from '../lib/prisma.js';

const meta = { ip: null, userAgent: 'linenflow-operator-cli', requestId: null };

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks)
    .toString('utf8')
    .replace(/\r?\n$/, '');
}

async function findOperator(email: string | undefined) {
  const parsed = emailSchema.safeParse(email ?? '');
  if (!parsed.success) fail('Give the operator with --email');
  const user = await prisma.platformUser.findUnique({ where: { email: parsed.data } });
  if (!user) fail(`No operator with the email ${parsed.data}`);
  return user;
}

async function audit(
  action: AuditAction,
  platformUserId: string,
  changes?: Record<string, unknown>,
) {
  await recordAudit(prisma, {
    tenantId: null,
    actor: { type: 'SYSTEM' },
    action,
    entityType: 'platform_user',
    entityId: platformUserId,
    changes: { ...changes, via: 'cli' },
    meta,
  });
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const { values } = parseArgs({
    args: rest,
    options: {
      email: { type: 'string' },
      name: { type: 'string' },
      role: { type: 'string' },
      'password-stdin': { type: 'boolean', default: false },
    },
  });

  switch (command) {
    case 'list': {
      const users = await prisma.platformUser.findMany({ orderBy: { email: 'asc' } });
      for (const u of users) {
        const flags = [
          u.isActive ? 'active' : 'disabled',
          u.twoFactorEnabled ? '2fa' : '2fa-not-set-up',
          u.lockedUntil && u.lockedUntil > new Date() ? 'locked' : null,
        ].filter(Boolean);
        console.log(`${u.email}\t${u.role}\t${u.name}\t${flags.join(',')}`);
      }
      return;
    }
    case 'create': {
      const email = emailSchema.safeParse(values.email ?? '');
      if (!email.success) fail('Give a valid --email');
      const name = values.name?.trim();
      if (!name || name.length < 2) fail('Give the operator a --name');
      const role = values.role as PlatformRole;
      if (!PLATFORM_ROLES.includes(role))
        fail(`--role must be one of ${PLATFORM_ROLES.join(', ')}`);
      if (!values['password-stdin']) fail('Pipe the password in and pass --password-stdin');
      const password = passwordSchema.safeParse(await readStdin());
      if (!password.success) fail(`Password: ${password.error.issues[0]?.message ?? 'invalid'}`);
      if (await prisma.platformUser.findUnique({ where: { email: email.data } }))
        fail(`An operator with the email ${email.data} already exists`);
      const user = await prisma.platformUser.create({
        data: {
          email: email.data,
          name,
          role,
          passwordHash: await hashPassword(password.data),
        },
      });
      await audit('platform.operator.created', user.id, { email: user.email, role });
      console.log(
        `Created ${user.email} (${role}). Two-step verification is set up at the first sign-in.`,
      );
      return;
    }
    case 'reset-2fa': {
      const user = await findOperator(values.email);
      await prisma.$transaction([
        prisma.platformUser.update({
          where: { id: user.id },
          data: { twoFactorEnabled: false, twoFactorSecretEnc: null, twoFactorLastUsedStep: null },
        }),
        prisma.platformSession.updateMany({
          where: { platformUserId: user.id, revokedAt: null },
          data: { revokedAt: new Date(), revokeReason: '2fa_reset' },
        }),
      ]);
      await audit('platform.operator.2fa_reset', user.id);
      console.log(`Two-step verification reset for ${user.email}; all their sessions were ended.`);
      return;
    }
    case 'unlock': {
      const user = await findOperator(values.email);
      await prisma.platformUser.update({
        where: { id: user.id },
        data: { lockedUntil: null, failedLoginCount: 0 },
      });
      await audit('platform.operator.unlocked', user.id);
      console.log(`Unlocked ${user.email}.`);
      return;
    }
    case 'disable':
    case 'enable': {
      const user = await findOperator(values.email);
      const isActive = command === 'enable';
      await prisma.$transaction([
        prisma.platformUser.update({ where: { id: user.id }, data: { isActive } }),
        ...(isActive
          ? []
          : [
              prisma.platformSession.updateMany({
                where: { platformUserId: user.id, revokedAt: null },
                data: { revokedAt: new Date(), revokeReason: 'operator_disabled' },
              }),
            ]),
      ]);
      await audit(isActive ? 'platform.operator.enabled' : 'platform.operator.disabled', user.id);
      console.log(`${isActive ? 'Enabled' : 'Disabled'} ${user.email}.`);
      return;
    }
    default:
      fail('Usage: operator <list|create|reset-2fa|unlock|disable|enable> [--email …]');
  }
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

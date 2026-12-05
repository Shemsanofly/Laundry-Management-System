/**
 * Operator CLI: creates a laundry workspace and its owner account (for deployments where public
 * sign-up is disabled). The owner's password is read from the OWNER_PASSWORD environment variable
 * so it never appears in shell history or process listings.
 *
 *   OWNER_PASSWORD='…' node dist/scripts/create-workspace.js \
 *     --name "Zanzibar Linen Services" --workspace zanzibar-linen \
 *     --owner-name "Khamis Suleiman" --owner-email owner@example.com [--plan professional] [--trial-days 14]
 */
import { parseArgs } from 'node:util';
import { emailSchema, passwordSchema, slugSchema } from '@linenflow/shared';
import { z } from 'zod';
import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { provisionTenant } from '../modules/tenant/provisioning.js';

const { values } = parseArgs({
  options: {
    name: { type: 'string' },
    workspace: { type: 'string' },
    'owner-name': { type: 'string' },
    'owner-email': { type: 'string' },
    plan: { type: 'string', default: 'starter' },
    'trial-days': { type: 'string', default: String(env.TRIAL_DAYS) },
  },
});

const input = z
  .object({
    name: z.string().trim().min(2).max(120),
    workspace: slugSchema,
    ownerName: z.string().trim().min(2).max(120),
    ownerEmail: emailSchema,
    password: passwordSchema,
    plan: z.string().min(1),
    trialDays: z.coerce.number().int().min(0).max(365),
  })
  .safeParse({
    name: values.name,
    workspace: values.workspace,
    ownerName: values['owner-name'],
    ownerEmail: values['owner-email'],
    password: process.env.OWNER_PASSWORD,
    plan: values.plan,
    trialDays: values['trial-days'],
  });

async function main() {
  if (!input.success) {
    console.error('Invalid arguments:');
    for (const issue of input.error.issues)
      console.error(`  ${issue.path.join('.') || 'input'}: ${issue.message}`);
    console.error('The password must be supplied in the OWNER_PASSWORD environment variable.');
    process.exitCode = 2;
    return;
  }
  const v = input.data;
  const { tenant } = await provisionTenant({
    name: v.name,
    slug: v.workspace,
    owner: { name: v.ownerName, email: v.ownerEmail, password: v.password },
    planCode: v.plan,
    trialDays: v.trialDays,
    actor: { type: 'SYSTEM' },
  });
  console.log(`Workspace "${tenant.slug}" created. The owner can now sign in.`);
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

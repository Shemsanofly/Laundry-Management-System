import { randomBytes } from 'node:crypto';
import type { PlatformRole } from '@linenflow/shared';
import { authenticator } from 'otplib';
import type request from 'supertest';
import { decryptSecret, encryptSecret } from '../src/lib/crypto.js';
import { hashPassword } from '../src/lib/password.js';
import { prisma } from '../src/lib/prisma.js';
import { api, cookieValue, PASSWORD } from './helpers.js';

export const PLATFORM = '/api/platform/v1';

export interface PlatformSession {
  token: string;
  cookies: string[];
  csrf: string;
  operatorId: string;
  auth: (r: request.Test) => request.Test;
}

let passwordHash: string | null = null;

/**
 * Creates an operator. With `enrolled` (the default) two-step verification is already set up, so
 * `platformLogin` can sign in; without it the first sign-in goes through setup.
 */
export async function createOperator(
  role: PlatformRole = 'SUPER_ADMIN',
  opts: { enrolled?: boolean; email?: string } = {},
) {
  passwordHash ??= await hashPassword(PASSWORD);
  const enrolled = opts.enrolled ?? true;
  return prisma.platformUser.create({
    data: {
      email: opts.email ?? `op-${randomBytes(4).toString('hex')}@platform.test`,
      name: `Operator ${role}`,
      role,
      passwordHash,
      twoFactorEnabled: enrolled,
      twoFactorSecretEnc: enrolled ? encryptSecret(authenticator.generateSecret(20)) : null,
    },
  });
}

/** The current code of an operator's authenticator, with the replay guard cleared. */
export async function currentCode(operatorId: string): Promise<string> {
  const user = await prisma.platformUser.update({
    where: { id: operatorId },
    data: { twoFactorLastUsedStep: null },
  });
  return authenticator.generate(decryptSecret(user.twoFactorSecretEnc!));
}

export function platformSessionFrom(res: request.Response, operatorId: string): PlatformSession {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  const cookies = (raw ?? []).map((c) => c.split(';')[0]!);
  const token = res.body.accessToken as string;
  return {
    token,
    cookies,
    csrf: cookieValue(cookies, 'lf_pcsrf') ?? '',
    operatorId,
    auth: (r) => r.set('Authorization', `Bearer ${token}`),
  };
}

/** Signs an enrolled operator in (password, then the current authenticator code). */
export async function platformLogin(operator: { id: string; email: string }) {
  const step1 = await api()
    .post(`${PLATFORM}/auth/login`)
    .send({ email: operator.email, password: PASSWORD });
  if (step1.status !== 200 || step1.body.step !== 'codeRequired') {
    throw new Error(`platform login failed: ${step1.status} ${JSON.stringify(step1.body)}`);
  }
  const step2 = await api()
    .post(`${PLATFORM}/auth/login/verify`)
    .send({ challengeToken: step1.body.challengeToken, code: await currentCode(operator.id) });
  if (step2.status !== 200) {
    throw new Error(`platform code failed: ${step2.status} ${JSON.stringify(step2.body)}`);
  }
  return platformSessionFrom(step2, operator.id);
}

/** Creates an enrolled operator with `role` and signs them in. */
export async function operatorSession(role: PlatformRole = 'SUPER_ADMIN') {
  const operator = await createOperator(role);
  return { operator, session: await platformLogin(operator) };
}

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { prisma } from '../src/lib/db.js';
import { totpCode } from '../src/lib/totp.js';
import { makeApp, registerUser, resetDb } from './helpers.js';

let counter = 0;
function nextEmail(): string {
  counter += 1;
  return `twofa${counter}-${process.pid}@qisso.test`;
}

let app: FastifyInstance;

beforeAll(async () => {
  app = await makeApp();
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb();
});

/** Codes live in 30s steps; starting mid-step keeps a test from straddling one. */
async function freshStep(): Promise<void> {
  const left = 30_000 - (Date.now() % 30_000);
  if (left < 5_000) await new Promise((resolve) => setTimeout(resolve, left + 500));
}

async function enrolTwoFactor(): Promise<{ user: Awaited<ReturnType<typeof registerUser>>; email: string; secret: string }> {
  const email = nextEmail();
  const user = await registerUser(app, { email });
  const setup = await app.inject({
    method: 'POST',
    url: '/auth/2fa/setup',
    headers: user.auth,
  });
  expect(setup.statusCode).toBe(200);
  const { secret } = setup.json() as { secret: string };

  const enable = await app.inject({
    method: 'POST',
    url: '/auth/2fa/enable',
    headers: user.auth,
    payload: { code: totpCode(secret) },
  });
  expect(enable.statusCode).toBe(200);
  return { user, email, secret };
}

function login(email: string, code?: string) {
  return app.inject({
    method: 'POST',
    url: '/auth/login',
    payload: { email, password: 'password123', ...(code ? { code } : {}) },
  });
}

describe('two-factor codes', () => {
  it('accepts a code once and refuses the same digits again', async () => {
    await freshStep();
    const { email, secret } = await enrolTwoFactor();
    const code = totpCode(secret);

    const first = await login(email, code);
    expect(first.statusCode).toBe(200);

    const replay = await login(email, code);
    expect(replay.statusCode).toBe(401);
    expect(replay.json().error.code).toBe('totp_replayed');
  });

  it('lets only one of two simultaneous logins through with the same code', async () => {
    await freshStep();
    const { email, secret } = await enrolTwoFactor();
    const code = totpCode(secret);

    const results = await Promise.all([login(email, code), login(email, code)]);
    const codes = results.map((r) => r.statusCode).sort();
    expect(codes).toEqual([200, 401]);
  });

  it('refuses a code from the drift window that was already spent', async () => {
    await freshStep();
    const { email, secret } = await enrolTwoFactor();

    const previousWindow = totpCode(secret, Date.now() - 30_000);
    const first = await login(email, previousWindow);
    expect(first.statusCode).toBe(200);

    const replay = await login(email, previousWindow);
    expect(replay.statusCode).toBe(401);
    expect(replay.json().error.code).toBe('totp_replayed');
  });

  it('clears the spent step when two-factor is switched off', async () => {
    await freshStep();
    const { user, email, secret } = await enrolTwoFactor();
    expect((await login(email, totpCode(secret))).statusCode).toBe(200);

    const off = await app.inject({
      method: 'POST',
      url: '/auth/2fa/disable',
      headers: user.auth,
      payload: { password: 'password123', code: totpCode(secret) },
    });
    expect(off.statusCode).toBe(200);

    const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row.totpLastStep).toBeNull();
    expect(row.totpEnabledAt).toBeNull();
  });
});

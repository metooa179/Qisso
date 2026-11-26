import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { prisma } from '../src/lib/db.js';
import { makeApp, registerUser, resetDb } from './helpers.js';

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

const DAY = 24 * 60 * 60 * 1000;

async function setMembership(
  userId: string,
  data: { status: 'ACTIVE' | 'EXPIRED'; expiresAt: Date },
): Promise<void> {
  await prisma.membership.create({
    data: {
      userId,
      tier: 'SILVER',
      status: data.status,
      priceInPaise: 9900,
      startedAt: new Date(Date.now() - 30 * DAY),
      expiresAt: data.expiresAt,
    },
  });
}

describe('ad-free membership on the session', () => {
  it('reports adFree false for a plain reader', async () => {
    const reader = await registerUser(app);
    const me = await app.inject({ method: 'GET', url: '/me', headers: reader.auth });

    expect(me.statusCode).toBe(200);
    expect(me.json().adFree).toBe(false);
  });

  it('reports adFree true while a paid tier is running', async () => {
    const reader = await registerUser(app, { email: 'member@qisso.test' });
    await setMembership(reader.id, { status: 'ACTIVE', expiresAt: new Date(Date.now() + 20 * DAY) });

    const me = await app.inject({ method: 'GET', url: '/me', headers: reader.auth });
    expect(me.json().adFree).toBe(true);

    const login = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: 'member@qisso.test', password: 'password123' },
    });
    expect(login.statusCode).toBe(200);
    expect(login.json().user.adFree).toBe(true);
  });

  it('drops adFree once the tier has expired', async () => {
    const reader = await registerUser(app);
    await setMembership(reader.id, { status: 'ACTIVE', expiresAt: new Date(Date.now() - DAY) });

    const me = await app.inject({ method: 'GET', url: '/me', headers: reader.auth });
    expect(me.json().adFree).toBe(false);
  });

  it('keeps adFree after a profile edit', async () => {
    const reader = await registerUser(app);
    await setMembership(reader.id, { status: 'ACTIVE', expiresAt: new Date(Date.now() + 20 * DAY) });

    const updated = await app.inject({
      method: 'PATCH',
      url: '/me',
      headers: reader.auth,
      payload: { displayName: 'नया नाम' },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().displayName).toBe('नया नाम');
    expect(updated.json().adFree).toBe(true);
  });
});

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

describe('accounts', () => {
  it('registers a reader and returns a usable token', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: {
        email: 'reader@qisso.test',
        password: 'password123',
        displayName: 'रीडर',
        role: 'READER',
        locale: 'hi',
      },
    });

    expect(response.statusCode).toBe(201);
    const body = response.json();
    expect(body.token).toMatch(/^[\w-]+\.[\w-]+\.[\w-]+$/);
    expect(body.user.role).toBe('READER');
    expect(body.user.displayName).toBe('रीडर');

    const me = await app.inject({
      method: 'GET',
      url: '/me',
      headers: { authorization: `Bearer ${body.token}` },
    });
    expect(me.statusCode).toBe(200);
    expect(me.json().displayName).toBe('रीडर');
  });

  it('gives every new account an empty wallet', async () => {
    const user = await registerUser(app);
    const wallet = await prisma.wallet.findUnique({ where: { userId: user.id } });
    expect(wallet?.coinBalance).toBe(0);
  });

  it('rejects duplicate emails and short passwords', async () => {
    await registerUser(app, { email: 'dup@qisso.test' });
    const duplicate = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: {
        email: 'DUP@qisso.test',
        password: 'password123',
        displayName: 'दूसरा',
        role: 'READER',
        locale: 'hi',
      },
    });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json().error.code).toBe('email_taken');

    const weak = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: {
        email: 'weak@qisso.test',
        password: 'short',
        displayName: 'कमज़ोर',
        role: 'READER',
        locale: 'hi',
      },
    });
    expect(weak.statusCode).toBe(400);
    expect(weak.json().error.code).toBe('validation_failed');
  });

  it('logs in with the right password only', async () => {
    await registerUser(app, { email: 'login@qisso.test', password: 'password123' });

    const ok = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: 'login@qisso.test', password: 'password123' },
    });
    expect(ok.statusCode).toBe(200);

    const bad = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: 'login@qisso.test', password: 'wrong-password' },
    });
    expect(bad.statusCode).toBe(401);
  });

  it('refuses protected routes without a token and rejects tampered tokens', async () => {
    expect((await app.inject({ method: 'GET', url: '/me' })).statusCode).toBe(401);

    const user = await registerUser(app);
    const tampered = `${user.token.split('.').slice(0, 2).join('.')}.forgedsignature`;
    const response = await app.inject({
      method: 'GET',
      url: '/me',
      headers: { authorization: `Bearer ${tampered}` },
    });
    expect(response.statusCode).toBe(401);
  });

  it('lets a reader write and promotes them to writer', async () => {
    const reader = await registerUser(app, { role: 'READER' });
    const response = await app.inject({
      method: 'POST',
      url: '/stories',
      headers: reader.auth,
      payload: {
        title: 'कहानी',
        description: 'एक लंबा विवरण जो दस अक्षरों से ज़्यादा है।',
        language: 'hi',
        categories: ['drama', 'social', 'life'],
      },
    });
    expect(response.statusCode).toBe(201);

    const me = await app.inject({ method: 'GET', url: '/me', headers: reader.auth });
    expect(me.json().role).toBe('WRITER');
  });

  it('blocks a suspended account immediately', async () => {
    const user = await registerUser(app);
    await prisma.user.update({ where: { id: user.id }, data: { banned: true } });
    const response = await app.inject({ method: 'GET', url: '/me', headers: user.auth });
    // Not a bare 401: the app has to be able to say the account is suspended.
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('account_suspended');
  });
});

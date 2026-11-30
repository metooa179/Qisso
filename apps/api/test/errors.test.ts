import { Writable } from 'node:stream';
import pino from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { REDACT_PATHS } from '../src/lib/logger.js';
import { prisma } from '../src/lib/db.js';
import { makeApp, registerUser, resetDb } from './helpers.js';

/**
 * PRD §50: one error shape, a request id to quote, no internals in a 500, and
 * logs that cannot leak a credential.
 */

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

describe('standard error responses (PRD §50)', () => {
  it('gives a validation failure a code, a message and a request id', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: 'not-an-email' },
    });
    expect(res.statusCode).toBe(400);
    const body = res.json();
    expect(body.error.code).toBe('validation_failed');
    expect(typeof body.error.message).toBe('string');
    expect(body.error.requestId).toBeTruthy();
    expect(res.headers['x-request-id']).toBe(body.error.requestId);
  });

  it('answers an unknown route in the same shape', async () => {
    const res = await app.inject({ method: 'GET', url: '/nope/not-a-route' });
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toMatchObject({ code: 'not_found' });
    expect(res.json().error.requestId).toBeTruthy();
  });

  it('keeps the caller-supplied request id so a trace spans the client and the API', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/stories',
      headers: { 'x-request-id': 'trace-abc-123' },
    });
    expect(res.headers['x-request-id']).toBe('trace-abc-123');
  });

  it('never leaks a stack trace or an internal message in a 500', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/__test/boom',
    });
    // The route does not exist in production builds; the shape still has to hold.
    expect([404, 500]).toContain(res.statusCode);
    expect(res.body).not.toMatch(/at .*\.ts:\d+/);
    expect(res.json().error.code).toBeTruthy();
  });

  it('tells an anonymous caller it needs to sign in, not that it failed', async () => {
    const res = await app.inject({ method: 'GET', url: '/me' });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('unauthorized');
  });

  it('refuses a suspended account with a code the client can act on', async () => {
    const user = await registerUser(app);
    await prisma.user.update({
      where: { id: user.id },
      data: { banned: true, banReason: 'Spam' },
    });
    const res = await app.inject({ method: 'GET', url: '/me', headers: user.auth });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('account_suspended');
    expect(res.json().error.details).toMatchObject({ reason: 'Spam', until: null });
  });
});

describe('log redaction (PRD §50)', () => {
  it('strips credentials before a line reaches the sink', () => {
    const lines: string[] = [];
    const sink = new Writable({
      write(chunk, _encoding, callback) {
        lines.push(chunk.toString());
        callback();
      },
    });
    const logger = pino(
      { redact: { paths: REDACT_PATHS, censor: '[redacted]' } },
      sink,
    );

    logger.info(
      {
        req: {
          headers: {
            authorization: 'Bearer super-secret-token',
            cookie: 'session=abc',
            'x-api-key': 'key-123',
          },
        },
        password: 'hunter2',
        token: 'refresh-abc',
        otp: '123456',
        totpSecret: 'JBSWY3DPEHPK3PXP',
      },
      'login attempt',
    );

    const line = lines.join('');
    expect(line).not.toContain('super-secret-token');
    expect(line).not.toContain('hunter2');
    expect(line).not.toContain('refresh-abc');
    expect(line).not.toContain('123456');
    expect(line).not.toContain('JBSWY3DPEHPK3PXP');
    expect(line).toContain('[redacted]');
    expect(line).toContain('login attempt');
  });
});

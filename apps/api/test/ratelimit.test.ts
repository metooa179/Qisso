import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';

let app: FastifyInstance;

beforeAll(async () => {
  app = await buildApp({ logger: false, rateLimitMax: 2 });
  await app.ready();
});
afterAll(async () => {
  await app.close();
});

describe('rate limiting', () => {
  it('answers 429 with a rate_limited code instead of a 500', async () => {
    await app.inject({ method: 'GET', url: '/health' });
    await app.inject({ method: 'GET', url: '/health' });
    const limited = await app.inject({ method: 'GET', url: '/health' });

    expect(limited.statusCode).toBe(429);
    const body = limited.json() as { error: { code: string; message: string } };
    expect(body.error.code).toBe('rate_limited');
    expect(body.error.message).toMatch(/slow down/i);
  });
});

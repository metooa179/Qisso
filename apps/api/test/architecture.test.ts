import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { prisma } from '../src/lib/db.js';
import { reset as resetMetrics } from '../src/lib/metrics.js';
import {
  enqueue,
  registerJobHandler,
  registeredJobKinds,
  requeueStale,
  retryDelayMs,
  runDueJobs,
} from '../src/modules/admin/jobs.js';
import { registerDefaultJobs } from '../src/modules/admin/jobHandlers.js';
import { createStory, makeApp, registerUser, resetDb } from './helpers.js';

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
  resetMetrics();
});

async function adminToken(): Promise<{ authorization: string }> {
  const admin = await registerUser(app);
  await prisma.user.update({ where: { id: admin.id }, data: { role: 'ADMIN' } });
  return admin.auth;
}

describe('API versioning (§37.2)', () => {
  it('serves the same payload on the versioned and legacy paths', async () => {
    const legacy = await app.inject({ method: 'GET', url: '/categories' });
    const versioned = await app.inject({ method: 'GET', url: '/v1/categories' });

    expect(legacy.statusCode).toBe(200);
    expect(versioned.statusCode).toBe(200);
    expect(versioned.json()).toEqual(legacy.json());
  });

  it('keeps query strings intact through the rewrite', async () => {
    const versioned = await app.inject({ method: 'GET', url: '/v1/stories?limit=1' });
    expect(versioned.statusCode).toBe(200);
    expect(versioned.json()).toHaveProperty('items');
  });

  it('marks legacy paths deprecated and points at the successor', async () => {
    const legacy = await app.inject({ method: 'GET', url: '/categories' });
    expect(legacy.headers.deprecation).toBe('true');
    expect(legacy.headers['x-api-version']).toBe('1');
    expect(String(legacy.headers.link)).toContain('/v1/categories');
  });

  it('does not mark versioned responses deprecated', async () => {
    const versioned = await app.inject({ method: 'GET', url: '/v1/categories' });
    expect(versioned.headers.deprecation).toBeUndefined();
    expect(versioned.headers['x-api-version']).toBeUndefined();
  });

  it('leaves probes and media alone', async () => {
    const health = await app.inject({ method: 'GET', url: '/health' });
    expect(health.statusCode).toBe(200);
    expect(health.headers.deprecation).toBeUndefined();

    const metrics = await app.inject({ method: 'GET', url: '/metrics' });
    expect(metrics.headers.deprecation).toBeUndefined();
  });

  it('reaches a write route through the versioned prefix', async () => {
    const user = await registerUser(app);
    const created = await app.inject({
      method: 'POST',
      url: '/v1/stories',
      headers: user.auth,
      payload: { title: 'Versioned story', language: 'hi', categoryId: 'romanchak' },
    });
    expect([201, 400]).toContain(created.statusCode);
    expect(created.statusCode).not.toBe(404);
  });
});

describe('Monitoring endpoint (§37.4)', () => {
  it('renders Prometheus text with request counters', async () => {
    await app.inject({ method: 'GET', url: '/v1/categories' });
    const scrape = await app.inject({ method: 'GET', url: '/metrics' });

    expect(scrape.statusCode).toBe(200);
    expect(scrape.headers['content-type']).toContain('text/plain');
    expect(scrape.body).toContain('qisso_http_requests_total');
    expect(scrape.body).toContain('qisso_http_request_duration_seconds_bucket');
    expect(scrape.body).toContain('qisso_jobs_pending');
    expect(scrape.body).toContain('qisso_realtime_connections');
  });

  it('labels by route pattern, not by id', async () => {
    const user = await registerUser(app);
    const story = await createStory(app, user, { title: 'Metric story' });
    await app.inject({ method: 'GET', url: `/v1/stories/${story.id}` });
    const scrape = await app.inject({ method: 'GET', url: '/metrics' });

    expect(scrape.body).toContain('route="/stories/:slug"');
    expect(scrape.body).not.toContain(`route="/stories/${story.slug}"`);
  });
});

describe('Job queue (§37.2)', () => {
  it('runs a due job and marks it done', async () => {
    const seen: Array<Record<string, unknown>> = [];
    registerJobHandler('test.echo', async (payload) => {
      seen.push(payload);
    });

    await enqueue('test.echo', { hello: 'world' });
    const summary = await runDueJobs();

    expect(summary.ran).toBe(1);
    expect(seen).toEqual([{ hello: 'world' }]);
    const job = await prisma.job.findFirstOrThrow({ where: { kind: 'test.echo' } });
    expect(job.status).toBe('DONE');
    expect(job.attempts).toBe(1);
    expect(job.finishedAt).not.toBeNull();
  });

  it('retries a failing job with backoff instead of dropping it', async () => {
    let calls = 0;
    registerJobHandler('test.flaky', async () => {
      calls += 1;
      throw new Error('transient');
    });

    await enqueue('test.flaky', {}, { maxAttempts: 3 });
    await runDueJobs();

    expect(calls).toBe(1);
    const job = await prisma.job.findFirstOrThrow({ where: { kind: 'test.flaky' } });
    expect(job.status).toBe('PENDING');
    expect(job.lastError).toBe('transient');
    // Backoff pushes the next attempt into the future, so a tight loop cannot spin.
    expect(job.runAt.getTime()).toBeGreaterThan(Date.now());
  });

  it('parks a job in FAILED once attempts are exhausted', async () => {
    registerJobHandler('test.broken', async () => {
      throw new Error('nope');
    });

    const id = await enqueue('test.broken', {}, { maxAttempts: 1 });
    await runDueJobs();

    const job = await prisma.job.findUniqueOrThrow({ where: { id: id! } });
    expect(job.status).toBe('FAILED');
    expect(job.attempts).toBe(1);
    expect(job.finishedAt).not.toBeNull();
  });

  it('does not run a job twice when two workers claim it', async () => {
    let calls = 0;
    registerJobHandler('test.once', async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    await enqueue('test.once');

    const [first, second] = await Promise.all([runDueJobs(), runDueJobs()]);
    expect(calls).toBe(1);
    expect(first.ran + second.ran).toBe(1);
  });

  it('keeps a single pending job for a deduped periodic kind', async () => {
    const first = await enqueue('content.sweep', {}, { dedupe: true });
    const second = await enqueue('content.sweep', {}, { dedupe: true });

    expect(first).not.toBeNull();
    expect(second).toBeNull();
    expect(await prisma.job.count({ where: { kind: 'content.sweep' } })).toBe(1);
  });

  it('hands a dead lease back to the queue', async () => {
    const id = await enqueue('test.lease');
    await prisma.job.update({
      where: { id: id! },
      data: { status: 'RUNNING', lockedAt: new Date(Date.now() - 60 * 60 * 1000) },
    });

    const released = await requeueStale();
    expect(released).toBe(1);
    const job = await prisma.job.findUniqueOrThrow({ where: { id: id! } });
    expect(job.status).toBe('PENDING');
    expect(job.lockedAt).toBeNull();
  });

  it('fails a job whose kind has no handler', async () => {
    await prisma.job.create({ data: { kind: 'test.orphan' } });
    const summary = await runDueJobs();

    expect(summary.failed).toBe(1);
    const job = await prisma.job.findFirstOrThrow({ where: { kind: 'test.orphan' } });
    expect(job.status).toBe('FAILED');
    expect(job.lastError).toContain('no handler');
  });

  it('backs off exponentially and caps the wait', () => {
    expect(retryDelayMs(1)).toBe(15_000);
    expect(retryDelayMs(3)).toBe(60_000);
    expect(retryDelayMs(50)).toBe(60 * 60 * 1000);
  });

  it('registers the sweeps and settlement the product needs', () => {
    registerDefaultJobs();
    expect(registeredJobKinds()).toEqual(expect.arrayContaining(['content.sweep', 'payouts.settle']));
  });
});

describe('Queue visibility for ops (§37.2)', () => {
  it('summarises the queue for an admin', async () => {
    await enqueue('content.sweep');
    const admin = await adminToken();

    const response = await app.inject({ method: 'GET', url: '/v1/admin/jobs', headers: admin });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.pending).toBe(1);
    expect(body.kinds).toEqual(expect.arrayContaining(['content.sweep', 'payouts.settle']));
    expect(body.oldestPendingAt).toBeTruthy();
  });

  it('refuses the queue to a reader', async () => {
    const reader = await registerUser(app);
    const response = await app.inject({ method: 'GET', url: '/v1/admin/jobs', headers: reader.auth });
    expect(response.statusCode).toBe(403);
  });

  it('requeues a failed job on request', async () => {
    registerJobHandler('test.retry-me', async () => {
      throw new Error('boom');
    });
    const id = await enqueue('test.retry-me', {}, { maxAttempts: 1 });
    await runDueJobs();

    const admin = await adminToken();
    const response = await app.inject({
      method: 'POST',
      url: `/v1/admin/jobs/${id}/retry`,
      headers: admin,
    });

    expect(response.statusCode).toBe(200);
    const job = await prisma.job.findUniqueOrThrow({ where: { id: id! } });
    expect(job.status).toBe('PENDING');
    expect(job.lastError).toBeNull();
  });

  it('runs the queue on demand', async () => {
    registerJobHandler('test.manual', async () => {});
    await enqueue('test.manual');
    const admin = await adminToken();

    const response = await app.inject({ method: 'POST', url: '/v1/admin/jobs/run', headers: admin });
    expect(response.statusCode).toBe(200);
    expect(response.json().ran).toBeGreaterThanOrEqual(1);
  });
});

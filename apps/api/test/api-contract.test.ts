import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { PUBLIC_ROUTES } from '../src/lib/openapi.js';

/**
 * PRD §40: the API is versioned, documented and closed by default. These tests
 * hold the three promises together — the document lists exactly the routes that
 * are mounted, every route outside the public allowlist refuses an anonymous
 * caller, and `/api/v1` is the prefix clients pin.
 */

let app: FastifyInstance;

beforeAll(async () => {
  app = await buildApp({ logger: false, rateLimitMax: 1_000_000 });
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

const METHODS = new Set(['GET', 'POST', 'PATCH', 'PUT', 'DELETE']);

async function spec(): Promise<{ paths: Record<string, Record<string, unknown>> }> {
  const res = await app.inject({ method: 'GET', url: '/openapi.json' });
  expect(res.statusCode).toBe(200);
  return res.json();
}

describe('OpenAPI document', () => {
  it('is served under the versioned prefix and at the root', async () => {
    const bare = await app.inject({ method: 'GET', url: '/openapi.json' });
    const versioned = await app.inject({ method: 'GET', url: '/api/v1/openapi.json' });
    expect(versioned.statusCode).toBe(200);
    expect(versioned.json()).toEqual(bare.json());
  });

  it('declares 3.1, a bearer scheme and one tag per module', async () => {
    const doc = (await spec()) as unknown as {
      openapi: string;
      info: { title: string };
      servers: { url: string }[];
      tags: { name: string }[];
      components: { securitySchemes: Record<string, { scheme: string }> };
    };
    expect(doc.openapi).toBe('3.1.0');
    expect(doc.servers[0]?.url).toBe('/api/v1');
    expect(doc.components.securitySchemes.bearerAuth?.scheme).toBe('bearer');
    expect(doc.tags.map((tag) => tag.name)).toContain('admin');
    expect(doc.tags.map((tag) => tag.name)).toContain('chapters');
  });

  it('documents every mounted route and nothing else', async () => {
    const doc = await spec();
    const documented = new Set(
      Object.entries(doc.paths).flatMap(([path, ops]) =>
        Object.keys(ops).map((method) => `${method.toUpperCase()} ${path}`),
      ),
    );
    const mounted = new Set(
      app.apiRoutes.map(
        (route) => `${route.method} ${route.url.replace(/:([A-Za-z0-9_]+)/g, '{$1}')}`,
      ),
    );

    expect([...mounted].filter((route) => !documented.has(route))).toEqual([]);
    expect([...documented].filter((route) => !mounted.has(route))).toEqual([]);
  });

  it('marks the routes a signed-out visitor may call as public', async () => {
    const doc = await spec();
    const open = Object.entries(doc.paths).flatMap(([path, ops]) =>
      Object.entries(ops as Record<string, { security?: unknown[] }>)
        .filter(([, op]) => Array.isArray(op.security) && op.security.length === 0)
        .map(([method]) => `${method.toUpperCase()} ${path}`),
    );

    const mountedPublic = app.apiRoutes
      .filter((route) => route.public)
      .map((route) => `${route.method} ${route.url.replace(/:([A-Za-z0-9_]+)/g, '{$1}')}`);

    expect(open.sort()).toEqual(mountedPublic.sort());
  });

  it('lists no public route that does not exist', () => {
    const mounted = new Set(app.apiRoutes.map((route) => `${route.method} ${route.url}`));
    const stale = [...PUBLIC_ROUTES].filter((route) => !mounted.has(route));
    expect(stale).toEqual([]);
  });

  it('serves the docs page without external assets', async () => {
    const res = await app.inject({ method: 'GET', url: '/docs' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.body).toContain('Qisso API');
    expect(res.body).not.toMatch(/https?:\/\/(cdn|unpkg|jsdelivr)/);
  });
});

describe('authentication on every route', () => {
  /** `/stories/{id}` in the document and `/stories/:id` in the allowlist are one route. */
  const shape = (key: string): string =>
    key
      .replace(/\{[A-Za-z0-9_]+\}/g, ':param')
      .replace(/:[A-Za-z0-9_]+/g, ':param')
      .replace(/\s+/g, ' ')
      .trim();

  it('refuses an anonymous caller on everything outside the public list', async () => {
    const doc = await spec();
    const allowed = new Set([...PUBLIC_ROUTES].map(shape));
    const leaks: string[] = [];

    for (const [path, ops] of Object.entries(doc.paths)) {
      for (const method of Object.keys(ops)) {
        const upper = method.toUpperCase();
        if (!METHODS.has(upper)) continue;
        const url = path.replace(/\{[A-Za-z0-9_]+\}/g, 'missing');
        const key = shape(`${upper} ${path}`);
        const res = await app.inject({ method: upper as 'GET', url });
        if (allowed.has(key) && res.statusCode === 401) {
          leaks.push(`${key} is public but answered 401`);
        }
        if (!allowed.has(key) && res.statusCode !== 401 && res.statusCode !== 403) {
          leaks.push(`${key} answered ${res.statusCode} without a token`);
        }
      }
    }

    expect(leaks).toEqual([]);
  });

  it('answers 401 for a bad token instead of falling back to anonymous', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/me/profile',
      headers: { authorization: 'Bearer not-a-real-token' },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('unauthorized');
  });
});

describe('versioning', () => {
  it('serves the same route under /api/v1 and /v1', async () => {
    const bare = await app.inject({ method: 'GET', url: '/stories' });
    const canonical = await app.inject({ method: 'GET', url: '/api/v1/stories' });
    const alias = await app.inject({ method: 'GET', url: '/v1/stories' });

    expect(bare.statusCode).toBe(200);
    expect(canonical.statusCode).toBe(200);
    expect(alias.statusCode).toBe(200);
    expect(canonical.json()).toEqual(bare.json());
    expect(alias.json()).toEqual(bare.json());
  });

  it('points an unversioned caller at the canonical prefix', async () => {
    const res = await app.inject({ method: 'GET', url: '/stories' });
    expect(res.headers.deprecation).toBe('true');
    expect(res.headers.link).toBe('</api/v1/stories>; rel="successor-version"');
    expect(res.headers['x-api-version']).toBe('1');
  });

  it('leaves operational endpoints undecorated', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.headers.deprecation).toBeUndefined();
  });
});

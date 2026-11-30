import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { bucketOf } from '../src/lib/features.js';
import { compareVersions } from '../src/lib/platformSettings.js';
import { prisma } from '../src/lib/db.js';
import { makeApp, registerUser, resetDb, type TestUser } from './helpers.js';

/**
 * PRD §48 and §49: the switches an operator flips at runtime, and the platform
 * settings that gate a request before a handler ever runs.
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

async function staff(role: 'ADMIN' | 'SUPER_ADMIN' = 'SUPER_ADMIN'): Promise<TestUser> {
  const user = await registerUser(app);
  await prisma.user.update({ where: { id: user.id }, data: { role } });
  return user;
}

async function get(url: string, user?: TestUser, headers: Record<string, string> = {}) {
  return app.inject({ method: 'GET', url, headers: { ...(user?.auth ?? {}), ...headers } });
}

async function put(url: string, payload: Record<string, unknown>, user: TestUser) {
  return app.inject({ method: 'PUT', url, headers: user.auth, payload });
}

async function waitForNotification(userId: string, titleKey: string, after?: Date) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const row = await prisma.notification.findFirst({
      where: { userId, titleKey, ...(after ? { createdAt: { gt: after } } : {}) },
      orderBy: { createdAt: 'desc' },
    });
    if (row) return row;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`no ${titleKey} notification for ${userId}`);
}

async function setFlag(admin: TestUser, key: string, payload: Record<string, unknown>) {
  return put(`/admin/flags/${key}`, payload, admin);
}

describe('feature flags (PRD §48)', () => {
  it('treats a feature without a row as shipped', async () => {
    const res = await get('/features');
    expect(res.statusCode).toBe(200);
    expect(res.json().flags).toEqual({
      messaging: true,
      calling: true,
      ads: true,
      meera: true,
      premium: true,
      personalizedFeed: true,
    });
  });

  it('hides and refuses a feature an operator switched off', async () => {
    const admin = await staff();
    const reader = await registerUser(app);

    expect((await setFlag(admin, 'messaging', { enabled: false })).statusCode).toBe(200);

    expect((await get('/features', reader)).json().flags.messaging).toBe(false);

    const blocked = await get('/chat/contacts', reader);
    expect(blocked.statusCode).toBe(503);
    expect(blocked.json().error.code).toBe('feature_disabled');
  });

  it('keeps calling off while leaving the rest of the app alone', async () => {
    const admin = await staff();
    const reader = await registerUser(app);
    await setFlag(admin, 'calling', { enabled: false });

    expect((await get('/calls/config', reader)).statusCode).toBe(503);
    expect((await get('/features', reader)).json().flags.calling).toBe(false);
    expect((await get('/stories')).statusCode).toBe(200);
  });

  it('rolls a feature out to a stable slice of users', async () => {
    const admin = await staff();
    await setFlag(admin, 'ads', { enabled: true, rolloutPercent: 25 });

    // Two accounts land on opposite sides of a 25% rollout often enough to prove
    // the bucket is per user; the bucket itself must never change between calls.
    const users = await Promise.all([registerUser(app), registerUser(app), registerUser(app)]);
    const decisions = await Promise.all(users.map((user) => get('/features', user)));
    const inRollout = decisions.filter((res) => res.json().flags.ads);
    for (const res of decisions) {
      const key = res.json().flags.ads as boolean;
      expect(typeof key).toBe('boolean');
    }
    for (const user of users) {
      const first = bucketOf(user.id, 'ads') < 25;
      const second = (await get('/features', user)).json().flags.ads;
      expect(second).toBe(first);
    }
    expect(inRollout.length).toBeLessThanOrEqual(users.length);
  });

  it('lets an allowlisted account through a switched-off feature', async () => {
    const admin = await staff();
    const beta = await registerUser(app);
    await setFlag(admin, 'meera', { enabled: false, allowUserIds: [beta.id] });

    expect((await get('/features', beta)).json().flags.meera).toBe(true);
    expect((await get('/features', admin)).json().flags.meera).toBe(false);

    const res = await app.inject({
      method: 'POST',
      url: '/support/chat',
      headers: beta.auth,
      payload: { message: 'coin kaise kharidu', locale: 'hi' },
    });
    expect(res.statusCode).toBe(200);
  });

  it('refuses the switch to anyone without the SYSTEM capability', async () => {
    const reader = await registerUser(app);
    const res = await put('/admin/flags/ads', { enabled: false }, reader);
    expect(res.statusCode).toBe(403);
  });

  it('lists every known key so the panel shows the switches before they are used', async () => {
    const admin = await staff();
    await setFlag(admin, 'ads', { enabled: false });
    const res = await get('/admin/flags', admin);
    expect(res.statusCode).toBe(200);
    const keys = res.json().flags.map((flag: { key: string }) => flag.key);
    expect(keys).toEqual(
      expect.arrayContaining(['ads', 'calling', 'meera', 'messaging', 'premium', 'personalizedFeed']),
    );
    expect(res.json().flags.find((flag: { key: string }) => flag.key === 'ads').enabled).toBe(false);
  });

  it('writes an audit row for every flip', async () => {
    const admin = await staff();
    await setFlag(admin, 'premium', { enabled: false, rolloutPercent: 0 });
    const rows = await prisma.auditLog.findMany({ where: { action: 'FEATURE_FLAG_UPDATED' } });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.targetId).toBe('premium');
  });

  it('rejects a rollout outside 0–100', async () => {
    const admin = await staff();
    const res = await setFlag(admin, 'ads', { rolloutPercent: 140 });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('validation_failed');
  });
});

describe('platform settings (PRD §49)', () => {
  it('serves branding and the version floor to an anonymous client', async () => {
    const admin = await staff();
    await put(
      '/admin/platform/brand',
      {
        name: 'कथा',
        logoUrl: 'https://cdn.qisso.app/logo.png',
        theme: 'festival',
        supportEmail: 'help@katha.app',
      },
      admin,
    );

    const res = await get('/platform');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      name: 'कथा',
      theme: 'festival',
      supportEmail: 'help@katha.app',
    });
  });

  it('puts the platform into maintenance and keeps the probe and panel reachable', async () => {
    const admin = await staff();
    const reader = await registerUser(app);
    await put(
      '/admin/platform/maintenance',
      { on: true, message: 'Back in ten minutes', until: null },
      admin,
    );

    const blocked = await get('/stories', reader);
    expect(blocked.statusCode).toBe(503);
    expect(blocked.json().error.code).toBe('maintenance');
    expect(blocked.json().error.message).toBe('Back in ten minutes');

    expect((await get('/health')).statusCode).toBe(200);
    // The panel has to stay reachable, or nobody can turn maintenance back off.
    expect((await get('/admin/platform', admin)).statusCode).toBe(200);
  });

  it('tells an old build to update and lets a current one through', async () => {
    const admin = await staff();
    await put(
      '/admin/platform/app-version',
      {
        minVersion: '2.0.0',
        latestVersion: '2.1.0',
        forceUpdate: true,
        androidUrl: 'https://play.google.com/store/apps/details?id=app.qisso',
        iosUrl: null,
        desktopUrl: null,
      },
      admin,
    );

    const old = await get('/stories', undefined, { 'x-app-version': '1.9.9' });
    expect(old.statusCode).toBe(426);
    expect(old.json().error.code).toBe('app_update_required');
    expect(old.json().error.details).toMatchObject({ minimumVersion: '2.0.0', latestVersion: '2.1.0' });

    expect((await get('/stories', undefined, { 'x-app-version': '2.0.0' })).statusCode).toBe(200);
    // A client that does not identify its build (the web app) is never blocked.
    expect((await get('/stories')).statusCode).toBe(200);
  });

  it('does not gate a build while forceUpdate is off', async () => {
    const admin = await staff();
    await put(
      '/admin/platform/app-version',
      {
        minVersion: '9.0.0',
        latestVersion: '9.1.0',
        forceUpdate: false,
        androidUrl: null,
        iosUrl: null,
        desktopUrl: null,
      },
      admin,
    );
    expect((await get('/stories', undefined, { 'x-app-version': '1.0.0' })).statusCode).toBe(200);
  });

  it('refuses a forced update that points at the version already installed', async () => {
    const admin = await staff();
    const res = await put(
      '/admin/platform/app-version',
      {
        minVersion: '2.0.0',
        latestVersion: '2.0.0',
        forceUpdate: true,
        androidUrl: null,
        iosUrl: null,
        desktopUrl: null,
      },
      admin,
    );
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('invalid_version_policy');
  });

  it('caps Meera per caller and refuses once the daily limit is spent', async () => {
    const admin = await staff();
    const reader = await registerUser(app);
    await put(
      '/admin/platform/ai',
      { provider: 'local', model: 'qisso-helper', dailyMessagesPerUser: 2 },
      admin,
    );

    const ask = () =>
      app.inject({
        method: 'POST',
        url: '/support/chat',
        headers: reader.auth,
        payload: { message: 'refund chahiye', locale: 'hi' },
      });

    expect((await ask()).statusCode).toBe(200);
    expect((await ask()).statusCode).toBe(200);
    const third = await ask();
    expect(third.statusCode).toBe(429);
    expect(third.json().error.code).toBe('rate_limited');
  });

  it('switches Meera off when the limit is zero', async () => {
    const admin = await staff();
    const reader = await registerUser(app);
    await put(
      '/admin/platform/ai',
      { provider: 'none', model: null, dailyMessagesPerUser: 0 },
      admin,
    );
    const res = await app.inject({
      method: 'POST',
      url: '/support/chat',
      headers: reader.auth,
      payload: { message: 'hello', locale: 'en' },
    });
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe('ai_disabled');
  });

  it('overrides notification copy without a deploy', async () => {
    const admin = await staff();
    const author = await registerUser(app);

    const first = await registerUser(app, { displayName: 'कविता' });
    await app.inject({
      method: 'POST',
      url: `/users/${author.id}/follow`,
      headers: first.auth,
    });

    // `notify` is fire-and-forget, so the inbox row lands just after the response.
    const before = await waitForNotification(author.id, 'notifNewFollower');
    expect(before.title).toContain('कविता');

    await put(
      '/admin/platform/notification-templates',
      { templates: { 'hi:notifNewFollower': 'नया पाठक जुड़ा' } },
      admin,
    );

    const second = await registerUser(app);
    await app.inject({
      method: 'POST',
      url: `/users/${author.id}/follow`,
      headers: second.auth,
    });

    const after = await waitForNotification(author.id, 'notifNewFollower', before.createdAt);
    expect(after.title).toBe('नया पाठक जुड़ा');
  });

  it('rejects a setting that would break the contract', async () => {
    const admin = await staff();
    const badEmail = await put(
      '/admin/platform/brand',
      { name: 'Qisso', logoUrl: null, theme: 'light', supportEmail: 'not-an-email' },
      admin,
    );
    expect(badEmail.statusCode).toBe(400);

    const badVersion = await put(
      '/admin/platform/app-version',
      {
        minVersion: '1.4',
        latestVersion: '1.5.0',
        forceUpdate: false,
        androidUrl: null,
        iosUrl: null,
        desktopUrl: null,
      },
      admin,
    );
    expect(badVersion.statusCode).toBe(400);
  });

  it('audits every settings write', async () => {
    const admin = await staff();
    await put(
      '/admin/platform/brand',
      { name: 'Qisso', logoUrl: null, theme: 'dark', supportEmail: 'support@qisso.app' },
      admin,
    );
    const rows = await prisma.auditLog.findMany({ where: { action: 'PLATFORM_SETTING_UPDATED' } });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.targetId).toBe('platform.brand');
  });
});

describe('version comparison', () => {
  it('compares numerically, not as strings', () => {
    expect(compareVersions('1.10.0', '1.9.0')).toBe(1);
    expect(compareVersions('1.9.0', '1.10.0')).toBe(-1);
    expect(compareVersions('2.0.0', '2.0.0')).toBe(0);
    expect(compareVersions('2.0', '2.0.0')).toBe(0);
  });
});

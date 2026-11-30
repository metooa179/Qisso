import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { prisma } from '../src/lib/db.js';
import { makeApp, registerUser, resetDb, type TestUser } from './helpers.js';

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

/** Signup only mints readers and writers, so staff roles are promoted directly. */
async function staff(role: 'ADMIN' | 'SUPER_ADMIN' | 'MODERATOR' | 'SUPPORT'): Promise<TestUser> {
  const user = await registerUser(app);
  await prisma.user.update({ where: { id: user.id }, data: { role } });
  return user;
}

function post(user: TestUser, url: string, payload?: unknown) {
  return app.inject({ method: 'POST', url, headers: user.auth, ...(payload ? { payload } : {}) });
}

function get(user: TestUser, url: string) {
  return app.inject({ method: 'GET', url, headers: user.auth });
}

describe('admin user list (PRD §32)', () => {
  it('lists accounts and filters by the status the row shows', async () => {
    const admin = await staff('ADMIN');
    const active = await registerUser(app);
    const suspended = await registerUser(app);
    const banned = await registerUser(app);

    await post(admin, `/admin/users/${suspended.id}/suspend`, { reason: 'spam wave', days: 5 });
    await post(admin, `/admin/users/${banned.id}/ban`, { reason: 'abuse' });

    const all = await get(admin, '/admin/users');
    expect(all.statusCode).toBe(200);
    const rows = all.json() as Array<{ id: string; status: string; email: string }>;
    // The admin who made the calls is an account too.
    expect(rows).toHaveLength(4);
    expect(rows.find((row) => row.id === active.id)?.status).toBe('ACTIVE');
    expect(rows.find((row) => row.id === suspended.id)?.status).toBe('SUSPENDED');
    expect(rows.find((row) => row.id === banned.id)?.status).toBe('BANNED');

    const onlySuspended = await get(admin, '/admin/users?status=SUSPENDED');
    expect((onlySuspended.json() as Array<{ id: string }>).map((row) => row.id)).toEqual([suspended.id]);

    const onlyBanned = await get(admin, '/admin/users?status=BANNED');
    expect((onlyBanned.json() as Array<{ id: string }>).map((row) => row.id)).toEqual([banned.id]);

    const onlyActive = await get(admin, '/admin/users?status=ACTIVE');
    const activeIds = (onlyActive.json() as Array<{ id: string }>).map((row) => row.id);
    expect(activeIds).toContain(active.id);
    expect(activeIds).not.toContain(suspended.id);
    expect(activeIds).not.toContain(banned.id);
  });

  it('shows an expired suspension as active again', async () => {
    const admin = await staff('ADMIN');
    const reader = await registerUser(app);
    // A date in the past is what a lapsed suspension looks like in the table.
    await prisma.user.update({
      where: { id: reader.id },
      data: { banned: true, banReason: 'cooling off', bannedUntil: new Date(Date.now() - 60_000) },
    });

    const rows = (await get(admin, '/admin/users')).json() as Array<{ id: string; status: string }>;
    expect(rows.find((row) => row.id === reader.id)?.status).toBe('ACTIVE');
    const active = (await get(admin, '/admin/users?status=ACTIVE')).json() as Array<{ id: string }>;
    expect(active.map((row) => row.id)).toContain(reader.id);
  });
});

describe('suspend, ban and unban (PRD §32)', () => {
  it('suspends for a fixed number of days and cuts the live session', async () => {
    const admin = await staff('ADMIN');
    const reader = await registerUser(app);

    const response = await post(admin, `/admin/users/${reader.id}/suspend`, {
      reason: 'harassment in comments',
      days: 3,
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { banned: boolean; status: string };
    expect(body.banned).toBe(true);
    expect(body.status).toBe('SUSPENDED');

    const stored = await prisma.user.findUniqueOrThrow({ where: { id: reader.id } });
    expect(stored.banReason).toBe('harassment in comments');
    expect(stored.bannedBy).toBe(admin.id);
    expect(stored.bannedUntil).not.toBeNull();
    const days = (stored.bannedUntil!.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(2.9);
    expect(days).toBeLessThan(3.1);

    // The session rows are gone, so the suspended reader cannot refresh their way back in.
    expect(await prisma.authSession.count({ where: { userId: reader.id } })).toBe(0);
    const afterSuspend = await get(reader, '/me');
    expect(afterSuspend.statusCode).toBe(403);
    expect(afterSuspend.json().error.code).toBe('account_suspended');

    const audit = await prisma.auditLog.findFirst({ where: { action: 'USER_SUSPENDED', targetId: reader.id } });
    expect(audit?.actorId).toBe(admin.id);
  });

  it('bans indefinitely, refuses a reason-less ban, and unbans on request', async () => {
    const admin = await staff('ADMIN');
    const reader = await registerUser(app);

    expect((await post(admin, `/admin/users/${reader.id}/ban`, {})).statusCode).toBe(400);

    const ban = await post(admin, `/admin/users/${reader.id}/ban`, { reason: 'fake giveaways' });
    expect(ban.statusCode).toBe(200);
    expect((ban.json() as { status: string }).status).toBe('BANNED');
    const banned = await prisma.user.findUniqueOrThrow({ where: { id: reader.id } });
    expect(banned.banned).toBe(true);
    expect(banned.bannedUntil).toBeNull();

    const unban = await post(admin, `/admin/users/${reader.id}/unban`);
    expect(unban.statusCode).toBe(200);
    expect((unban.json() as { status: string }).status).toBe('ACTIVE');
    const cleared = await prisma.user.findUniqueOrThrow({ where: { id: reader.id } });
    expect(cleared.banned).toBe(false);
    expect(cleared.banReason).toBeNull();
    expect(cleared.bannedBy).toBeNull();

    const actions = await prisma.auditLog.findMany({
      where: { targetId: reader.id, action: { in: ['USER_BANNED', 'USER_UNBANNED'] } },
      select: { action: true },
    });
    expect(actions.map((row) => row.action).sort()).toEqual(['USER_BANNED', 'USER_UNBANNED']);
  });

  it('stops a moderator from sanctioning their own account', async () => {
    const moderator = await staff('MODERATOR');
    const response = await post(moderator, `/admin/users/${moderator.id}/suspend`, {
      reason: 'testing the guard',
      days: 1,
    });
    expect(response.statusCode).toBe(400);
  });

  it('keeps sanctions away from readers and support', async () => {
    const reader = await registerUser(app);
    const support = await staff('SUPPORT');
    const target = await registerUser(app);

    expect((await post(reader, `/admin/users/${target.id}/ban`, { reason: 'nope' })).statusCode).toBe(403);
    expect((await post(support, `/admin/users/${target.id}/ban`, { reason: 'nope' })).statusCode).toBe(403);
    // Support still opens the account: reading is not sanctioning.
    expect((await get(support, `/admin/users/${target.id}`)).statusCode).toBe(200);
  });
});

describe('user reports and activity (PRD §32)', () => {
  it('lists the reports filed against one account', async () => {
    const moderator = await staff('MODERATOR');
    const reporter = await registerUser(app);
    const target = await registerUser(app);

    await prisma.report.create({
      data: {
        reporterId: reporter.id,
        targetType: 'USER',
        targetId: target.id,
        reason: 'ABUSE',
        details: 'sent threats in DMs',
      },
    });
    // A story report must not leak into the user's list.
    await prisma.report.create({
      data: { reporterId: reporter.id, targetType: 'STORY', targetId: 'some-story', reason: 'SPAM' },
    });

    const response = await get(moderator, `/admin/users/${target.id}/reports`);
    expect(response.statusCode).toBe(200);
    const rows = response.json() as Array<{ reason: string; details: string; reporter: { id: string } }>;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.reason).toBe('ABUSE');
    expect(rows[0]?.details).toBe('sent threats in DMs');
    expect(rows[0]?.reporter.id).toBe(reporter.id);
  });

  it('merges what the account did with what admins did to it', async () => {
    const admin = await staff('ADMIN');
    const reader = await registerUser(app);

    await prisma.auditLog.create({
      data: { actorId: reader.id, action: 'STORY_PUBLISHED', targetType: 'STORY', targetId: 'story-1' },
    });
    await post(admin, `/admin/users/${reader.id}/ban`, { reason: 'plagiarism' });

    const response = await get(admin, `/admin/users/${reader.id}/activity`);
    expect(response.statusCode).toBe(200);
    const rows = response.json() as Array<{ action: string; side: string }>;
    const actions = rows.map((row) => row.action);
    expect(actions).toContain('STORY_PUBLISHED');
    expect(actions).toContain('USER_BANNED');
    expect(rows.find((row) => row.action === 'STORY_PUBLISHED')?.side).toBe('ACTOR');
    expect(rows.find((row) => row.action === 'USER_BANNED')?.side).toBe('TARGET');
  });
});

describe('role changes stay inside their permission (PRD §32)', () => {
  it('lets a Super Admin change a role and refuses support', async () => {
    const superAdmin = await staff('SUPER_ADMIN');
    const support = await staff('SUPPORT');
    const reader = await registerUser(app);

    const denied = await app.inject({
      method: 'PATCH',
      url: `/admin/users/${reader.id}`,
      headers: support.auth,
      payload: { role: 'WRITER' },
    });
    expect(denied.statusCode).toBe(403);

    const allowed = await app.inject({
      method: 'PATCH',
      url: `/admin/users/${reader.id}`,
      headers: superAdmin.auth,
      payload: { role: 'WRITER' },
    });
    expect(allowed.statusCode).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: reader.id } })).role).toBe('WRITER');
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'USER_ROLE_CHANGED', targetId: reader.id },
    });
    expect(audit?.actorId).toBe(superAdmin.id);
  });
});

describe('private data needs its own authorization (PRD §32)', () => {
  it('masks email, phone, PAN and devices for support and audits nothing', async () => {
    const support = await staff('SUPPORT');
    const reader = await registerUser(app, { email: 'writer360@qisso.test' });
    await prisma.user.update({ where: { id: reader.id }, data: { phone: '+919876543210' } });
    await prisma.kyc.create({
      data: {
        userId: reader.id,
        panHash: 'hash-1234',
        panCiphertext: 'cipher',
        panIv: 'iv',
        panAuthTag: 'tag',
        panLast4: '1234',
        status: 'PENDING',
      },
    });
    await prisma.pushToken.create({
      data: { userId: reader.id, token: 'device-token', platform: 'android', lastSeenAt: new Date() },
    });

    const response = await get(support, `/admin/users/${reader.id}`);
    expect(response.statusCode).toBe(200);
    const body = response.json() as {
      user: { email: string; phone: string | null; piiVisible: boolean };
      kyc: { panLast4: string } | null;
      devices: unknown[];
    };
    expect(body.user.piiVisible).toBe(false);
    expect(body.user.email).toBe('wr•••••••@qisso.test');
    expect(body.user.phone).toBe('••••••210');
    expect(body.kyc?.panLast4).toBe('');
    expect(body.devices).toHaveLength(0);

    expect(await prisma.auditLog.count({ where: { action: 'USER_PII_VIEWED' } })).toBe(0);

    // The list is masked on the same rule.
    const list = await get(support, '/admin/users');
    const row = (list.json() as Array<{ id: string; email: string; piiVisible: boolean }>).find(
      (item) => item.id === reader.id,
    );
    expect(row?.piiVisible).toBe(false);
    expect(row?.email).toBe('wr•••••••@qisso.test');
  });

  it('shows the full account to an admin and records the access once', async () => {
    const admin = await staff('ADMIN');
    const reader = await registerUser(app, { email: 'writer360@qisso.test' });
    await prisma.user.update({ where: { id: reader.id }, data: { phone: '+919876543210' } });

    const first = await get(admin, `/admin/users/${reader.id}`);
    expect(first.statusCode).toBe(200);
    const body = first.json() as { user: { email: string; phone: string | null; piiVisible: boolean } };
    expect(body.user.piiVisible).toBe(true);
    expect(body.user.email).toBe('writer360@qisso.test');
    expect(body.user.phone).toBe('+919876543210');

    // A refresh loop must not bury the trail, so repeats inside the window are folded.
    await get(admin, `/admin/users/${reader.id}`);
    const rows = await prisma.auditLog.findMany({ where: { action: 'USER_PII_VIEWED', targetId: reader.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.actorId).toBe(admin.id);
  });

  it('answers the account in one call: profile, money, reports count and activity', async () => {
    const admin = await staff('ADMIN');
    const reader = await registerUser(app);

    const response = await get(admin, `/admin/users/${reader.id}`);
    expect(response.statusCode).toBe(200);
    const body = response.json() as {
      user: { id: string; status: string };
      wallet: { coinBalance: number };
      counts: { reportsAgainst: number };
      ledger: unknown[];
      payouts: unknown[];
      audit: unknown[];
    };
    expect(body.user.id).toBe(reader.id);
    expect(body.user.status).toBe('ACTIVE');
    expect(body.wallet.coinBalance).toBe(0);
    expect(body.counts.reportsAgainst).toBe(0);
    expect(Array.isArray(body.ledger)).toBe(true);
    expect(Array.isArray(body.payouts)).toBe(true);
    expect(Array.isArray(body.audit)).toBe(true);
  });
});

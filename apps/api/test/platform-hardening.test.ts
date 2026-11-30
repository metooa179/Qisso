import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { prisma } from '../src/lib/db.js';
import { makeApp, registerUser, resetDb } from './helpers.js';
import { decideTds, financialYear } from '../src/modules/earnings/tds.js';


let app: FastifyInstance;
let slugCounter = 0;

/** Slug uniqueness matters at the DB level; the counter just keeps fixtures apart. */
function nextSlug(prefix: string): string {
  slugCounter += 1;
  return `${prefix}-${Date.now()}-${slugCounter}`;
}

beforeAll(async () => {
  app = await makeApp();
});

afterAll(async () => {
  await app.close();
});

beforeEach(async () => {
  await resetDb();
});

async function makeAdmin(): Promise<{ token: string; auth: { authorization: string }; id: string }> {
  const user = await registerUser(app, { email: `admin-${Date.now()}-${Math.random()}@qisso.test` });
  await prisma.user.update({ where: { id: user.id }, data: { role: 'ADMIN' } });
  // The token carries the old role, so sign in again for the new claim.
  const login = await app.inject({
    method: 'POST',
    url: '/auth/login',
    payload: {
      email: (await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).email,
      password: 'password123',
    },
  });
  const token = (login.json() as { token: string }).token;
  return { token, auth: { authorization: `Bearer ${token}` }, id: user.id };
}

describe('email verification', () => {
  it('sends a link, confirms it once, and flips the flag', async () => {
    const user = await registerUser(app);
    const requested = await app.inject({
      method: 'POST',
      url: '/auth/email/verify/request',
      headers: user.auth,
    });
    expect(requested.statusCode).toBe(200);
    const { devLink } = requested.json() as { devLink: string | null };
    expect(devLink).toContain('token=');
    const token = new URL(devLink!).searchParams.get('token');

    const confirmed = await app.inject({
      method: 'POST',
      url: '/auth/email/verify/confirm',
      payload: { token },
    });
    expect(confirmed.statusCode).toBe(200);

    const me = await app.inject({ method: 'GET', url: '/me', headers: user.auth });
    expect((me.json() as { emailVerified: boolean }).emailVerified).toBe(true);

    const replay = await app.inject({
      method: 'POST',
      url: '/auth/email/verify/confirm',
      payload: { token },
    });
    expect(replay.statusCode).toBe(401);
  });
});

describe('password reset', () => {
  it('resets the password and logs every old session out', async () => {
    const user = await registerUser(app, { email: 'reset@qisso.test', password: 'password123' });

    const forgot = await app.inject({
      method: 'POST',
      url: '/auth/password/forgot',
      payload: { email: 'reset@qisso.test' },
    });
    const { devLink } = forgot.json() as { devLink: string };
    const token = new URL(devLink).searchParams.get('token');

    const reset = await app.inject({
      method: 'POST',
      url: '/auth/password/reset',
      payload: { token, password: 'brandnewpass456' },
    });
    expect(reset.statusCode).toBe(200);

    // The token issued before the reset no longer opens anything.
    const stale = await app.inject({ method: 'GET', url: '/me', headers: user.auth });
    expect(stale.statusCode).toBe(401);

    const login = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: 'reset@qisso.test', password: 'brandnewpass456' },
    });
    expect(login.statusCode).toBe(200);
  });

  it('answers the same way for an unknown address', async () => {
    const forgot = await app.inject({
      method: 'POST',
      url: '/auth/password/forgot',
      payload: { email: 'nobody@qisso.test' },
    });
    expect(forgot.statusCode).toBe(200);
    expect((forgot.json() as { devLink: string | null }).devLink).toBeNull();
  });
});

describe('session revocation', () => {
  it('keeps the current session and kills the others on password change', async () => {
    const user = await registerUser(app, { email: 'rotate@qisso.test', password: 'password123' });
    const other = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: 'rotate@qisso.test', password: 'password123' },
    });
    const otherToken = (other.json() as { token: string }).token;

    const changed = await app.inject({
      method: 'POST',
      url: '/me/password',
      headers: user.auth,
      payload: { currentPassword: 'password123', newPassword: 'anotherpass789' },
    });
    expect(changed.statusCode).toBe(200);
    const fresh = (changed.json() as { token: string }).token;

    const current = await app.inject({
      method: 'GET',
      url: '/me',
      headers: { authorization: `Bearer ${fresh}` },
    });
    expect(current.statusCode).toBe(200);

    const killed = await app.inject({
      method: 'GET',
      url: '/me',
      headers: { authorization: `Bearer ${otherToken}` },
    });
    expect(killed.statusCode).toBe(401);
  });
});

describe('DPDP export and delete', () => {
  it('exports the caller data without secret material', async () => {
    const user = await registerUser(app, { email: 'export@qisso.test' });
    await prisma.kyc.create({
      data: {
        userId: user.id,
        panHash: 'hash-1',
        panCiphertext: 'cipher',
        panIv: 'iv',
        panAuthTag: 'tag',
        panLast4: '2345',
        status: 'VERIFIED',
      },
    });

    const response = await app.inject({ method: 'GET', url: '/me/export', headers: user.auth });
    expect(response.statusCode).toBe(200);
    const body = response.json() as {
      account: { email: string; kyc: { panLast4: string } | null };
      stories: unknown[];
    };
    expect(body.account.email).toBe('export@qisso.test');
    expect(body.account.kyc?.panLast4).toBe('2345');
    const serialised = JSON.stringify(body);
    expect(serialised).not.toContain('cipher');
    expect(serialised).not.toContain('panHash');
  });

  it('refuses a delete without the password and scrubs the account with it', async () => {
    const user = await registerUser(app, { email: 'bye@qisso.test', password: 'password123' });

    const wrong = await app.inject({
      method: 'POST',
      url: '/me/delete',
      headers: user.auth,
      payload: { password: 'not-the-password', confirm: 'DELETE' },
    });
    expect(wrong.statusCode).toBe(401);

    const done = await app.inject({
      method: 'POST',
      url: '/me/delete',
      headers: user.auth,
      payload: { password: 'password123', confirm: 'DELETE' },
    });
    expect(done.statusCode).toBe(200);

    const stored = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(stored.deletedAt).not.toBeNull();
    expect(stored.email).toContain('@deleted.qisso.app');
    expect(stored.phone).toBeNull();

    const login = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: 'bye@qisso.test', password: 'password123' },
    });
    expect(login.statusCode).toBe(401);

    const me = await app.inject({ method: 'GET', url: '/me', headers: user.auth });
    expect(me.statusCode).toBe(401);
  });
});

describe('TDS', () => {
  it('labels the financial year from April to March', () => {
    expect(financialYear(new Date(2026, 3, 1)).label).toBe('2026-27');
    expect(financialYear(new Date(2026, 2, 31)).label).toBe('2025-26');
  });

  it('withholds 10% once the year crosses ₹30,000 and 20% without a verified PAN', async () => {
    const writer = await registerUser(app, { email: 'tds@qisso.test', role: 'WRITER' });
    await prisma.kyc.create({
      data: {
        userId: writer.id,
        panHash: `hash-${writer.id}`,
        panCiphertext: 'c',
        panIv: 'i',
        panAuthTag: 't',
        panLast4: '9999',
        status: 'VERIFIED',
      },
    });
    await prisma.payoutRequest.create({
      data: {
        authorId: writer.id,
        coins: 30_000,
        grossCoins: 30_000,
        tdsCoins: 0,
        netCoins: 30_000,
        status: 'PAID',
        bankAccountMasked: '••••9999',
        ifsc: 'HDFC0001234',
        accountHolderName: 'TDS Writer',
        period: '2026-04',
        createdAt: new Date(2026, 3, 10),
      },
    });

    const withPan = await decideTds(writer.id, 10_000, new Date(2026, 5, 10));
    expect(withPan.tdsCoins).toBe(1_000);
    expect(withPan.netCoins).toBe(9_000);
    expect(withPan.section).toBe('194J');

    await prisma.kyc.update({ where: { userId: writer.id }, data: { status: 'REJECTED' } });
    const noPan = await decideTds(writer.id, 10_000, new Date(2026, 5, 10));
    expect(noPan.tdsCoins).toBe(2_000);
  });

  it('takes nothing below the threshold', async () => {
    const writer = await registerUser(app, { email: 'tds-low@qisso.test', role: 'WRITER' });
    const decision = await decideTds(writer.id, 5_000, new Date(2026, 5, 10));
    expect(decision.tdsCoins).toBe(0);
    expect(decision.netCoins).toBe(5_000);
    expect(decision.reason).toBeDefined();
  });
});

describe('admin review flows', () => {
  it('approves a pending KYC and writes an audit trail', async () => {
    const admin = await makeAdmin();
    const writer = await registerUser(app, { email: 'kyc-pending@qisso.test', role: 'WRITER' });
    const kyc = await prisma.kyc.create({
      data: {
        userId: writer.id,
        panHash: `hash-${writer.id}`,
        panCiphertext: 'c',
        panIv: 'i',
        panAuthTag: 't',
        panLast4: '1234',
        status: 'PENDING',
      },
    });

    const queue = await app.inject({ method: 'GET', url: '/admin/kyc', headers: admin.auth });
    expect((queue.json() as unknown[]).length).toBe(1);

    const review = await app.inject({
      method: 'PATCH',
      url: `/admin/kyc/${kyc.id}`,
      headers: admin.auth,
      payload: { status: 'VERIFIED' },
    });
    expect(review.statusCode).toBe(200);

    const stored = await prisma.kyc.findUniqueOrThrow({ where: { id: kyc.id } });
    expect(stored.status).toBe('VERIFIED');
    expect(stored.reviewedBy).toBe(admin.id);
    expect(await prisma.auditLog.count({ where: { action: 'KYC_APPROVED' } })).toBe(1);
  });

  it('publishes a queued story on approval and keeps a rejected one as a draft', async () => {
    const admin = await makeAdmin();
    const writer = await registerUser(app, { email: 'moderation@qisso.test', role: 'WRITER' });
    const story = await prisma.story.create({
      data: {
        authorId: writer.id,
        slug: nextSlug('queue'),
        title: 'कतार में खड़ी कहानी',
        description: 'जाँच के लिए भेजी गई कहानी का विवरण।',
        language: 'hi',
        category: 'romance',
        status: 'DRAFT',
        reviewStatus: 'PENDING',
      },
    });

    const queue = await app.inject({
      method: 'GET',
      url: '/admin/moderation/queue',
      headers: admin.auth,
    });
    expect((queue.json() as unknown[]).length).toBe(1);

    const approved = await app.inject({
      method: 'PATCH',
      url: `/admin/stories/${story.id}/review`,
      headers: admin.auth,
      payload: { status: 'APPROVED' },
    });
    expect(approved.statusCode).toBe(200);
    const live = await prisma.story.findUniqueOrThrow({ where: { id: story.id } });
    expect(live.status).toBe('ONGOING');
    expect(live.reviewStatus).toBe('APPROVED');
    expect(live.publishedAt).not.toBeNull();

    const second = await prisma.story.create({
      data: {
        authorId: writer.id,
        slug: nextSlug('queue-b'),
        title: 'अस्वीकृत कहानी',
        description: 'जाँच के लिए भेजी गई दूसरी कहानी।',
        language: 'hi',
        category: 'romance',
        status: 'DRAFT',
        reviewStatus: 'PENDING',
      },
    });
    const rejected = await app.inject({
      method: 'PATCH',
      url: `/admin/stories/${second.id}/review`,
      headers: admin.auth,
      payload: { status: 'REJECTED', note: 'शीर्षक दोबारा लिखें' },
    });
    expect(rejected.statusCode).toBe(200);
    const kept = await prisma.story.findUniqueOrThrow({ where: { id: second.id } });
    expect(kept.status).toBe('DRAFT');
    expect(kept.reviewNote).toBe('शीर्षक दोबारा लिखें');
  });
});

describe('payout release', () => {
  it('stops at PROCESSING without a rail or a bank reference, and closes with a UTR', async () => {
    const admin = await makeAdmin();
    const writer = await registerUser(app, { email: 'release@qisso.test', role: 'WRITER' });
    const payout = await prisma.payoutRequest.create({
      data: {
        authorId: writer.id,
        coins: 500,
        grossCoins: 500,
        tdsCoins: 0,
        netCoins: 500,
        status: 'REQUESTED',
        mode: 'MANUAL',
        bankAccountMasked: '••••1111',
        ifsc: 'HDFC0001234',
        accountHolderName: 'Release Writer',
      },
    });

    const release = await app.inject({
      method: 'POST',
      url: `/admin/payouts/${payout.id}/pay`,
      headers: admin.auth,
      payload: {},
    });
    expect(release.statusCode).toBe(200);
    const body = release.json() as { status: string; needsManualUtr: boolean };
    expect(body.status).toBe('PROCESSING');
    expect(body.needsManualUtr).toBe(true);

    const closed = await app.inject({
      method: 'POST',
      url: `/admin/payouts/${payout.id}/pay`,
      headers: admin.auth,
      payload: { utr: 'UTRIB1234567' },
    });
    expect((closed.json() as { status: string }).status).toBe('PAID');
  });
});

describe('translation', () => {
  it('translates a story for its author and refuses strangers', async () => {
    const writer = await registerUser(app, { email: 'translate@qisso.test', role: 'WRITER' });
    const stranger = await registerUser(app, { email: 'stranger@qisso.test' });
    const story = await prisma.story.create({
      data: {
        authorId: writer.id,
        slug: nextSlug('translate'),
        title: 'एक पुरानी कहानी',
        description: 'गाँव की एक सच्ची कहानी।',
        language: 'hi',
        category: 'classics',
        status: 'ONGOING',
      },
    });

    const denied = await app.inject({
      method: 'POST',
      url: `/stories/${story.id}/translate`,
      headers: stranger.auth,
      payload: { locale: 'en' },
    });
    expect(denied.statusCode).toBe(403);

    const translated = await app.inject({
      method: 'POST',
      url: `/stories/${story.id}/translate`,
      headers: writer.auth,
      payload: { locale: 'en' },
    });
    expect(translated.statusCode).toBe(200);

    const list = await app.inject({ method: 'GET', url: `/stories/${story.id}/translations` });
    expect(list.statusCode).toBe(200);
    const body = list.json() as { story: { locale: string }[] };
    expect(body.story.map((item) => item.locale)).toEqual(['en']);

    const sameLanguage = await app.inject({
      method: 'POST',
      url: `/stories/${story.id}/translate`,
      headers: writer.auth,
      payload: { locale: 'hi' },
    });
    expect(sameLanguage.statusCode).toBe(409);
  });
});

describe('push registration and reading progress', () => {
  it('stores a device token and removes it again', async () => {
    const user = await registerUser(app, { email: 'push@qisso.test' });
    const token = `ExponentPushToken[${Math.random().toString(36).slice(2, 12)}]`;

    const added = await app.inject({
      method: 'POST',
      url: '/notifications/push-token',
      headers: user.auth,
      payload: { token, platform: 'android' },
    });
    expect(added.statusCode).toBe(200);
    expect(await prisma.pushToken.count({ where: { userId: user.id } })).toBe(1);

    const removed = await app.inject({
      method: 'DELETE',
      url: '/notifications/push-token',
      headers: user.auth,
      payload: { token },
    });
    expect(removed.statusCode).toBe(200);
    expect(await prisma.pushToken.count({ where: { userId: user.id } })).toBe(0);
  });

  it('syncs the reading percentage with the chapter', async () => {
    const writer = await registerUser(app, { email: 'progress-writer@qisso.test', role: 'WRITER' });
    const reader = await registerUser(app, { email: 'progress-reader@qisso.test' });
    const story = await prisma.story.create({
      data: {
        authorId: writer.id,
        slug: nextSlug('progress'),
        title: 'प्रगति वाली कहानी',
        description: 'पढ़ने की प्रगति जाँचने के लिए कहानी।',
        language: 'hi',
        category: 'romance',
        status: 'ONGOING',
        publishedAt: new Date(),
      },
    });
    const chapter = await prisma.chapter.create({
      data: {
        storyId: story.id,
        index: 1,
        title: 'पहला अध्याय',
        body: 'पहले अध्याय का पाठ।',
        status: 'PUBLISHED',
        publishedAt: new Date(),
      },
    });

    const saved = await app.inject({
      method: 'POST',
      url: `/stories/${story.id}/progress`,
      headers: reader.auth,
      payload: { chapterId: chapter.id, percent: 42 },
    });
    expect(saved.statusCode).toBe(200);

    const row = await prisma.readProgress.findFirstOrThrow({ where: { userId: reader.id } });
    expect(row.chapterId).toBe(chapter.id);
    expect(row.percent).toBe(42);
  });
});

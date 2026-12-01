import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { AdminOverview } from '@qisso/shared';
import { prisma } from '../src/lib/db.js';
import {
  addChapter,
  createStory,
  makeApp,
  publishStory,
  registerUser,
  resetDb,
  type TestUser,
} from './helpers.js';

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

async function staff(role: 'SUPPORT' | 'ADMIN'): Promise<TestUser> {
  const user = await registerUser(app);
  await prisma.user.update({ where: { id: user.id }, data: { role } });
  return user;
}

async function board(user: TestUser, query = ''): Promise<AdminOverview> {
  const response = await app.inject({
    method: 'GET',
    url: `/admin/overview${query}`,
    headers: user.auth,
  });
  if (response.statusCode !== 200) {
    throw new Error(`overview failed: ${response.statusCode} ${response.body}`);
  }
  return response.json() as AdminOverview;
}

/** Opening a chapter is what increments the platform's read counter. */
function read(user: TestUser, storyId: string, index: number) {
  return app.inject({
    method: 'GET',
    url: `/stories/${storyId}/chapters/${index}`,
    headers: user.auth,
  });
}

describe('the admin board (PRD §56)', () => {
  it('reports all fifteen numbers from one read', async () => {
    const admin = await staff('ADMIN');
    const reader = await registerUser(app);
    const writer = await registerUser(app, { role: 'WRITER' });
    const story = await createStory(app, writer);
    const free = await addChapter(app, writer, story.id);
    const premium = await addChapter(app, writer, story.id, { coinPrice: 20, publish: true });
    await publishStory(app, writer, story.id);

    await read(reader, story.id, free.index);

    await prisma.paymentOrder.create({
      data: {
        userId: reader.id,
        packId: 'pack-100',
        coins: 100,
        amountInPaise: 4900,
        providerOrderId: 'order_ov_1',
        providerPaymentId: 'pay_ov_1',
        status: 'PAID',
        paidAt: new Date(),
      },
    });
    await prisma.membership.create({
      data: { userId: reader.id, tier: 'GOLD', priceInPaise: 9900, expiresAt: new Date(Date.now() + 30 * DAY) },
    });
    await prisma.unlock.create({
      data: { userId: reader.id, chapterId: premium.id, coinsSpent: 20, method: 'COINS' },
    });
    await prisma.adRevenueDay.create({
      data: {
        network: 'adsense',
        day: new Date(),
        country: 'IN',
        impressions: 1000,
        clicks: 12,
        revenuePaise: 5000,
        fillRateBp: 8500,
      },
    });
    await prisma.authorEarning.create({
      data: {
        authorId: writer.id,
        chapterId: premium.id,
        referenceId: `unlock_${premium.id}`,
        source: 'PREMIUM',
        grossCoins: 20,
        authorCoins: 14,
        platformCoins: 6,
        netCoins: 14,
      },
    });
    await prisma.payoutRequest.create({
      data: {
        authorId: writer.id,
        coins: 900,
        grossCoins: 1000,
        tdsCoins: 100,
        netCoins: 900,
        status: 'REQUESTED',
        period: '2026-11',
        bankAccountMasked: '****4321',
        ifsc: 'HDFC0001234',
        accountHolderName: 'Writer One',
      },
    });
    await prisma.report.create({
      data: { targetType: 'STORY', targetId: story.id, reason: 'SPAM', details: 'x' },
    });
    await prisma.storyTranslation.create({
      data: { storyId: story.id, locale: 'en', title: 'A lamp', description: 'x', provider: 'google' },
    });
    await prisma.chapterTranslation.create({
      data: {
        chapterId: free.id,
        locale: 'en',
        title: 'One',
        body: 'x',
        provider: 'google',
        status: 'FAILED',
      },
    });

    const view = await board(admin);

    // Reach
    expect(view.users.total).toBe(3);
    expect(view.users.readers).toBe(1);
    expect(view.users.writers).toBe(1);
    expect(view.users.newWriters).toBe(1);
    expect(view.users.activeMonth).toBe(1);
    expect(view.users.activeDay).toBe(1);

    // Content
    expect(view.content.publishedStories).toBe(1);
    expect(view.content.publishedChapters).toBe(2);
    expect(view.content.stories).toBe(1);
    expect(view.content.chapters).toBe(2);
    expect(view.content.totalReads).toBe(1);

    // Money
    expect(view.revenue.grossPaise).toBe(4900);
    expect(view.revenue.coinsSold).toBe(100);
    expect(view.revenue.ordersPaid).toBe(1);
    expect(view.revenue.premiumCoins).toBe(20);
    expect(view.revenue.premiumUnlocks).toBe(1);
    expect(view.revenue.subscriptionPaise).toBe(9900);
    expect(view.revenue.subscriptions).toBe(1);
    expect(view.revenue.adPaise).toBe(5000);
    expect(view.revenue.adImpressions).toBe(1000);
    expect(view.revenue.authorCoins).toBe(14);
    expect(view.revenue.platformCoins).toBe(6);
    // Premium coins are not cash, so they stay out of the rupee total.
    expect(view.revenue.totalPaise).toBe(19_800);

    // Operations
    expect(view.payouts.pendingCount).toBe(1);
    expect(view.payouts.pendingNetCoins).toBe(900);
    expect(view.moderation.openReports).toBe(1);
    expect(view.ai).toEqual({ translations: 2, failed: 1, successRate: 50 });
  });

  it('reads "active" from what people did, not when they joined', async () => {
    const admin = await staff('SUPPORT');
    const reader = await registerUser(app);
    const writer = await registerUser(app, { role: 'WRITER' });
    const story = await createStory(app, writer);
    const chapter = await addChapter(app, writer, story.id);

    const before = await board(admin);
    expect(before.users.activeDay).toBe(0);

    await read(reader, story.id, chapter.index);

    const after = await board(admin);
    expect(after.users.activeDay).toBe(1);
    expect(after.users.activeMonth).toBe(1);
  });

  it('moves only the windowed numbers when the window changes', async () => {
    const admin = await staff('ADMIN');
    const old = await registerUser(app, { role: 'WRITER' });
    await prisma.user.update({
      where: { id: old.id },
      data: { createdAt: new Date(Date.now() - 60 * DAY) },
    });

    const month = await board(admin, '?days=30');
    expect(month.range.days).toBe(30);
    expect(month.users.newWriters).toBe(0);

    const quarter = await board(admin, '?days=90');
    expect(quarter.range.days).toBe(90);
    expect(quarter.users.newWriters).toBe(1);
    // Lifetime totals ignore the window entirely.
    expect(quarter.users.total).toBe(month.users.total);
    expect(quarter.content.publishedStories).toBe(month.content.publishedStories);
  });

  it('rejects a window outside the supported range', async () => {
    const admin = await staff('ADMIN');
    for (const days of [0, 400]) {
      const response = await app.inject({
        method: 'GET',
        url: `/admin/overview?days=${days}`,
        headers: admin.auth,
      });
      expect(response.statusCode, `days=${days}`).toBe(400);
    }
  });

  it('keeps the board closed to readers', async () => {
    const reader = await registerUser(app);
    const response = await app.inject({
      method: 'GET',
      url: '/admin/overview',
      headers: reader.auth,
    });
    expect(response.statusCode).toBe(403);
  });
});

describe('platform health (PRD §56)', () => {
  it('is ok on a quiet platform', async () => {
    const admin = await staff('ADMIN');
    const view = await board(admin);
    expect(view.health.status).toBe('ok');
    expect(view.health.database).toBe('ok');
    expect(view.health.queue).toEqual({ pending: 0, failed: 0, oldestPendingMinutes: null });
    expect(view.health.criticalEvents).toBe(0);
    expect(view.health.checkedAt).toBeTruthy();
  });

  it('turns degraded for a failed job, a stale job or a critical event', async () => {
    const admin = await staff('ADMIN');

    await prisma.job.create({
      data: { kind: 'media.thumbnail', payload: '{}', status: 'FAILED', attempts: 3, lastError: 'boom' },
    });
    const failed = await board(admin);
    expect(failed.health.queue.failed).toBe(1);
    expect(failed.health.status).toBe('degraded');

    await prisma.job.deleteMany();
    await prisma.job.create({
      data: {
        kind: 'media.thumbnail',
        payload: '{}',
        status: 'PENDING',
        createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
      },
    });
    const stale = await board(admin);
    expect(stale.health.queue.pending).toBe(1);
    expect(stale.health.queue.oldestPendingMinutes).toBeGreaterThan(30);
    expect(stale.health.status).toBe('degraded');

    await prisma.job.deleteMany();
    await prisma.securityEvent.create({
      data: { kind: 'webhook_bad_signature', severity: 'CRITICAL', ip: '10.0.0.1' },
    });
    const critical = await board(admin);
    expect(critical.health.criticalEvents).toBe(1);
    expect(critical.health.status).toBe('degraded');
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { AdminAnalyticsView } from '@qisso/shared';
import { prisma } from '../src/lib/db.js';
import {
  addChapter,
  createStory,
  makeApp,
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

async function staff(role: 'MODERATOR' | 'SUPPORT' | 'FINANCE' | 'ADMIN'): Promise<TestUser> {
  const user = await registerUser(app);
  await prisma.user.update({ where: { id: user.id }, data: { role } });
  return user;
}

async function board(user: TestUser, query = ''): Promise<AdminAnalyticsView> {
  const response = await app.inject({
    method: 'GET',
    url: `/admin/analytics${query}`,
    headers: user.auth,
  });
  if (response.statusCode !== 200) {
    throw new Error(`analytics failed: ${response.statusCode} ${response.body}`);
  }
  return response.json() as AdminAnalyticsView;
}

/** Opens a chapter through the real reader endpoint, which records the read. */
function read(user: TestUser, storyId: string, index: number) {
  return app.inject({
    method: 'GET',
    url: `/stories/${storyId}/chapters/${index}`,
    headers: user.auth,
  });
}

function beat(user: TestUser, storyId: string, payload: Record<string, unknown>) {
  return app.inject({
    method: 'POST',
    url: `/stories/${storyId}/progress`,
    headers: user.auth,
    payload,
  });
}

describe('the analytics board counts the platform (PRD §36)', () => {
  it('reports users, content and reads for the default window', async () => {
    const admin = await staff('ADMIN');
    const writer = await registerUser(app);
    const reader = await registerUser(app);
    const story = await createStory(app, writer);
    await addChapter(app, writer, story.id);
    await addChapter(app, writer, story.id, { title: 'दूसरा अध्याय' });

    const opened = await read(reader, story.id, 1);
    expect(opened.statusCode).toBe(200);

    const view = await board(admin);
    expect(view.range.days).toBe(30);
    expect(view.users.total).toBe(3);
    expect(view.users.newInRange).toBe(3);
    expect(view.content.stories).toBe(1);
    expect(view.content.chapters).toBe(2);
    expect(view.content.publishedChapters).toBe(2);
    expect(view.reading.reads).toBe(1);
    expect(view.reading.uniqueReaders).toBe(1);
    // The story counter is the lifetime figure, and it moved with the read.
    expect(view.reading.lifetimeReads).toBe(1);
  });

  it('counts daily and monthly actives from real activity', async () => {
    const admin = await staff('ADMIN');
    const writer = await registerUser(app);
    const reader = await registerUser(app);
    const story = await createStory(app, writer);
    await addChapter(app, writer, story.id);

    // Nobody has done anything yet: the admin signing in is not "active".
    const cold = await board(admin);
    expect(cold.users.dau).toBe(0);

    await read(reader, story.id, 1);

    const warm = await board(admin);
    expect(warm.users.dau).toBe(1);
    expect(warm.users.mau).toBe(1);
    expect(warm.users.stickiness).toBeGreaterThan(0);
  });

  it('ignores activity that falls outside the requested range', async () => {
    const admin = await staff('ADMIN');
    const writer = await registerUser(app);
    const reader = await registerUser(app);
    const story = await createStory(app, writer);
    await addChapter(app, writer, story.id);
    await read(reader, story.id, 1);

    // Age the read by 40 days: inside 90, outside 7.
    await prisma.readingHistory.updateMany({
      data: { readAt: new Date(Date.now() - 40 * DAY) },
    });

    const week = await board(admin, '?days=7');
    expect(week.reading.reads).toBe(0);
    expect(week.range.days).toBe(7);
    expect(week.series).toHaveLength(7);

    const quarter = await board(admin, '?days=90');
    expect(quarter.reading.reads).toBe(1);
    expect(quarter.series).toHaveLength(90);
  });

  it('accepts an explicit from/to range and rejects a broken one', async () => {
    const admin = await staff('ADMIN');
    const from = new Date(Date.now() - 5 * DAY).toISOString().slice(0, 10);
    const to = new Date().toISOString().slice(0, 10);

    const pinned = await board(admin, `?from=${from}&to=${to}`);
    expect(pinned.range.days).toBe(6);
    expect(pinned.range.preset).toBe(false);

    const backwards = await app.inject({
      method: 'GET',
      url: `/admin/analytics?from=${to}&to=${from}`,
      headers: admin.auth,
    });
    expect(backwards.statusCode).toBe(400);

    const tooLong = await app.inject({
      method: 'GET',
      url: '/admin/analytics?from=2020-01-01&to=2026-01-01',
      headers: admin.auth,
    });
    expect(tooLong.statusCode).toBe(400);
    expect((tooLong.json() as { error: { code: string } }).error.code).toBe('range_too_long');
  });

  it('sums reading time from the reader heartbeat, and caps one beat', async () => {
    const admin = await staff('ADMIN');
    const writer = await registerUser(app);
    const reader = await registerUser(app);
    const story = await createStory(app, writer);
    const chapter = await addChapter(app, writer, story.id);

    await beat(reader, story.id, { chapterId: chapter.id, percent: 40, seconds: 120 });
    await beat(reader, story.id, { chapterId: chapter.id, percent: 60, seconds: 30 });

    const view = await board(admin);
    expect(view.reading.seconds).toBe(150);
    expect(view.reading.averageSeconds).toBe(150);

    // A tab left open for a day cannot claim a day of reading.
    await beat(reader, story.id, { chapterId: chapter.id, percent: 70, seconds: 86_400 });
    const capped = await board(admin);
    expect(capped.reading.seconds).toBe(750);
  });

  it('reports the share of readers who finished the story they were on', async () => {
    const admin = await staff('ADMIN');
    const writer = await registerUser(app);
    const finisher = await registerUser(app);
    const browser = await registerUser(app);
    const story = await createStory(app, writer);
    const chapter = await addChapter(app, writer, story.id);

    await beat(finisher, story.id, { chapterId: chapter.id, percent: 100 });
    await beat(browser, story.id, { chapterId: chapter.id, percent: 20 });

    const view = await board(admin);
    expect(view.reading.startedStories).toBe(2);
    expect(view.reading.completedStories).toBe(1);
    expect(view.reading.completionRate).toBe(50);
  });

  it('splits reads by category and language', async () => {
    const admin = await staff('ADMIN');
    const writer = await registerUser(app);
    const first = await registerUser(app);
    const second = await registerUser(app);
    const hindi = await createStory(app, writer, { category: 'drama', language: 'hi' });
    const english = await createStory(app, writer, { category: 'thriller', language: 'en' });
    await addChapter(app, writer, hindi.id);
    await addChapter(app, writer, english.id);

    await read(first, hindi.id, 1);
    await read(second, hindi.id, 1);
    await read(first, english.id, 1);

    const view = await board(admin);
    const drama = view.categories.find((row) => row.key === 'drama');
    const thriller = view.categories.find((row) => row.key === 'thriller');
    expect(drama?.reads).toBe(2);
    expect(thriller?.reads).toBe(1);
    expect(drama?.share).toBeCloseTo(66.7, 1);
    expect(view.languages.find((row) => row.key === 'hi')?.reads).toBe(2);
    expect(view.languages.find((row) => row.key === 'en')?.reads).toBe(1);
  });
});

describe('the money half of the board (PRD §36)', () => {
  it('adds coin sales, subscriptions, premium unlocks and ads into one total', async () => {
    const admin = await staff('ADMIN');
    const reader = await registerUser(app);
    const writer = await registerUser(app);
    const story = await createStory(app, writer);
    const chapter = await addChapter(app, writer, story.id, { coinPrice: 20 });

    await prisma.paymentOrder.create({
      data: {
        userId: reader.id,
        packId: 'pack-100',
        coins: 100,
        amountInPaise: 4900,
        providerOrderId: 'order_analytics_1',
        providerPaymentId: 'pay_analytics_1',
        status: 'PAID',
        paidAt: new Date(),
      },
    });
    await prisma.membership.create({
      data: {
        userId: reader.id,
        tier: 'GOLD',
        priceInPaise: 9900,
        expiresAt: new Date(Date.now() + 30 * DAY),
      },
    });
    await prisma.unlock.create({
      data: { userId: reader.id, chapterId: chapter.id, coinsSpent: 20, method: 'COINS' },
    });
    await prisma.adRevenueDay.create({
      data: {
        network: 'adsense',
        day: new Date(),
        country: 'IN',
        impressions: 1000,
        clicks: 10,
        revenuePaise: 5000,
        fillRateBp: 8500,
      },
    });

    const view = await board(admin);
    expect(view.revenue.coinSales.paise).toBe(4900);
    expect(view.revenue.coinSales.coins).toBe(100);
    expect(view.revenue.coinSales.orders).toBe(1);
    expect(view.revenue.subscription.paise).toBe(9900);
    expect(view.revenue.subscription.byTier[0]).toEqual({
      tier: 'GOLD',
      count: 1,
      paise: 9900,
    });
    expect(view.revenue.premium).toEqual({ coins: 20, unlocks: 1 });
    expect(view.revenue.advertising.paise).toBe(5000);
    expect(view.revenue.advertising.fillRateBp).toBe(8500);
    expect(view.revenue.totalPaise).toBe(19_800);
  });

  it('reports payouts by status, with TDS and what is still owed', async () => {
    const admin = await staff('FINANCE');
    const writer = await registerUser(app);

    await prisma.payoutRequest.create({
      data: {
        authorId: writer.id,
        coins: 1000,
        grossCoins: 1000,
        tdsCoins: 100,
        netCoins: 900,
        status: 'PAID',
        bankAccountMasked: '****4321',
        ifsc: 'HDFC0001234',
        accountHolderName: 'Writer One',
        processedAt: new Date(),
      },
    });
    await prisma.payoutRequest.create({
      data: {
        authorId: writer.id,
        coins: 500,
        grossCoins: 500,
        netCoins: 0,
        status: 'REQUESTED',
        period: '2026-11',
        bankAccountMasked: '****4321',
        ifsc: 'HDFC0001234',
        accountHolderName: 'Writer One',
      },
    });

    const view = await board(admin);
    expect(view.payouts.paid).toBe(1);
    expect(view.payouts.requested).toBe(1);
    expect(view.payouts.grossCoins).toBe(1500);
    expect(view.payouts.tdsCoins).toBe(100);
    expect(view.payouts.paidInRangeCoins).toBe(900);
    expect(view.payouts.pendingCoins).toBe(500);
  });
});

describe('usage surfaces on the board (PRD §36)', () => {
  it('reports AI translation usage by provider and locale', async () => {
    const admin = await staff('ADMIN');
    const writer = await registerUser(app);
    const story = await createStory(app, writer);
    const chapter = await addChapter(app, writer, story.id);

    await prisma.storyTranslation.create({
      data: { storyId: story.id, locale: 'en', title: 'A lamp', description: 'x', provider: 'google' },
    });
    await prisma.chapterTranslation.create({
      data: { chapterId: chapter.id, locale: 'en', title: 'One', body: 'x', provider: 'google' },
    });
    await prisma.chapterTranslation.create({
      data: {
        chapterId: chapter.id,
        locale: 'ta',
        title: 'One',
        body: 'x',
        provider: 'bhashini',
        status: 'FAILED',
      },
    });

    const view = await board(admin);
    expect(view.ai.translations).toBe(3);
    expect(view.ai.stories).toBe(1);
    expect(view.ai.chapters).toBe(2);
    expect(view.ai.failed).toBe(1);
    expect(view.ai.successRate).toBeCloseTo(66.7, 1);
    expect(view.ai.byProvider).toEqual([
      { provider: 'google', count: 2 },
      { provider: 'bhashini', count: 1 },
    ]);
  });

  it('reports call and message usage separately', async () => {
    const admin = await staff('MODERATOR');
    const caller = await registerUser(app);
    const callee = await registerUser(app);

    await prisma.callSession.create({
      data: {
        callerId: caller.id,
        calleeId: callee.id,
        kind: 'VIDEO',
        status: 'ENDED',
        durationSec: 300,
        endedAt: new Date(),
      },
    });
    await prisma.callSession.create({
      data: { callerId: caller.id, calleeId: callee.id, kind: 'AUDIO', status: 'MISSED' },
    });

    const direct = await prisma.chatRoom.create({
      data: { name: 'Direct', kind: 'DIRECT', memberCount: 2 },
    });
    const group = await prisma.chatRoom.create({
      data: { name: 'Group', kind: 'GROUP', memberCount: 4 },
    });
    await prisma.chatMessage.create({
      data: { roomId: direct.id, userId: caller.id, body: 'नमस्ते' },
    });
    await prisma.chatMessage.create({
      data: { roomId: group.id, userId: callee.id, body: 'सभी को नमस्ते' },
    });
    await prisma.chatMessage.create({
      data: {
        roomId: group.id,
        userId: callee.id,
        body: 'हटाया गया',
        deletedAt: new Date(),
      },
    });

    const view = await board(admin);
    expect(view.calls.total).toBe(2);
    expect(view.calls.video).toBe(1);
    expect(view.calls.audio).toBe(1);
    expect(view.calls.answered).toBe(1);
    expect(view.calls.missed).toBe(1);
    expect(view.calls.minutes).toBe(5);
    expect(view.calls.answerRate).toBe(50);

    expect(view.messages.total).toBe(2);
    expect(view.messages.direct).toBe(1);
    expect(view.messages.group).toBe(1);
    expect(view.messages.activeRooms).toBe(2);
    expect(view.messages.perRoom).toBe(1);
    expect(view.messages.removed).toBe(1);
  });

  it('counts engagement events per reader', async () => {
    const admin = await staff('ADMIN');
    const writer = await registerUser(app);
    const reader = await registerUser(app);
    const story = await createStory(app, writer);
    await addChapter(app, writer, story.id);
    await read(reader, story.id, 1);

    await app.inject({
      method: 'POST',
      url: `/stories/${story.id}/like`,
      headers: reader.auth,
    });
    await app.inject({
      method: 'POST',
      url: `/stories/${story.id}/comments`,
      headers: reader.auth,
      payload: { body: 'बहुत अच्छी कहानी' },
    });
    await app.inject({
      method: 'POST',
      url: `/stories/${story.id}/save`,
      headers: reader.auth,
    });

    const view = await board(admin);
    expect(view.engagement.likes).toBe(1);
    expect(view.engagement.comments).toBe(1);
    expect(view.engagement.saves).toBe(1);
    expect(view.engagement.perReader).toBeGreaterThan(0);
  });

  it('counts writer growth and debuts', async () => {
    const admin = await staff('ADMIN');
    const writer = await registerUser(app, { role: 'WRITER' });
    const story = await createStory(app, writer);
    await addChapter(app, writer, story.id);

    const view = await board(admin);
    expect(view.writers.total).toBe(1);
    expect(view.writers.newInRange).toBe(1);
    expect(view.writers.active).toBe(1);
    expect(view.writers.debuts).toBe(1);
  });
});

describe('who may read the board (PRD §36)', () => {
  it('refuses readers and support, and lets finance and moderators in', async () => {
    const reader = await registerUser(app);
    const support = await staff('SUPPORT');

    for (const user of [reader, support]) {
      const response = await app.inject({
        method: 'GET',
        url: '/admin/analytics',
        headers: user.auth,
      });
      expect(response.statusCode).toBe(403);
    }

    for (const user of [await staff('FINANCE'), await staff('MODERATOR'), await staff('ADMIN')]) {
      const response = await app.inject({
        method: 'GET',
        url: '/admin/analytics',
        headers: user.auth,
      });
      expect(response.statusCode).toBe(200);
    }
  });

  it('refuses an anonymous caller', async () => {
    const response = await app.inject({ method: 'GET', url: '/admin/analytics' });
    expect(response.statusCode).toBe(401);
  });
});

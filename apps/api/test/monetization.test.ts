import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { PAYOUT, WRITER_BADGE, hasWriterBadge, isPayoutDay, nextPayoutDate } from '@qisso/shared';
import { prisma } from '../src/lib/db.js';
import { runScheduledPayouts } from '../src/modules/payouts/service.js';
import { writerStanding } from '../src/modules/writer-studio/writerBadge.js';
import {
  makeApp,
  registerUser,
  resetDb,
  seedStoryWithPremiumChapter,
  topUp,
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

/** Cross both badge bars by writing the counters directly, not by seeding 250 users. */
async function awardWriterBadge(writerId: string): Promise<void> {
  const story = await prisma.story.findFirstOrThrow({ where: { authorId: writerId } });
  await prisma.story.update({
    where: { id: story.id },
    data: { readCount: WRITER_BADGE.minViews },
  });

  const followers = await prisma.user.findMany({
    where: { id: { not: writerId } },
    take: WRITER_BADGE.minFollowers,
    select: { id: true },
  });
  if (followers.length < WRITER_BADGE.minFollowers) {
    throw new Error(`need ${WRITER_BADGE.minFollowers} users to follow, have ${followers.length}`);
  }
  await prisma.follow.createMany({
    data: followers.map((row) => ({ followerId: row.id, followingId: writerId })),
  });
}

async function seedFollowers(count: number): Promise<void> {
  const rows = Array.from({ length: count }, (_, index) => ({
    email: `follower${index}-${Date.now()}@qisso.test`,
    passwordHash: 'x',
    displayName: `Follower ${index}`,
  }));
  await prisma.user.createMany({ data: rows });
}

describe('lekhak batch eligibility', () => {
  it('needs both 250 followers and 2,000 views', () => {
    expect(hasWriterBadge(WRITER_BADGE.minFollowers, WRITER_BADGE.minViews)).toBe(true);
    expect(hasWriterBadge(WRITER_BADGE.minFollowers - 1, WRITER_BADGE.minViews)).toBe(false);
    expect(hasWriterBadge(WRITER_BADGE.minFollowers, WRITER_BADGE.minViews - 1)).toBe(false);
    expect(hasWriterBadge(0, 0)).toBe(false);
  });

  it('reports the standing from real follow and read counters', async () => {
    const { writer } = await seedStoryWithPremiumChapter(app);
    await seedFollowers(WRITER_BADGE.minFollowers);
    await awardWriterBadge(writer.id);

    const standing = await writerStanding(writer.id);
    expect(standing.writerBadge).toBe(true);
    expect(standing.followers).toBeGreaterThanOrEqual(WRITER_BADGE.minFollowers);
    expect(standing.views).toBeGreaterThanOrEqual(WRITER_BADGE.minViews);
  });

  it('keeps the badge off for a writer who is one follower short', async () => {
    const { writer } = await seedStoryWithPremiumChapter(app);
    await seedFollowers(WRITER_BADGE.minFollowers - 1);
    const story = await prisma.story.findFirstOrThrow({ where: { authorId: writer.id } });
    await prisma.story.update({ where: { id: story.id }, data: { readCount: 5000 } });
    await prisma.follow.createMany({
      data: (
        await prisma.user.findMany({
          where: { role: 'READER' },
          take: WRITER_BADGE.minFollowers - 1,
        })
      ).map((row) => ({ followerId: row.id, followingId: writer.id })),
    });

    const standing = await writerStanding(writer.id);
    expect(standing.followers).toBeLessThan(WRITER_BADGE.minFollowers);
    expect(standing.writerBadge).toBe(false);
  });
});

describe('unlock paths by batch status', () => {
  it('offers coins, ad and wait on a regular writer chapter', async () => {
    const { premiumChapterId, writer, story } = await seedStoryWithPremiumChapter(app);
    const reader = await registerUser(app);

    const response = await app.inject({
      method: 'GET',
      url: `/stories/${story.id}/chapters/11`,
      headers: reader.auth,
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { unlockMethods: string[]; locked: boolean };
    expect(body.locked).toBe(true);
    expect(body.unlockMethods).toEqual(['COINS', 'AD', 'WAIT']);
    expect(writer.id).toBeTruthy();
    expect(premiumChapterId).toBeTruthy();
  });

  it('drops the ad path on a batch writer chapter and refuses the ad unlock', async () => {
    const { writer, story, premiumChapterId } = await seedStoryWithPremiumChapter(app);
    await seedFollowers(WRITER_BADGE.minFollowers);
    await awardWriterBadge(writer.id);

    const reader = await registerUser(app);
    const chapter = await app.inject({
      method: 'GET',
      url: `/stories/${story.id}/chapters/11`,
      headers: reader.auth,
    });
    const body = chapter.json() as { unlockMethods: string[]; author: { writerBadge: boolean } };
    expect(body.unlockMethods).toEqual(['COINS', 'WAIT']);
    expect(body.author.writerBadge).toBe(true);

    const ad = await app.inject({
      method: 'POST',
      url: `/chapters/${premiumChapterId}/unlock/ad`,
      headers: reader.auth,
    });
    expect(ad.statusCode).toBe(403);
    expect(ad.json().error.code).toBe('ad_unlock_disabled');

    const impressions = await prisma.adImpression.count();
    expect(impressions).toBe(0);
  });

  it('still opens a batch writer chapter with coins', async () => {
    const { writer, story, premiumChapterId } = await seedStoryWithPremiumChapter(app);
    await seedFollowers(WRITER_BADGE.minFollowers);
    await awardWriterBadge(writer.id);

    const reader = await registerUser(app);
    await topUp(app, reader);
    const unlock = await app.inject({
      method: 'POST',
      url: `/chapters/${premiumChapterId}/unlock`,
      headers: reader.auth,
    });
    expect(unlock.statusCode).toBe(200);

    const read = await app.inject({
      method: 'GET',
      url: `/stories/${story.id}/chapters/11`,
      headers: reader.auth,
    });
    expect(read.json().locked).toBe(false);
    expect(read.json().unlockedWith).toBe('COINS');
  });
});

describe('monthly settlement', () => {
  async function seedEarnings(writerId: string, authorCoins: number): Promise<void> {
    await prisma.authorEarning.create({
      data: {
        authorId: writerId,
        source: 'UNLOCK',
        grossCoins: authorCoins,
        authorCoins,
        platformCoins: 0,
        netCoins: authorCoins,
        status: 'APPROVED',
        approvedAt: new Date(),
        referenceId: 'settlement-test',
      },
    });
  }

  async function saveBank(writer: TestUser): Promise<void> {
    const response = await app.inject({
      method: 'PUT',
      url: '/payout-account',
      headers: writer.auth,
      payload: {
        bankAccount: '123456789012',
        ifsc: 'HDFC0001234',
        accountHolderName: 'Lekhak Ji',
      },
    });
    expect(response.statusCode).toBe(200);
  }

  it('pays above ₹100 on the 30th and leaves the rest', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    await saveBank(writer);
    await seedEarnings(writer.id, PAYOUT.minCoins + 40);

    const result = await runScheduledPayouts({ now: new Date(2026, 10, 30, 9, 0, 0) });
    expect(result.paid).toEqual([
      { authorId: writer.id, gross: PAYOUT.minCoins + 40, tds: 0, net: PAYOUT.minCoins + 40 },
    ]);

    const payout = await prisma.payoutRequest.findFirstOrThrow({ where: { authorId: writer.id } });
    expect(payout).toMatchObject({ mode: 'AUTO', status: 'PROCESSING', period: '2026-11' });
  });

  it('skips a writer below the threshold', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    await saveBank(writer);
    await seedEarnings(writer.id, PAYOUT.minCoins - 1);

    const result = await runScheduledPayouts({ now: new Date(2026, 10, 30, 9, 0, 0) });
    expect(result.paid).toHaveLength(0);
    expect(result.skipped).toEqual([{ authorId: writer.id, reason: 'below_minimum' }]);
    expect(await prisma.payoutRequest.count()).toBe(0);
  });

  it('does nothing before the 30th and never pays twice in one month', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    await saveBank(writer);
    await seedEarnings(writer.id, 500);

    const early = await runScheduledPayouts({ now: new Date(2026, 10, 12, 9, 0, 0) });
    expect(early.paid).toHaveLength(0);

    const onTheDay = await runScheduledPayouts({ now: new Date(2026, 10, 30, 9, 0, 0) });
    expect(onTheDay.paid).toHaveLength(1);

    const retry = await runScheduledPayouts({ now: new Date(2026, 10, 30, 18, 0, 0) });
    expect(retry.paid).toHaveLength(0);
    expect(await prisma.payoutRequest.count()).toBe(1);
  });

  it('waits for bank details instead of paying into nothing', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    await seedEarnings(writer.id, 500);

    const result = await runScheduledPayouts({ now: new Date(2026, 10, 30, 9, 0, 0) });
    expect(result.paid).toHaveLength(0);
    expect(result.skipped).toEqual([{ authorId: writer.id, reason: 'no_bank' }]);
  });

  it('treats a short month as its last day', () => {
    expect(isPayoutDay(new Date(2026, 1, 28, 9, 0, 0))).toBe(true);
    expect(isPayoutDay(new Date(2026, 1, 27, 9, 0, 0))).toBe(false);
    expect(isPayoutDay(new Date(2026, 3, 30, 9, 0, 0))).toBe(true);
    expect(isPayoutDay(new Date(2026, 3, 29, 9, 0, 0))).toBe(false);
  });

  it('points the next withdrawal at the coming 30th', () => {
    expect(nextPayoutDate(new Date(2026, 10, 5, 9, 0, 0))).toEqual(new Date(2026, 10, 30));
    expect(nextPayoutDate(new Date(2026, 10, 30, 23, 0, 0))).toEqual(new Date(2026, 10, 30));
    expect(nextPayoutDate(new Date(2026, 11, 1, 0, 5, 0))).toEqual(new Date(2026, 11, 30));
    expect(nextPayoutDate(new Date(2026, 1, 10, 0, 5, 0))).toEqual(new Date(2026, 1, 28));
  });
});

describe('earnings summary', () => {
  it('reports the payout policy and remembers bank details', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });

    const before = await app.inject({ method: 'GET', url: '/earnings', headers: writer.auth });
    expect(before.statusCode).toBe(200);
    expect(before.json()).toMatchObject({
      minPayoutCoins: PAYOUT.minCoins,
      bankOnFile: false,
    });
    expect(new Date(before.json().nextPayoutAt).getDate()).toBeGreaterThanOrEqual(28);

    const saved = await app.inject({
      method: 'PUT',
      url: '/payout-account',
      headers: writer.auth,
      payload: {
        bankAccount: '123456789012',
        ifsc: 'HDFC0001234',
        accountHolderName: 'Lekhak Ji',
      },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().bankAccountMasked).not.toContain('123456789012');

    const after = await app.inject({ method: 'GET', url: '/earnings', headers: writer.auth });
    expect(after.json().bankOnFile).toBe(true);
  });

  it('carries the batch standing on the profile payload', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    const response = await app.inject({ method: 'GET', url: '/me/profile', headers: writer.auth });
    expect(response.statusCode).toBe(200);
    expect(response.json().writerStanding).toEqual({
      followers: 0,
      views: 0,
      writerBadge: false,
    });
  });
});

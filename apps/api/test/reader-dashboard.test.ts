import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { ReaderDashboard } from '@qisso/shared';
import { prisma } from '../src/lib/db.js';
import {
  addChapter,
  createStory,
  makeApp,
  publishStory,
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

/** One published story with `chapters` free chapters, read by nobody yet. */
async function writerWithStory(chapters = 2) {
  const writer = await registerUser(app, { role: 'WRITER', displayName: 'लेखक जी' });
  const story = await createStory(app, writer);
  const chapterIds: string[] = [];
  for (let index = 1; index <= chapters; index += 1) {
    const chapter = await addChapter(app, writer, story.id, { title: `भाग ${index}` });
    chapterIds.push(chapter.id);
  }
  await publishStory(app, writer, story.id);
  return { writer, story, chapterIds };
}

async function dashboard(
  reader: TestUser,
  query = '',
): Promise<{ status: number; body: ReaderDashboard }> {
  const response = await app.inject({
    method: 'GET',
    url: `/me/dashboard${query}`,
    headers: reader.auth,
  });
  return { status: response.statusCode, body: response.json() as ReaderDashboard };
}

async function read(reader: TestUser, storyId: string, chapterId: string, percent = 40) {
  const response = await app.inject({
    method: 'POST',
    url: `/stories/${storyId}/progress`,
    headers: reader.auth,
    payload: { chapterId, percent },
  });
  expect(response.statusCode).toBe(200);
}

describe('reader dashboard (PRD §55)', () => {
  it('refuses a signed-out caller', async () => {
    const response = await app.inject({ method: 'GET', url: '/me/dashboard' });
    expect(response.statusCode).toBe(401);
  });

  it('answers every section for a reader who has done nothing yet', async () => {
    const reader = await registerUser(app);
    const { status, body } = await dashboard(reader);
    expect(status).toBe(200);

    // All eleven sections, even the empty ones: a client never has to tell
    // "no data" apart from "the server forgot to build it".
    expect(body.omitted).toEqual([]);
    expect(body.continueReading).toEqual([]);
    expect(body.library).toEqual({ count: 0, items: [] });
    expect(body.favorites).toEqual({ count: 0, items: [] });
    expect(body.history).toEqual({ count: 0, items: [] });
    expect(body.purchasedChapters).toEqual({ count: 0, coinsSpent: 0, items: [] });
    expect(body.coins).toEqual({ count: 0, items: [] });
    expect(body.notifications).toEqual({ count: 0, unread: 0, items: [] });
    expect(body.followingWriters).toEqual({ count: 0, items: [] });
    expect(body.recommendedStories).toEqual([]);
    expect(body.subscription).toMatchObject({ tier: null, status: null, daysRemaining: null });
    // Every reader owns a wallet row from registration, so the card is never blank.
    expect(body.wallet.coinBalance).toBe(0);
    expect(body.generatedAt).toEqual(expect.any(String));
  });

  it('carries continue reading with the resume point and what is new', async () => {
    const { writer, story, chapterIds } = await writerWithStory(1);
    const reader = await registerUser(app);
    await read(reader, story.id, chapterIds[0]!, 65);

    const first = await dashboard(reader);
    expect(first.body.continueReading).toHaveLength(1);
    expect(first.body.continueReading[0]).toMatchObject({
      id: story.id,
      percent: 65,
      lastChapter: { index: 1 },
      newChapters: 0,
    });

    await addChapter(app, writer, story.id, { title: 'भाग 3' });
    const after = await dashboard(reader);
    expect(after.body.continueReading[0]?.newChapters).toBe(1);
    expect(after.body.continueReading[0]?.lastChapter).toMatchObject({ index: 1 });
  });

  it('separates the saved library from the favourites the reader liked', async () => {
    const first = await writerWithStory(1);
    const second = await writerWithStory(1);
    const reader = await registerUser(app);

    const save = await app.inject({
      method: 'POST',
      url: `/stories/${first.story.id}/save`,
      headers: reader.auth,
    });
    expect(save.statusCode).toBe(200);
    const like = await app.inject({
      method: 'POST',
      url: `/stories/${second.story.id}/like`,
      headers: reader.auth,
    });
    expect(like.statusCode).toBe(200);

    const { body } = await dashboard(reader);
    expect(body.library.count).toBe(1);
    expect(body.library.items[0]?.id).toBe(first.story.id);
    expect(body.favorites.count).toBe(1);
    expect(body.favorites.items[0]).toMatchObject({ id: second.story.id });
    expect(body.favorites.items[0]?.favoritedAt).toEqual(expect.any(String));

    // Un-liking is the same tap, and the dashboard follows it without a cache.
    await app.inject({
      method: 'POST',
      url: `/stories/${second.story.id}/like`,
      headers: reader.auth,
    });
    const after = await dashboard(reader);
    expect(after.body.favorites).toEqual({ count: 0, items: [] });
    expect(after.body.library.count).toBe(1);
  });

  it('lists the reading history newest first, capped by the section limit', async () => {
    const { story, chapterIds } = await writerWithStory(3);
    const reader = await registerUser(app);
    for (const chapterId of chapterIds) await read(reader, story.id, chapterId, 20);

    const { body } = await dashboard(reader);
    expect(body.history.count).toBe(3);
    expect(body.history.items).toHaveLength(3);
    expect(body.history.items.map((row) => row.chapterIndex)).toEqual([3, 2, 1]);
    expect(body.history.items[0]).toMatchObject({ storyId: story.id, percent: 20 });
  });

  it('counts purchased chapters and the coins they cost', async () => {
    const { premiumChapterId } = await seedStoryWithPremiumChapter(app, 50);
    const reader = await registerUser(app);
    await topUp(app, reader);

    const unlock = await app.inject({
      method: 'POST',
      url: `/chapters/${premiumChapterId}/unlock`,
      headers: reader.auth,
    });
    expect(unlock.statusCode).toBe(200);

    const { body } = await dashboard(reader);
    expect(body.purchasedChapters.count).toBe(1);
    expect(body.purchasedChapters.coinsSpent).toBe(50);
    expect(body.purchasedChapters.items[0]).toMatchObject({
      chapterId: premiumChapterId,
      coinsSpent: 50,
    });
    // Wallet and coins are the same ledger the wallet screen reads.
    expect(body.coins.count).toBeGreaterThan(0);
    expect(body.coins.items[0]).toHaveProperty('balanceAfter');
    expect(body.wallet.lifetimeSpent).toBe(50);
  });

  it('shows the unread bell count beside the newest notifications', async () => {
    const reader = await registerUser(app);
    await prisma.notification.createMany({
      data: [
        {
          userId: reader.id,
          type: 'SYSTEM',
          title: 'स्वागत है',
          titleKey: 'notifWelcome',
          bodyKey: 'notifWelcomeBody',
        },
        {
          userId: reader.id,
          type: 'SYSTEM',
          title: 'पुरानी सूचना',
          titleKey: 'notifWelcome',
          bodyKey: 'notifWelcomeBody',
          readAt: new Date(),
        },
      ],
    });

    const { body } = await dashboard(reader);
    expect(body.notifications.count).toBe(2);
    expect(body.notifications.unread).toBe(1);
    expect(body.notifications.items).toHaveLength(2);
    expect(body.notifications.items[0]).toHaveProperty('titleKey');
  });

  it('follows the writers the reader follows, with their newest chapter', async () => {
    const { writer, story } = await writerWithStory(1);
    const reader = await registerUser(app);

    const follow = await app.inject({
      method: 'POST',
      url: `/users/${writer.id}/follow`,
      headers: reader.auth,
    });
    expect(follow.statusCode).toBe(200);

    const { body } = await dashboard(reader);
    expect(body.followingWriters.count).toBe(1);
    const card = body.followingWriters.items[0]!;
    expect(card.id).toBe(writer.id);
    expect(card.stories).toBe(1);
    expect(card.latestChapter).toMatchObject({
      storyId: story.id,
      index: 1,
      title: 'भाग 1',
    });
    expect(card.latestChapter?.publishedAt).toEqual(expect.any(String));
  });

  it('recommends stories the reader has not started', async () => {
    const started = await writerWithStory(1);
    const untouched = await writerWithStory(1);
    const reader = await registerUser(app);
    await read(reader, started.story.id, started.chapterIds[0]!);

    const { body } = await dashboard(reader);
    const ids = body.recommendedStories.map((item) => item.story.id);
    expect(ids).not.toContain(started.story.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(body.recommendedStories.length).toBeLessThanOrEqual(8);
    if (untouched) expect(body.recommendedStories.every((item) => item.reason)).toBe(true);
  });

  it('builds only the sections the caller asked for and names the rest', async () => {
    const reader = await registerUser(app);
    const { status, body } = await dashboard(reader, '?sections=wallet,coins,subscription');

    expect(status).toBe(200);
    expect(body.omitted).toEqual([
      'continueReading',
      'library',
      'favorites',
      'history',
      'purchasedChapters',
      'notifications',
      'followingWriters',
      'recommendedStories',
    ]);
    expect(body.wallet.coinBalance).toBe(0);
    expect(body.coins.count).toBe(0);
    expect(body.library.count).toBe(0);
  });

  it('rejects a section name it does not serve', async () => {
    const reader = await registerUser(app);
    const response = await app.inject({
      method: 'GET',
      url: '/me/dashboard?sections=wallet,everything',
      headers: reader.auth,
    });
    expect(response.statusCode).toBe(400);
  });

  it('honours a larger row limit and refuses to go past the cap', async () => {
    const { story, chapterIds } = await writerWithStory(3);
    const reader = await registerUser(app);
    for (const chapterId of chapterIds) await read(reader, story.id, chapterId, 10);

    const wide = await dashboard(reader, '?sections=history&limit=2');
    expect(wide.body.history.items).toHaveLength(2);
    expect(wide.body.history.count).toBe(3);

    const tooBig = await app.inject({
      method: 'GET',
      url: '/me/dashboard?sections=history&limit=50',
      headers: reader.auth,
    });
    expect(tooBig.statusCode).toBe(400);
  });
});

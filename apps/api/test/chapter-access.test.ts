import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { CHAPTER_ACCESS } from '@qisso/shared';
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
} from './helpers.js';

let app: FastifyInstance;

interface ChapterBody {
  locked: boolean;
  body: string;
  isFreeTier: boolean;
  isUnlocked: boolean;
  unlockedWith: string | null;
  freeAt: string | null;
  coinPrice: number;
}

async function read(
  storyId: string,
  index: number,
  auth?: { authorization: string },
): Promise<ChapterBody> {
  const response = await app.inject({
    method: 'GET',
    url: `/stories/${storyId}/chapters/${index}`,
    ...(auth ? { headers: auth } : {}),
  });
  expect(response.statusCode).toBe(200);
  return response.json() as ChapterBody;
}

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

describe('free window', () => {
  it('ignores a price typed into one of the first ten chapters', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    const story = await createStory(app, writer);
    const priced = await addChapter(app, writer, story.id, { coinPrice: 40 });
    await publishStory(app, writer, story.id);

    const stored = await prisma.chapter.findUniqueOrThrow({ where: { id: priced.id } });
    expect(stored.isPremium).toBe(false);
    expect(stored.coinPrice).toBe(0);

    const chapter = await read(story.id, priced.index);
    expect(chapter.locked).toBe(false);
    expect(chapter.isFreeTier).toBe(true);
    expect(chapter.body.length).toBeGreaterThan(0);
  });

  it('turns a price down again when an early chapter is edited', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    const story = await createStory(app, writer);
    const chapter = await addChapter(app, writer, story.id);
    await publishStory(app, writer, story.id);

    const response = await app.inject({
      method: 'PATCH',
      url: `/chapters/${chapter.id}`,
      headers: writer.auth,
      payload: { coinPrice: 25 },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().isPremium).toBe(false);
    expect(response.json().coinPrice).toBe(0);
  });

  it('marks the free window in the story payload', async () => {
    const { story } = await seedStoryWithPremiumChapter(app, 50);
    const response = await app.inject({ method: 'GET', url: `/stories/${story.slug}` });
    const body = response.json() as {
      freeChapterCount: number;
      chapters: Array<{ index: number; isFreeTier: boolean; isUnlocked: boolean }>;
    };
    expect(body.freeChapterCount).toBe(CHAPTER_ACCESS.freeChapters);
    expect(body.chapters.filter((chapter) => chapter.isFreeTier)).toHaveLength(
      CHAPTER_ACCESS.freeChapters,
    );
    expect(body.chapters.at(-1)?.isUnlocked).toBe(false);
  });
});

describe('paid chapters', () => {
  it('locks a chapter past the free window and starts the free clock', async () => {
    const { story, premiumChapterId, premiumChapterIndex } = await seedStoryWithPremiumChapter(
      app,
      50,
    );
    const reader = await registerUser(app);

    const chapter = await read(story.id, premiumChapterIndex, reader.auth);
    expect(chapter.locked).toBe(true);
    expect(chapter.body).toBe('');
    expect(chapter.isFreeTier).toBe(false);
    expect(chapter.freeAt).toBeTruthy();

    const freeInMs = new Date(chapter.freeAt!).getTime() - Date.now();
    const expected = CHAPTER_ACCESS.autoFreeAfterHours * 60 * 60 * 1000;
    expect(Math.abs(freeInMs - expected)).toBeLessThan(60_000);

    const wait = await prisma.chapterUnlockWait.findUniqueOrThrow({
      where: { userId_chapterId: { userId: reader.id, chapterId: premiumChapterId } },
    });
    expect(wait.startedAt).toBeInstanceOf(Date);
  });

  it('keeps the clock running across visits', async () => {
    const { story, premiumChapterIndex } = await seedStoryWithPremiumChapter(app, 50);
    const reader = await registerUser(app);

    const first = await read(story.id, premiumChapterIndex, reader.auth);
    const second = await read(story.id, premiumChapterIndex, reader.auth);
    expect(second.freeAt).toBe(first.freeAt);
    expect(await prisma.chapterUnlockWait.count()).toBe(1);
  });

  it('opens on its own once the wait is over', async () => {
    const { story, premiumChapterId, premiumChapterIndex } = await seedStoryWithPremiumChapter(
      app,
      50,
    );
    const reader = await registerUser(app);
    await read(story.id, premiumChapterIndex, reader.auth);

    const past = new Date(Date.now() - (CHAPTER_ACCESS.autoFreeAfterHours + 1) * 60 * 60 * 1000);
    await prisma.chapterUnlockWait.updateMany({
      where: { userId: reader.id, chapterId: premiumChapterId },
      data: { startedAt: past },
    });

    const chapter = await read(story.id, premiumChapterIndex, reader.auth);
    expect(chapter.locked).toBe(false);
    expect(chapter.unlockedWith).toBe('WAIT');
    expect(chapter.body.length).toBeGreaterThan(0);

    const unlock = await prisma.unlock.findUniqueOrThrow({
      where: { userId_chapterId: { userId: reader.id, chapterId: premiumChapterId } },
    });
    expect(unlock.method).toBe('WAIT');
    expect(unlock.coinsSpent).toBe(0);
  });

  it('never starts a clock for a signed-out reader', async () => {
    const { story, premiumChapterIndex } = await seedStoryWithPremiumChapter(app, 50);
    const chapter = await read(story.id, premiumChapterIndex);
    expect(chapter.locked).toBe(true);
    expect(chapter.freeAt).toBeNull();
    expect(await prisma.chapterUnlockWait.count()).toBe(0);
  });
});

describe('unlock methods', () => {
  it('records a coin unlock with its method', async () => {
    const { premiumChapterId } = await seedStoryWithPremiumChapter(app, 50);
    const reader = await registerUser(app);
    await topUp(app, reader, 'pack-120');

    const unlock = await app.inject({
      method: 'POST',
      url: `/chapters/${premiumChapterId}/unlock`,
      headers: reader.auth,
    });
    expect(unlock.statusCode).toBe(200);
    expect(unlock.json().unlockedWith).toBe('COINS');

    const stored = await prisma.unlock.findUniqueOrThrow({
      where: { userId_chapterId: { userId: reader.id, chapterId: premiumChapterId } },
    });
    expect(stored.method).toBe('COINS');
  });

  it('trades a rewarded ad for the chapter without touching coins', async () => {
    const { story, premiumChapterId, premiumChapterIndex } = await seedStoryWithPremiumChapter(
      app,
      50,
    );
    const reader = await registerUser(app);

    const unlock = await app.inject({
      method: 'POST',
      url: `/chapters/${premiumChapterId}/unlock/ad`,
      headers: reader.auth,
    });
    expect(unlock.statusCode).toBe(200);
    expect(unlock.json().unlockedWith).toBe('AD');
    expect(unlock.json().coinsSpent).toBe(0);
    expect(unlock.json().wallet.coinBalance).toBe(0);

    const impression = await prisma.adImpression.findFirstOrThrow({
      where: { userId: reader.id, placement: 'rewarded' },
    });
    expect(impression.storyId).toBe(story.id);

    const chapter = await read(story.id, premiumChapterIndex, reader.auth);
    expect(chapter.locked).toBe(false);
    expect(chapter.unlockedWith).toBe('AD');
    expect(chapter.body.length).toBeGreaterThan(0);
  });

  it('refuses ad unlocks once the daily allowance is spent', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    const story = await createStory(app, writer);
    for (let i = 0; i < CHAPTER_ACCESS.freeChapters; i += 1) {
      await addChapter(app, writer, story.id, { publish: true });
    }
    const paid: string[] = [];
    for (let i = 0; i < CHAPTER_ACCESS.adUnlocksPerDay + 1; i += 1) {
      paid.push((await addChapter(app, writer, story.id, { coinPrice: 20 })).id);
    }
    await publishStory(app, writer, story.id);
    const reader = await registerUser(app);

    for (const chapterId of paid.slice(0, CHAPTER_ACCESS.adUnlocksPerDay)) {
      const allowed = await app.inject({
        method: 'POST',
        url: `/chapters/${chapterId}/unlock/ad`,
        headers: reader.auth,
      });
      expect(allowed.statusCode).toBe(200);
    }

    const blocked = await app.inject({
      method: 'POST',
      url: `/chapters/${paid.at(-1)!}/unlock/ad`,
      headers: reader.auth,
    });
    expect(blocked.statusCode).toBe(429);
  });

  it('rejects coin unlocks for chapters inside the free window', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    const story = await createStory(app, writer);
    const chapter = await addChapter(app, writer, story.id, { coinPrice: 30 });
    await publishStory(app, writer, story.id);

    const reader = await registerUser(app);
    const response = await app.inject({
      method: 'POST',
      url: `/chapters/${chapter.id}/unlock`,
      headers: reader.auth,
    });
    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe('chapter_is_free');
  });
});

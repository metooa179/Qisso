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

describe('Qisso Premium star', () => {
  it('marks a story as premium the moment a paid chapter lands', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    const story = await createStory(app, writer);

    // The free window (chapters 1-10) is all a free story gets: no star.
    for (let index = 1; index <= CHAPTER_ACCESS.freeChapters; index += 1) {
      await addChapter(app, writer, story.id, { title: `मुफ़्त ${index}`, publish: true });
    }
    await publishStory(app, writer, story.id);

    const before = await app.inject({ method: 'GET', url: `/stories/${story.slug}` });
    expect(before.statusCode).toBe(200);
    expect(before.json().isPremium).toBe(false);

    await addChapter(app, writer, story.id, { title: 'भुगतान वाला', coinPrice: 40, publish: true });

    const after = await app.inject({ method: 'GET', url: `/stories/${story.slug}` });
    expect(after.json().isPremium).toBe(true);
    expect(after.json().chapterCount).toBe(CHAPTER_ACCESS.freeChapters + 1);
    expect(after.json().freeChapterCount).toBe(CHAPTER_ACCESS.freeChapters);
  });

  it('carries the star into every list a reader browses', async () => {
    const { writer, story } = await seedStoryWithPremiumChapter(app);
    const free = await createStory(app, writer, { title: 'सिर्फ़ मुफ़्त कहानी' });
    await addChapter(app, writer, free.id, { publish: true });
    await publishStory(app, writer, free.id);

    const list = await app.inject({ method: 'GET', url: '/stories?limit=10' });
    const bySlug = new Map(
      (list.json().items as { slug: string; isPremium: boolean }[]).map((item) => [item.slug, item]),
    );
    expect(bySlug.get(story.slug)?.isPremium).toBe(true);
    expect(bySlug.get(free.slug)?.isPremium).toBe(false);

    const mine = await app.inject({ method: 'GET', url: `/users/${writer.id}/stories` });
    const mineBySlug = new Map(
      (mine.json().items as { slug: string; isPremium: boolean }[]).map((item) => [item.slug, item]),
    );
    expect(mineBySlug.get(story.slug)?.isPremium).toBe(true);
    expect(mineBySlug.get(free.slug)?.isPremium).toBe(false);
  });

  it('never stars a story whose paid chapter is unpublished', async () => {
    const writer: TestUser = await registerUser(app, { role: 'WRITER' });
    const story = await createStory(app, writer);
    for (let index = 1; index <= CHAPTER_ACCESS.freeChapters; index += 1) {
      await addChapter(app, writer, story.id, { title: `मुफ़्त ${index}`, publish: true });
    }
    await addChapter(app, writer, story.id, { title: 'ड्राफ़्ट', coinPrice: 30, publish: false });
    await publishStory(app, writer, story.id);

    const response = await app.inject({ method: 'GET', url: `/stories/${story.slug}` });
    expect(response.statusCode).toBe(200);
    expect(response.json().isPremium).toBe(false);
  });
});

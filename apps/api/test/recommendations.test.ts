import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type {
  RecommendationFeedView,
  RecommendationInsights,
  RecommendationRailId,
  RecommendationRuleView,
} from '@qisso/shared';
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
});

beforeEach(async () => {
  await resetDb();
});

const DAY = 24 * 60 * 60 * 1000;

async function publishedStory(
  writer: TestUser,
  overrides: Parameters<typeof createStory>[2] = {},
): Promise<{ id: string; slug: string; chapterId: string }> {
  const story = await createStory(app, writer, overrides);
  const chapter = await addChapter(app, writer, story.id);
  await publishStory(app, writer, story.id);
  return { ...story, chapterId: chapter.id };
}

/** Age a story so the new-writer window and recency behave predictably. */
async function ageStory(storyId: string, days: number): Promise<void> {
  const when = new Date(Date.now() - days * DAY);
  await prisma.story.update({ where: { id: storyId }, data: { publishedAt: when, createdAt: when } });
}

async function read(app: FastifyInstance, reader: TestUser, storyId: string, chapterId: string) {
  const response = await app.inject({
    method: 'POST',
    url: `/stories/${storyId}/progress`,
    headers: reader.auth,
    payload: { chapterId, percent: 40 },
  });
  expect(response.statusCode).toBe(200);
}

async function feed(
  user?: TestUser,
  query = '',
): Promise<RecommendationFeedView> {
  const response = await app.inject({
    method: 'GET',
    url: `/recommendations${query}`,
    ...(user ? { headers: user.auth } : {}),
  });
  expect(response.statusCode).toBe(200);
  return response.json() as RecommendationFeedView;
}

function rail(feedView: RecommendationFeedView, id: RecommendationRailId) {
  return feedView.rails.find((row) => row.id === id);
}

async function staff(role: 'ADMIN' | 'MODERATOR'): Promise<TestUser> {
  // Sign-up only ever creates readers, so the role is granted the way an admin
  // would grant it: straight on the row.
  const user = await registerUser(app);
  await prisma.user.update({ where: { id: user.id }, data: { role } });
  return user;
}

describe('recommendations — PRD §29', () => {
  it('builds rails from reading history, favourite shelves and preferred languages', async () => {
    const reader = await registerUser(app);
    const dramaWriter = await registerUser(app);
    const romanceWriter = await registerUser(app);
    const englishWriter = await registerUser(app);

    // One shelf each, so the affinity comes from the shelf under test only.
    const readStory = await publishedStory(dramaWriter, {
      title: 'दीये की रात',
      categories: ['drama'],
    });
    const moreDrama = await publishedStory(dramaWriter, {
      title: 'दूसरा दीया',
      categories: ['drama'],
    });
    const romance = await publishedStory(romanceWriter, {
      title: 'पहली बारिश',
      categories: ['romance'],
    });
    const english = await publishedStory(englishWriter, {
      title: 'The Long Night',
      language: 'en',
      categories: ['drama'],
    });

    await read(app, reader, readStory.id, readStory.chapterId);
    // The reader's taste is explicit here: drama shelf, English content.
    const follow = await app.inject({
      method: 'POST',
      url: '/categories/drama/follow',
      headers: reader.auth,
    });
    expect(follow.statusCode).toBe(200);
    const prefs = await app.inject({
      method: 'PATCH',
      url: '/me/home',
      headers: reader.auth,
      payload: { languages: ['en'] },
    });
    expect(prefs.statusCode).toBe(200);

    const view = await feed(reader);
    expect(view.personalised).toBe(true);

    const history = rail(view, 'fromHistory');
    expect(history).toBeDefined();
    expect(history?.items.every((item) => item.reason === 'HISTORY')).toBe(true);
    // The drama shelf came from the reader's history, so romance stays out.
    expect(history?.items.some((item) => item.story.id === moreDrama.id)).toBe(true);
    expect(history?.items.some((item) => item.story.id === romance.id)).toBe(false);
    // The story they already read is not offered back.
    expect(history?.items.some((item) => item.story.id === readStory.id)).toBe(false);

    const shelves = rail(view, 'favoriteCategories');
    expect(shelves?.items.every((item) => item.reason === 'CATEGORY')).toBe(true);
    expect(shelves?.items.every((item) => item.story.categories.includes('drama'))).toBe(true);

    const languages = rail(view, 'preferredLanguages');
    expect(languages).toBeDefined();
    expect(languages?.items.every((item) => item.reason === 'LANGUAGE')).toBe(true);
    expect(languages?.items.every((item) => item.story.language === 'en')).toBe(true);
    expect(languages?.items.some((item) => item.story.id === english.id)).toBe(true);
  });

  it('orders the trending rail by reads inside the admin window', async () => {
    const reader = await registerUser(app);
    const writer = await registerUser(app);
    const quiet = await publishedStory(writer, { title: 'शांत कहानी' });
    const busy = await publishedStory(writer, { title: 'शोर वाली कहानी' });

    const otherReader = await registerUser(app);
    const anotherReader = await registerUser(app);
    // Two fresh reads on one story; the other was only read weeks ago.
    await read(app, otherReader, busy.id, busy.chapterId);
    await read(app, anotherReader, busy.id, busy.chapterId);
    await read(app, otherReader, quiet.id, quiet.chapterId);
    // `readAt` is an @updatedAt column, so Prisma would overwrite any value it
    // is given; raw SQL is the only way to age the row for the window test.
    await prisma.$executeRaw`UPDATE "ReadingHistory" SET "readAt" = ${new Date(
      Date.now() - 40 * DAY,
    )} WHERE "storyId" = ${quiet.id}`;

    const view = await feed(reader);
    const trending = rail(view, 'trending');
    expect(trending).toBeDefined();
    expect(trending?.items.every((item) => item.reason === 'TRENDING')).toBe(true);
    expect(trending?.items[0]?.story.id).toBe(busy.id);
    expect(trending?.items.some((item) => item.story.id === quiet.id)).toBe(false);
  });

  it('gives new writers a rail and a slot in the main feed', async () => {
    const reader = await registerUser(app);
    const veteran = await registerUser(app);
    const newcomer = await registerUser(app);

    const old = await publishedStory(veteran, { title: 'पुरानी कहानी' });
    await ageStory(old.id, 120);
    await prisma.story.update({ where: { id: old.id }, data: { readCount: 900, likeCount: 120 } });

    const fresh = await publishedStory(newcomer, { title: 'पहली कहानी' });

    const view = await feed(reader);
    const newWriters = rail(view, 'newWriters');
    expect(newWriters).toBeDefined();
    expect(newWriters?.items.every((item) => item.reason === 'NEW_WRITER')).toBe(true);
    expect(newWriters?.items.every((item) => item.newWriter)).toBe(true);
    expect(newWriters?.items.some((item) => item.story.id === fresh.id)).toBe(true);
    expect(newWriters?.items.some((item) => item.story.id === old.id)).toBe(false);

    // The exploration quota mixes that same story into "for you", not at the end.
    const forYou = rail(view, 'forYou');
    expect(forYou?.items.some((item) => item.story.id === fresh.id)).toBe(true);
  });

  it('honours the per-author cap so one writer cannot own a rail', async () => {
    const reader = await registerUser(app);
    const prolific = await registerUser(app);
    for (let i = 0; i < 4; i += 1) {
      const story = await publishedStory(prolific, { title: `कहानी ${i + 1}` });
      await prisma.story.update({ where: { id: story.id }, data: { readCount: 500 - i } });
    }
    for (let i = 0; i < 3; i += 1) {
      const writer = await registerUser(app);
      const story = await publishedStory(writer, { title: `दूसरी कहानी ${i + 1}` });
      await prisma.story.update({ where: { id: story.id }, data: { readCount: 10 } });
    }

    const view = await feed(reader);
    const forYou = rail(view, 'forYou');
    const perAuthor = new Map<string, number>();
    for (const item of forYou?.items ?? []) {
      perAuthor.set(item.story.author.id, (perAuthor.get(item.story.author.id) ?? 0) + 1);
    }
    expect(Math.max(...perAuthor.values())).toBeLessThanOrEqual(2);
    // Diversity is not a licence to drop the best writer: they still appear.
    expect(perAuthor.get(prolific.id)).toBe(2);
  });

  it('never recommends the reader their own work or a blocked writer', async () => {
    const reader = await registerUser(app);
    const mine = await publishedStory(reader, { title: 'मेरी कहानी' });
    const blockedWriter = await registerUser(app);
    const blocked = await publishedStory(blockedWriter, { title: 'ब्लॉक वाली' });
    const other = await registerUser(app);
    const visible = await publishedStory(other, { title: 'दिखने वाली' });

    const block = await app.inject({
      method: 'POST',
      url: `/users/${blockedWriter.id}/block`,
      headers: reader.auth,
    });
    expect([200, 201]).toContain(block.statusCode);

    const view = await feed(reader);
    const ids = view.rails.flatMap((row) => row.items.map((item) => item.story.id));
    expect(ids).not.toContain(mine.id);
    expect(ids).not.toContain(blocked.id);
    expect(ids).toContain(visible.id);
  });

  it('serves anonymous readers trending and new writers without a taste profile', async () => {
    const writer = await registerUser(app);
    const story = await publishedStory(writer, { title: 'सबके लिए' });

    const view = await feed();
    expect(view.personalised).toBe(false);
    expect(view.rails.some((row) => row.id === 'forYou')).toBe(true);
    expect(view.rails.some((row) => row.id === 'fromHistory')).toBe(false);
    expect(view.rails.flatMap((row) => row.items.map((item) => item.story.id))).toContain(story.id);
  });

  it('lets an admin tune the rules and drops rails they switch off', async () => {
    const reader = await registerUser(app);
    const writer = await registerUser(app);
    await publishedStory(writer, { title: 'कुछ भी' });

    const defaults = await app.inject({
      method: 'GET',
      url: '/admin/recommendations/rules',
      headers: (await staff('ADMIN')).auth,
    });
    expect(defaults.statusCode).toBe(200);
    const start = defaults.json() as RecommendationRuleView;
    expect(start.updatedAt).toBeNull();
    expect(start.enabledRails).toHaveLength(6);

    const admin = await staff('ADMIN');
    const patch = await app.inject({
      method: 'PATCH',
      url: '/admin/recommendations/rules',
      headers: admin.auth,
      payload: { newWriterDays: 1, maxPerAuthor: 1, enabledRails: ['forYou'] },
    });
    expect(patch.statusCode).toBe(200);
    const saved = patch.json() as RecommendationRuleView;
    expect(saved.newWriterDays).toBe(1);
    expect(saved.maxPerAuthor).toBe(1);
    expect(saved.enabledRails).toEqual(['forYou']);
    expect(saved.updatedByName).not.toBeNull();

    const audited = await prisma.auditLog.findFirst({
      where: { action: 'recommendation.rules.update', targetId: 'default' },
    });
    expect(audited).not.toBeNull();

    const view = await feed(reader);
    expect(view.rails.map((row) => row.id)).toEqual(['forYou']);
    expect(view.disabledRails).toContain('newWriters');

    // A moderator may tune content rules too; a reader may not.
    const moderator = await staff('MODERATOR');
    const moderatorPatch = await app.inject({
      method: 'PATCH',
      url: '/admin/recommendations/rules',
      headers: moderator.auth,
      payload: { trendingWeight: 40 },
    });
    expect(moderatorPatch.statusCode).toBe(200);

    const readerPatch = await app.inject({
      method: 'PATCH',
      url: '/admin/recommendations/rules',
      headers: reader.auth,
      payload: { trendingWeight: 40 },
    });
    expect(readerPatch.statusCode).toBe(403);
  });

  it('rejects rule values outside the allowed bounds', async () => {
    const admin = await staff('ADMIN');
    const tooBig = await app.inject({
      method: 'PATCH',
      url: '/admin/recommendations/rules',
      headers: admin.auth,
      payload: { trendingWeight: 500 },
    });
    expect(tooBig.statusCode).toBe(400);

    const noRails = await app.inject({
      method: 'PATCH',
      url: '/admin/recommendations/rules',
      headers: admin.auth,
      payload: { enabledRails: [] },
    });
    expect(noRails.statusCode).toBe(400);

    const unknownRail = await app.inject({
      method: 'PATCH',
      url: '/admin/recommendations/rules',
      headers: admin.auth,
      payload: { enabledRails: ['nonsense'] },
    });
    expect(unknownRail.statusCode).toBe(400);
  });

  it('records impressions and reports fairness to the admin', async () => {
    const reader = await registerUser(app);
    const writer = await registerUser(app);
    await publishedStory(writer, { title: 'रिपोर्ट वाली' });

    await feed(reader);
    await feed(reader);

    const admin = await staff('ADMIN');
    const response = await app.inject({
      method: 'GET',
      url: '/admin/recommendations/insights?days=7',
      headers: admin.auth,
    });
    expect(response.statusCode).toBe(200);
    const report = response.json() as RecommendationInsights;
    expect(report.impressions).toBeGreaterThan(0);
    expect(report.readers).toBe(1);
    expect(report.authors).toBeGreaterThan(0);
    expect(report.newWriterShare).toBeGreaterThan(0);
    expect(report.diversity).toBeGreaterThan(0);
    expect(report.rails.some((row) => row.rail === 'forYou')).toBe(true);
  });

  it('narrows the rails when the client asks for one', async () => {
    const writer = await registerUser(app);
    await publishedStory(writer, { title: 'एक रेल' });

    const view = await feed(undefined, '?rails=newWriters&limit=3');
    expect(view.rails.map((row) => row.id)).toEqual(['newWriters']);
    expect(view.rails[0]?.items.length).toBeLessThanOrEqual(3);
  });
});

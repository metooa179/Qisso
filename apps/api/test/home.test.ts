import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { HomeFeedView, HomePreferenceView, StorySummary } from '@qisso/shared';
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

async function home(viewer?: TestUser): Promise<HomeFeedView> {
  const response = await app.inject({
    method: 'GET',
    url: '/home',
    ...(viewer ? { headers: viewer.auth } : {}),
  });
  expect(response.statusCode).toBe(200);
  return response.json() as HomeFeedView;
}

async function savePrefs(
  viewer: TestUser,
  payload: Record<string, unknown>,
): Promise<HomePreferenceView> {
  const response = await app.inject({
    method: 'PATCH',
    url: '/me/home',
    headers: viewer.auth,
    payload,
  });
  expect(response.statusCode).toBe(200);
  return response.json() as HomePreferenceView;
}

/** A writer with one published story and one chapter, ready for the rails. */
async function seedWriter(options: { category?: string; language?: string } = {}) {
  const writer = await registerUser(app, { displayName: 'Lekhak' });
  const story = await createStory(app, writer, {
    category: options.category ?? 'drama',
    language: options.language ?? 'hi',
  });
  await addChapter(app, writer, story.id, { title: 'पहला अध्याय' });
  await publishStory(app, writer, story.id);
  return { writer, story };
}

describe('home dashboard', () => {
  it('returns every section for a signed-out reader', async () => {
    const { writer } = await seedWriter();
    const feed = await home();

    expect(feed.mode).toBe('POPULAR');
    expect(feed.featured).toHaveLength(0);
    expect(feed.recommended.length).toBeGreaterThan(0);
    expect(feed.trending.length).toBeGreaterThan(0);
    expect(feed.recentlyPublished.length).toBeGreaterThan(0);
    expect(feed.newChapters.length).toBeGreaterThan(0);
    expect(feed.newChapters[0]?.chapterTitle).toBe('पहला अध्याय');
    expect(feed.popularWriters[0]?.id).toBe(writer.id);
    expect(feed.recommendedAuthors[0]?.id).toBe(writer.id);
    expect(feed.popularCategories[0]?.slug).toBe('drama');
    expect(feed.continueReading).toHaveLength(0);
  });

  it('puts admin-pinned stories on the featured rail in rank order', async () => {
    const first = await seedWriter({ category: 'romance' });
    const second = await seedWriter({ category: 'crime' });
    await prisma.story.update({ where: { id: first.story.id }, data: { featuredRank: 2 } });
    await prisma.story.update({ where: { id: second.story.id }, data: { featuredRank: 1 } });

    const feed = await home();
    expect(feed.featured.map((story) => story.id)).toEqual([second.story.id, first.story.id]);
  });

  it('labels a sponsored story and keeps it on its own rail', async () => {
    const { story } = await seedWriter();
    const admin = await registerUser(app);
    await prisma.user.update({ where: { id: admin.id }, data: { role: 'ADMIN' } });

    const response = await app.inject({
      method: 'POST',
      url: `/admin/stories/${story.id}/sponsor`,
      headers: admin.auth,
      payload: { sponsored: true, sponsorName: 'Sahitya Bazaar' },
    });
    expect(response.statusCode).toBe(200);

    const feed = await home();
    expect(feed.sponsored).toHaveLength(1);
    expect(feed.sponsored[0]?.sponsored).toBe(true);
    expect(feed.sponsored[0]?.sponsorName).toBe('Sahitya Bazaar');
    // The label has to survive into every other rail the story appears in.
    expect(feed.recentlyPublished[0]?.sponsored).toBe(true);
  });

  it('stores the reader’s section choices and honours them', async () => {
    const { writer } = await seedWriter();
    const reader = await registerUser(app, { displayName: 'Pathak' });

    const saved = await savePrefs(reader, { hiddenSections: ['trending', 'popularWriters'] });
    expect(saved.hiddenSections).toEqual(['trending', 'popularWriters']);

    const feed = await home(reader);
    expect(feed.hiddenSections).toEqual(['trending', 'popularWriters']);
    expect(feed.trending).toHaveLength(0);
    expect(feed.popularWriters).toHaveLength(0);
    // Everything the reader kept is still drawn.
    expect(feed.recommended.length).toBeGreaterThan(0);
    expect(feed.recommendedAuthors.some((author) => author.id === writer.id)).toBe(true);
  });

  it('keeps the featured rail on even when asked to hide it', async () => {
    const reader = await registerUser(app);
    const saved = await savePrefs(reader, { hiddenSections: ['featured'] });
    expect(saved.hiddenSections).toEqual([]);
  });

  it('rejects an interest the catalogue does not have', async () => {
    const reader = await registerUser(app);
    const response = await app.inject({
      method: 'PATCH',
      url: '/me/home',
      headers: reader.auth,
      payload: { interests: ['not-a-shelf'] },
    });
    expect(response.statusCode).toBe(400);
  });

  it('ranks picked interests into the recommendations', async () => {
    const romance = await seedWriter({ category: 'romance' });
    const crime = await seedWriter({ category: 'crime' });
    const reader = await registerUser(app);

    await savePrefs(reader, { interests: ['romance'] });
    const feed = await home(reader);

    expect(feed.interests).toEqual(['romance']);
    expect(feed.mode).toBe('PERSONALISED');
    const ids = feed.recommended.map((story: StorySummary) => story.id);
    expect(ids).toContain(romance.story.id);
    expect(ids).toContain(crime.story.id);
    expect(feed.recommended[0]?.id).toBe(romance.story.id);
  });

  it('resumes where the reader stopped', async () => {
    const { story } = await seedWriter();
    const reader = await registerUser(app);
    const chapter = await prisma.chapter.findFirstOrThrow({ where: { storyId: story.id } });

    await prisma.readProgress.create({
      data: { userId: reader.id, storyId: story.id, chapterId: chapter.id, percent: 42 },
    });

    const feed = await home(reader);
    expect(feed.continueReading).toHaveLength(1);
    expect(feed.continueReading[0]?.percent).toBe(42);
    expect(feed.continueReading[0]?.story.id).toBe(story.id);
  });

  it('drops a finished story from continue reading', async () => {
    const { story } = await seedWriter();
    const reader = await registerUser(app);
    const chapter = await prisma.chapter.findFirstOrThrow({ where: { storyId: story.id } });

    await prisma.story.update({ where: { id: story.id }, data: { chapterCount: 1 } });
    await prisma.readProgress.create({
      data: { userId: reader.id, storyId: story.id, chapterId: chapter.id, percent: 100 },
    });

    const feed = await home(reader);
    expect(feed.continueReading).toHaveLength(0);
  });

  it('hides a blocked writer from every rail', async () => {
    const blocked = await seedWriter();
    const reader = await registerUser(app);

    await app.inject({
      method: 'POST',
      url: `/users/${blocked.writer.id}/block`,
      headers: reader.auth,
    });

    const feed = await home(reader);
    const everywhere = [
      ...feed.recommended,
      ...feed.trending,
      ...feed.recentlyPublished,
      ...feed.newChapters.map((row) => row.story),
    ];
    expect(everywhere.some((story) => story.author.id === blocked.writer.id)).toBe(false);
    expect(feed.popularWriters.some((author) => author.id === blocked.writer.id)).toBe(false);
  });

  it('keeps a private writer’s story out until the follow is accepted', async () => {
    const { writer, story } = await seedWriter();
    await app.inject({
      method: 'PATCH',
      url: '/me',
      headers: writer.auth,
      payload: { profileVisibility: 'PRIVATE' },
    });
    const reader = await registerUser(app);

    const before = await home(reader);
    expect(before.recentlyPublished.some((row) => row.id === story.id)).toBe(false);

    await app.inject({
      method: 'POST',
      url: `/users/${writer.id}/follow`,
      headers: reader.auth,
    });
    const accepted = await app.inject({
      method: 'POST',
      url: `/me/follow-requests/${reader.id}`,
      headers: writer.auth,
      payload: { action: 'ACCEPT' },
    });
    expect(accepted.statusCode).toBe(200);

    const after = await home(reader);
    expect(after.recentlyPublished.some((row) => row.id === story.id)).toBe(true);
  });

  it('never recommends the reader their own story', async () => {
    const { writer } = await seedWriter();
    const feed = await home(writer);
    expect(feed.recommended.some((story) => story.author.id === writer.id)).toBe(false);
    expect(feed.recommendedAuthors.some((author) => author.id === writer.id)).toBe(false);
  });
});

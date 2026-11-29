import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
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

interface ForYouBody {
  mode: 'PERSONALISED' | 'POPULAR';
  items: Array<{ id: string; title: string }>;
  ownStoriesOnly?: boolean;
}

async function publish(
  user: TestUser,
  overrides: Parameters<typeof createStory>[2] = {},
): Promise<{ id: string; slug: string }> {
  const story = await createStory(app, user, overrides);
  await addChapter(app, user, story.id, { publish: true });
  await publishStory(app, user, story.id);
  return story;
}

async function forYou(user?: TestUser, limit = 10): Promise<ForYouBody> {
  const response = await app.inject({
    method: 'GET',
    url: `/feed/for-you?limit=${limit}`,
    ...(user ? { headers: user.auth } : {}),
  });
  expect(response.statusCode).toBe(200);
  return response.json() as ForYouBody;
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

describe('for-you feed', () => {
  it('serves the popularity pool to signed-out readers', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    const quiet = await publish(writer, { title: 'शांत कहानी' });
    const hit = await publish(writer, { title: 'लोकप्रिय कहानी' });
    await prisma.story.update({ where: { id: hit.id }, data: { readCount: 500, likeCount: 60 } });

    const body = await forYou();
    expect(body.mode).toBe('POPULAR');
    expect(body.items[0]?.id).toBe(hit.id);
    expect(body.items.map((row) => row.id)).toContain(quiet.id);
  });

  it('ranks a followed author above a more popular stranger', async () => {
    const followedAuthor = await registerUser(app, {
      role: 'WRITER',
      displayName: 'पसंदीदा लेखक',
    });
    const stranger = await registerUser(app, {
      role: 'WRITER',
      displayName: 'अनजान लेखक',
    });
    const reader = await registerUser(app);

    const followedStory = await publish(followedAuthor, { title: 'मेरा लेखक' });
    const strangerStory = await publish(stranger, {
      title: 'सबसे लोकप्रिय',
    });
    await prisma.story.update({
      where: { id: strangerStory.id },
      data: { readCount: 900, likeCount: 120, commentCount: 20, shareCount: 30 },
    });
    await prisma.follow.create({
      data: { followerId: reader.id, followingId: followedAuthor.id },
    });

    const body = await forYou(reader);
    expect(body.mode).toBe('PERSONALISED');
    expect(body.items[0]?.id).toBe(followedStory.id);
    expect(body.items.map((row) => row.id)).toContain(strangerStory.id);
  });

  it('never returns the reader own stories', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    const mine = await publish(writer, { title: 'मेरी अपनी कहानी' });
    await prisma.story.update({ where: { id: mine.id }, data: { readCount: 400 } });

    const body = await forYou(writer);
    expect(body.items.map((row) => row.id)).not.toContain(mine.id);
    expect(body.ownStoriesOnly).toBe(true);
  });

  it('demotes a story the reader already started', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    const reader = await registerUser(app);
    const read = await publish(writer, { title: 'पढ़ी हुई' });
    const fresh = await publish(writer, { title: 'नई कहानी' });

    for (const story of [read, fresh]) {
      await prisma.story.update({
        where: { id: story.id },
        data: { readCount: 200, likeCount: 20, commentCount: 4, shareCount: 2 },
      });
    }
    const chapter = await prisma.chapter.findFirstOrThrow({ where: { storyId: read.id } });
    await prisma.readProgress.create({
      data: { userId: reader.id, storyId: read.id, chapterId: chapter.id },
    });

    const body = await forYou(reader);
    const order = body.items.map((row) => row.id);
    expect(order.indexOf(fresh.id)).toBeLessThan(order.indexOf(read.id));
  });

  it('gives one author at most two slots on a broad catalogue', async () => {
    const prolific = await registerUser(app, { role: 'WRITER' });
    const otherA = await registerUser(app, { role: 'WRITER' });
    const otherB = await registerUser(app, { role: 'WRITER' });
    const reader = await registerUser(app);

    const ids: string[] = [];
    for (let index = 0; index < 5; index += 1) {
      const story = await publish(prolific, { title: `कहानी ${index}` });
      ids.push(story.id);
      await prisma.story.update({
        where: { id: story.id },
        data: { readCount: 300 - index, likeCount: 30 },
      });
    }
    for (const author of [otherA, otherB]) {
      await publish(author, { title: 'दूसरा लेखक' });
    }

    const body = await forYou(reader);
    const fromProlific = body.items.filter((row) => ids.includes(row.id));
    expect(fromProlific).toHaveLength(2);
  });

  it('respects the requested limit and rejects nonsense values', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    for (let index = 0; index < 4; index += 1) {
      await publish(writer, { title: `सीमा ${index}` });
    }

    const limited = await forYou(undefined, 3);
    expect(limited.items).toHaveLength(3);

    const fallback = await app.inject({ method: 'GET', url: '/feed/for-you?limit=abc' });
    expect(fallback.statusCode).toBe(200);
    expect((fallback.json() as ForYouBody).items.length).toBeLessThanOrEqual(24);
  });
});

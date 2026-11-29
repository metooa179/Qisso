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

async function publish(
  user: TestUser,
  overrides: Parameters<typeof createStory>[2] = {},
): Promise<{ id: string; slug: string }> {
  const story = await createStory(app, user, overrides);
  await addChapter(app, user, story.id, { publish: true });
  await publishStory(app, user, story.id);
  return story;
}

async function toggleFollow(user: TestUser, slug: string) {
  const response = await app.inject({
    method: 'POST',
    url: `/categories/${slug}/follow`,
    headers: user.auth,
  });
  return { status: response.statusCode, body: response.json() as Record<string, unknown> };
}

async function following(user: TestUser): Promise<string[]> {
  const response = await app.inject({
    method: 'GET',
    url: '/categories/following',
    headers: user.auth,
  });
  expect(response.statusCode).toBe(200);
  return (response.json() as { slugs: string[] }).slugs;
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

describe('category following', () => {
  it('toggles a shelf on and off and reports the running count', async () => {
    const reader = await registerUser(app);

    const first = await toggleFollow(reader, 'horror');
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ following: true, followedCount: 1 });
    expect(await following(reader)).toEqual(['horror']);

    const second = await toggleFollow(reader, 'female-horror');
    expect(second.body).toEqual({ following: true, followedCount: 2 });

    const off = await toggleFollow(reader, 'horror');
    expect(off.body).toEqual({ following: false, followedCount: 1 });
    expect(await following(reader)).toEqual(['female-horror']);
  });

  it('keeps each reader list separate', async () => {
    const first = await registerUser(app);
    const second = await registerUser(app);
    await toggleFollow(first, 'romance');
    await toggleFollow(second, 'crime');

    expect(await following(first)).toEqual(['romance']);
    expect(await following(second)).toEqual(['crime']);
  });

  it('rejects an unknown shelf and an anonymous caller', async () => {
    const reader = await registerUser(app);
    expect((await toggleFollow(reader, 'not-a-shelf')).status).toBe(404);

    const anonymous = await app.inject({ method: 'GET', url: '/categories/following' });
    expect(anonymous.statusCode).toBe(401);
  });

  it('boosts a followed shelf above a more popular stranger', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    const reader = await registerUser(app);

    const followed = await publish(writer, {
      title: 'डरावनी कहानी',
      categories: ['horror', 'female-horror', 'drama'],
    });
    const popular = await publish(writer, {
      title: 'सबसे लोकप्रिय',
      categories: ['romance', 'family-drama', 'social'],
    });
    await prisma.story.update({
      where: { id: popular.id },
      data: { readCount: 900, likeCount: 120, commentCount: 20, shareCount: 30 },
    });
    await toggleFollow(reader, 'horror');

    const response = await app.inject({
      method: 'GET',
      url: '/feed/for-you?limit=10',
      headers: reader.auth,
    });
    const body = response.json() as { items: Array<{ id: string }> };
    expect(body.items[0]?.id).toBe(followed.id);
  });

  it('matches a followed shelf that is not the story primary category', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    const reader = await registerUser(app);

    const secondary = await publish(writer, {
      title: 'तीसरी शेल्फ पर',
      categories: ['drama', 'life', 'cyber-crime'],
    });
    const plain = await publish(writer, {
      title: 'सादा रोमांस',
      categories: ['romance', 'family-drama', 'social'],
    });
    await prisma.story.update({
      where: { id: plain.id },
      data: { readCount: 500, likeCount: 80, commentCount: 10, shareCount: 10 },
    });
    const other = await publish(writer, {
      title: 'दूसरा',
      categories: ['memoir', 'life', 'drama'],
    });
    await toggleFollow(reader, 'cyber-crime');

    const response = await app.inject({
      method: 'GET',
      url: '/feed/for-you?limit=10',
      headers: reader.auth,
    });
    const order = (response.json() as { items: Array<{ id: string }> }).items.map(
      (row) => row.id,
    );
    expect(order[0]).toBe(secondary.id);
    expect(order).toContain(other.id);
  });
});

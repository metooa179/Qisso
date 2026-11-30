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
let writer: TestUser;

beforeAll(async () => {
  app = await makeApp();
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

beforeEach(async () => {
  await resetDb();
  writer = await registerUser(app, { role: 'WRITER', displayName: 'कहानीकार' });

  const hindi = await createStory(app, writer, {
    title: 'चाँद की गली',
    language: 'hi',
    category: 'romance',
  });
  const tamil = await createStory(app, writer, {
    title: 'Nilavu Veedu',
    description: 'A story about a house under the moon and the family inside it.',
    language: 'ta',
    category: 'drama',
  });
  const horror = await createStory(app, writer, {
    title: 'आधी रात की आवाज़',
    language: 'hi',
    category: 'horror',
  });

  for (const story of [hindi, tamil, horror]) {
    await addChapter(app, writer, story.id, { publish: true });
    await publishStory(app, writer, story.id);
  }
});

describe('discovery', () => {
  it('lists only published stories', async () => {
    const draft = await createStory(app, writer, { title: 'अधूरी कहानी' });
    await addChapter(app, writer, draft.id, { publish: true });

    const response = await app.inject({ method: 'GET', url: '/stories' });
    const body = response.json() as { items: Array<{ title: string }> };
    expect(body.items).toHaveLength(3);
    expect(body.items.map((s) => s.title)).not.toContain('अधूरी कहानी');
  });

  it('filters by language and category', async () => {
    const hindi = await app.inject({ method: 'GET', url: '/stories?language=hi' });
    expect(hindi.json().items).toHaveLength(2);

    const tamil = await app.inject({ method: 'GET', url: '/stories?language=ta' });
    expect(tamil.json().items).toHaveLength(1);
    expect(tamil.json().items[0].title).toBe('Nilavu Veedu');

    const horror = await app.inject({ method: 'GET', url: '/stories?category=horror' });
    expect(horror.json().items).toHaveLength(1);
    expect(horror.json().items[0].title).toBe('आधी रात की आवाज़');
  });

  it('files a story under three categories and searches all of them', async () => {
    const filed = await createStory(app, writer, {
      title: 'तीन रैक की कहानी',
      categories: ['romance', 'murder-mystery', 'cyber-crime'],
    });
    await addChapter(app, writer, filed.id, { publish: true });
    await publishStory(app, writer, filed.id);

    for (const shelf of ['romance', 'murder-mystery', 'cyber-crime']) {
      const listed = await app.inject({ method: 'GET', url: `/stories?category=${shelf}` });
      expect((listed.json().items as Array<{ id: string }>).map((item) => item.id)).toContain(
        filed.id,
      );
    }

    const detail = await app.inject({ method: 'GET', url: `/stories/${filed.slug}` });
    const body = detail.json() as { category: string; categories: string[] };
    expect(body.categories).toEqual(['romance', 'murder-mystery', 'cyber-crime']);
    // The first pick is the story's shelf, so shelves stay sortable in one column.
    expect(body.category).toBe('romance');
  });

  it('refuses a story with no shelf, too many shelves, repeats or an unknown slug', async () => {
    const payload = {
      title: 'अधूरी रैक',
      description: 'एक कहानी जिसमें श्रेणियों की गिनती अधूरी है।',
      language: 'hi',
    };
    const post = (categories: string[]) =>
      app.inject({
        method: 'POST',
        url: '/stories',
        headers: writer.auth,
        payload: { ...payload, categories },
      });

    expect((await post([])).statusCode).toBe(400);
    expect((await post(['romance', 'thriller', 'horror', 'crime', 'poetry', 'events'])).statusCode).toBe(400);
    expect((await post(['romance', 'romance', 'horror'])).statusCode).toBe(400);
    expect((await post(['romance', 'thriller', 'not-a-shelf'])).statusCode).toBe(400);
    expect((await post(['romance'])).statusCode).toBe(201);
    expect((await post(['romance', 'thriller', 'horror', 'crime', 'poetry'])).statusCode).toBe(201);
  });

  it('searches title, description and writer name', async () => {
    const byTitle = await app.inject({ method: 'GET', url: '/stories?q=चाँद' });
    expect(byTitle.json().items).toHaveLength(1);

    const byDescription = await app.inject({ method: 'GET', url: '/stories?q=family' });
    expect(byDescription.json().items).toHaveLength(1);

    const byAuthor = await app.inject({ method: 'GET', url: `/stories?q=${encodeURIComponent('कहानीकार')}` });
    expect(byAuthor.json().items).toHaveLength(3);
  });

  it('finds a story by a writer tag', async () => {
    const tagged = await createStory(app, writer, {
      title: 'Tagged story',
      language: 'en',
      category: 'thriller',
    });
    const response = await app.inject({
      method: 'PATCH',
      url: `/stories/${tagged.id}`,
      headers: writer.auth,
      payload: { tags: ['night-train'] },
    });
    expect(response.statusCode).toBe(200);
    await addChapter(app, writer, tagged.id, { publish: true });
    await publishStory(app, writer, tagged.id);

    const found = await app.inject({ method: 'GET', url: '/stories?q=night-train' });
    const items = found.json().items as Array<{ id: string }>;
    expect(items.map((item) => item.id)).toContain(tagged.id);

    const missing = await app.inject({ method: 'GET', url: '/stories?q=day-bus' });
    expect(missing.json().items).toHaveLength(0);
  });

  it('paginates with an opaque cursor', async () => {
    const first = await app.inject({ method: 'GET', url: '/stories?limit=2' });
    const firstBody = first.json() as { items: unknown[]; nextCursor: string | null };
    expect(firstBody.items).toHaveLength(2);
    expect(firstBody.nextCursor).toBeTruthy();

    const second = await app.inject({
      method: 'GET',
      url: `/stories?limit=2&cursor=${encodeURIComponent(firstBody.nextCursor!)}`,
    });
    const secondBody = second.json() as { items: unknown[]; nextCursor: string | null };
    expect(secondBody.items).toHaveLength(1);
    expect(secondBody.nextCursor).toBeNull();
  });

  it('ranks popular stories first', async () => {
    const list = await app.inject({ method: 'GET', url: '/stories?sort=popular' });
    const items = list.json().items as Array<{ id: string; readCount: number }>;
    expect(items.every((s) => typeof s.readCount === 'number')).toBe(true);

    const target = items[items.length - 1]!;
    await prisma.story.update({ where: { id: target.id }, data: { readCount: 500 } });

    const after = await app.inject({ method: 'GET', url: '/stories?sort=popular' });
    expect((after.json().items as Array<{ id: string }>)[0]?.id).toBe(target.id);
  });

  it('suggests other stories and never the story itself', async () => {
    const list = await app.inject({ method: 'GET', url: '/stories' });
    const target = (list.json().items as Array<{ slug: string; title: string }>).find(
      (item) => item.title === 'चाँद की गली',
    );
    expect(target).toBeTruthy();

    const response = await app.inject({
      method: 'GET',
      url: `/stories/${encodeURIComponent(target!.slug)}/similar`,
    });
    expect(response.statusCode).toBe(200);
    const items = response.json() as Array<{ slug: string }>;
    expect(items.length).toBeGreaterThan(0);
    expect(items.map((item) => item.slug)).not.toContain(target!.slug);
  });

  it('404s suggestions for an unknown slug', async () => {
    const response = await app.inject({ method: 'GET', url: '/stories/na-hai/similar' });
    expect(response.statusCode).toBe(404);
  });

  it('rejects an invalid cursor', async () => {
    const response = await app.inject({ method: 'GET', url: '/stories?cursor=!!!' });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('invalid_cursor');
  });
});

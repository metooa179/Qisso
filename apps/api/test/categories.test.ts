import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { CATEGORIES, CATEGORY_GROUPS, MAX_CATEGORIES_PER_STORY } from '@qisso/shared';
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

async function staff(role: 'ADMIN' | 'MODERATOR' = 'ADMIN'): Promise<TestUser> {
  const user = await registerUser(app);
  await prisma.user.update({ where: { id: user.id }, data: { role } });
  return user;
}

async function catalogue(user?: TestUser, all = false) {
  const response = await app.inject({
    method: 'GET',
    url: all ? '/categories?all=1' : '/categories',
    headers: user?.auth ?? {},
  });
  expect(response.statusCode).toBe(200);
  return response.json() as {
    groups: Array<{
      slug: string;
      label: string;
      categories: Array<{ slug: string; label: string; active: boolean; storyCount: number }>;
    }>;
    all: Array<{ slug: string; label: string; english: string; group: string; active: boolean }>;
  };
}

async function addCategory(user: TestUser, payload: Record<string, unknown>) {
  const response = await app.inject({
    method: 'POST',
    url: '/admin/categories',
    headers: user.auth,
    payload,
  });
  return { status: response.statusCode, body: response.json() as Record<string, unknown> };
}

async function patchCategory(user: TestUser, slug: string, payload: Record<string, unknown>) {
  const response = await app.inject({
    method: 'PATCH',
    url: `/admin/categories/${slug}`,
    headers: user.auth,
    payload,
  });
  return { status: response.statusCode, body: response.json() as Record<string, unknown> };
}

describe('shelf catalogue', () => {
  it('ships the PRD taxonomy in five groups', async () => {
    const body = await catalogue();
    expect(body.groups.map((group) => group.slug)).toEqual(CATEGORY_GROUPS.map((g) => g.slug));

    const shelves = body.all.map((row) => row.slug);
    expect(shelves).toHaveLength(CATEGORIES.length);
    for (const slug of ['mafia-romance', 'emotional', 'young-adult', 'historical', 'poetry', 'events']) {
      expect(shelves).toContain(slug);
    }
    // Every shelf is filed under a group the client knows how to draw.
    for (const row of body.all) {
      expect(CATEGORY_GROUPS.map((g) => g.slug)).toContain(row.group);
    }
  });

  it('counts published stories per shelf', async () => {
    const writer = await registerUser(app);
    const story = await createStory(app, writer, { categories: ['mafia-romance', 'romance'] });
    await addChapter(app, writer, story.id, { publish: true });
    await publishStory(app, writer, story.id);

    const body = await catalogue();
    const romance = body.groups
      .flatMap((group) => group.categories)
      .find((row) => row.slug === 'mafia-romance');
    expect(romance?.storyCount).toBe(1);
  });

  it('hides a switched-off shelf from readers but keeps it for the panel', async () => {
    const admin = await staff();
    const off = await patchCategory(admin, 'poetry', { active: false });
    expect(off.status).toBe(200);
    expect(off.body.active).toBe(false);

    const reader = await catalogue();
    expect(reader.all.map((row) => row.slug)).not.toContain('poetry');

    const panel = await catalogue(admin, true);
    expect(panel.all.map((row) => row.slug)).toContain('poetry');
  });

  it('refuses to hide the panel view from a reader', async () => {
    const admin = await staff();
    await patchCategory(admin, 'events', { active: false });
    const reader = await registerUser(app);
    const body = await catalogue(reader, true);
    expect(body.all.map((row) => row.slug)).not.toContain('events');
  });
});

describe('admin shelf management', () => {
  it('adds a shelf and serves it without a release', async () => {
    const admin = await staff();
    const created = await addCategory(admin, {
      slug: 'campus-romance',
      label: 'कैंपस रोमांस',
      english: 'Campus Romance',
      group: 'romance-relationships',
    });
    expect(created.status).toBe(200);
    expect(created.body).toMatchObject({ slug: 'campus-romance', active: true, storyCount: 0 });

    const body = await catalogue();
    const group = body.groups.find((row) => row.slug === 'romance-relationships');
    expect(group?.categories.map((row) => row.slug)).toContain('campus-romance');
  });

  it('renames a shelf without moving the stories filed under it', async () => {
    const admin = await staff();
    const writer = await registerUser(app);
    const story = await createStory(app, writer, { categories: ['thriller'] });

    const renamed = await patchCategory(admin, 'thriller', {
      label: 'रोमांचक थ्रिलर',
      english: 'Edge-of-seat Thriller',
    });
    expect(renamed.status).toBe(200);
    expect(renamed.body).toMatchObject({ slug: 'thriller', english: 'Edge-of-seat Thriller' });

    const filed = await prisma.storyCategory.findMany({ where: { storyId: story.id } });
    expect(filed.map((row) => row.slug)).toContain('thriller');
  });

  it('rejects a duplicate slug and an empty edit', async () => {
    const admin = await staff();
    const duplicate = await addCategory(admin, {
      slug: 'romance',
      label: 'रोमांस',
      english: 'Romance',
      group: 'romance-relationships',
    });
    expect(duplicate.status).toBe(409);

    const empty = await patchCategory(admin, 'romance', {});
    expect(empty.status).toBe(400);
  });

  it('keeps shelf management behind the CONTENT capability', async () => {
    const reader = await registerUser(app);
    const attempt = await addCategory(reader, {
      slug: 'reader-shelf',
      label: 'पाठक शेल्फ',
      english: 'Reader Shelf',
      group: 'formats',
    });
    expect(attempt.status).toBe(403);
  });

  it('files a story under a shelf the admin just added', async () => {
    const admin = await staff();
    await addCategory(admin, {
      slug: 'campus-romance',
      label: 'कैंपस रोमांस',
      english: 'Campus Romance',
      group: 'romance-relationships',
    });

    const writer = await registerUser(app);
    const story = await createStory(app, writer, { categories: ['campus-romance'] });
    const filed = await prisma.storyCategory.findMany({ where: { storyId: story.id } });
    expect(filed.map((row) => row.slug)).toEqual(['campus-romance']);
  });

  it('rejects a shelf that is switched off or does not exist', async () => {
    const admin = await staff();
    await patchCategory(admin, 'horror', { active: false });
    const writer = await registerUser(app);

    const disabled = await app.inject({
      method: 'POST',
      url: '/stories',
      headers: writer.auth,
      payload: {
        title: 'बंद शेल्फ की कहानी',
        description: 'यह कहानी एक बंद शेल्फ पर लिखी जा रही है।',
        language: 'hi',
        categories: ['horror'],
      },
    });
    expect(disabled.statusCode).toBe(400);
    expect((disabled.json() as { error: { code: string } }).error.code).toBe('category_disabled');

    const unknown = await app.inject({
      method: 'POST',
      url: '/stories',
      headers: writer.auth,
      payload: {
        title: 'अनजान शेल्फ की कहानी',
        description: 'यह कहानी एक ऐसी शेल्फ पर लिखी जा रही है जो मौजूद नहीं है।',
        language: 'hi',
        categories: ['no-such-shelf'],
      },
    });
    expect(unknown.statusCode).toBe(400);
    expect((unknown.json() as { error: { code: string } }).error.code).toBe('unknown_category');
  });

  it('lets a writer edit a story that sits on a shelf since switched off', async () => {
    const admin = await staff();
    const writer = await registerUser(app);
    const story = await createStory(app, writer, { categories: ['fantasy'] });
    await patchCategory(admin, 'fantasy', { active: false });

    const response = await app.inject({
      method: 'PATCH',
      url: `/stories/${story.id}`,
      headers: writer.auth,
      payload: { title: 'नया शीर्षक' },
    });
    expect(response.statusCode).toBe(200);

    const stillFiled = await prisma.storyCategory.findMany({ where: { storyId: story.id } });
    expect(stillFiled.map((row) => row.slug)).toEqual(['fantasy']);
  });
});

describe('multiple tags per story', () => {
  it('accepts up to the cap and returns every tag', async () => {
    const writer = await registerUser(app);
    const tags = ['romance', 'mafia-romance', 'thriller', 'emotional', 'young-adult'];
    expect(tags).toHaveLength(MAX_CATEGORIES_PER_STORY);

    const response = await app.inject({
      method: 'POST',
      url: '/stories',
      headers: writer.auth,
      payload: {
        title: 'पाँच टैग वाली कहानी',
        description: 'एक कहानी जिस पर पाँच टैग लगे हैं, ताकि हर पाठक उसे ढूँढ सके।',
        language: 'hi',
        categories: tags,
      },
    });
    expect(response.statusCode).toBe(201);
    const story = response.json() as { id: string; categories: string[]; category: string };
    expect(story.categories).toEqual(tags);
    // The first tag stays the shelf every filter reads.
    expect(story.category).toBe('romance');
  });

  it('rejects more tags than the cap and duplicate tags', async () => {
    const writer = await registerUser(app);
    const tooMany = await app.inject({
      method: 'POST',
      url: '/stories',
      headers: writer.auth,
      payload: {
        title: 'ज़्यादा टैग वाली कहानी',
        description: 'एक कहानी जिस पर क्षमता से अधिक टैग लगाने की कोशिश की गई।',
        language: 'hi',
        categories: ['romance', 'thriller', 'fantasy', 'drama', 'poetry', 'events'],
      },
    });
    expect(tooMany.statusCode).toBe(400);

    const duplicate = await app.inject({
      method: 'POST',
      url: '/stories',
      headers: writer.auth,
      payload: {
        title: 'दोहराए टैग वाली कहानी',
        description: 'एक कहानी जिस पर एक ही टैग दो बार लगाया गया।',
        language: 'hi',
        categories: ['romance', 'romance'],
      },
    });
    expect(duplicate.statusCode).toBe(400);
  });

  it('replaces the tag list when a writer edits it', async () => {
    const writer = await registerUser(app);
    const story = await createStory(app, writer, { categories: ['romance', 'thriller'] });

    const response = await app.inject({
      method: 'PATCH',
      url: `/stories/${story.id}`,
      headers: writer.auth,
      payload: { categories: ['poetry', 'emotional', 'life'] },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { categories: string[]; category: string };
    expect(body.categories).toEqual(['poetry', 'emotional', 'life']);
    expect(body.category).toBe('poetry');
  });
});

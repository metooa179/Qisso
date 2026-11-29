import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { prisma } from '../src/lib/db.js';
import { addChapter, createStory, makeApp, publishStory, registerUser, resetDb } from './helpers.js';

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

async function liveStory() {
  const writer = await registerUser(app, { role: 'WRITER' });
  const story = await createStory(app, writer, {
    title: 'चाँद की गली',
    description: 'पुरानी दिल्ली की एक गली में रहने वाली मीरा की कहानी।',
  });
  await addChapter(app, writer, story.id, { publish: true });
  await publishStory(app, writer, story.id);
  return { writer, story };
}

describe('story details page (PRD §11)', () => {
  it('serves every field the page renders', async () => {
    const { story } = await liveStory();
    const reader = await registerUser(app);

    const response = await app.inject({
      method: 'GET',
      url: `/stories/${story.slug}`,
      headers: reader.auth,
    });
    expect(response.statusCode).toBe(200);
    const detail = response.json() as Record<string, unknown>;

    expect(detail.title).toBe('चाँद की गली');
    expect(detail.description).toContain('मीरा');
    expect(detail.language).toBe('hi');
    expect(detail.category).toBe('drama');
    // PRD §11 shows tags: one to five shelves, the primary one always included.
    expect(detail.categories).toContain('drama');
    expect((detail.categories as string[]).length).toBeGreaterThanOrEqual(1);
    expect((detail.categories as string[]).length).toBeLessThanOrEqual(5);
    expect(detail.status).toBe('ONGOING');
    expect(detail.chapterCount).toBe(1);
    expect(detail.readCount).toBe(0);
    expect(detail.likeCount).toBe(0);
    // No ratings yet, so the page shows a dash rather than a fake zero.
    expect(detail.ratingAverage).toBeNull();
    expect(detail.updatedAt).toEqual(expect.any(String));
    expect(detail.author).toMatchObject({ id: expect.any(String), displayName: expect.any(String) });
    expect(detail.isSaved).toBe(false);
  });

  it('toggles a story on the reader shelf and reports the state back', async () => {
    const { story } = await liveStory();
    const reader = await registerUser(app);

    const add = await app.inject({
      method: 'POST',
      url: `/stories/${story.slug}/save`,
      headers: reader.auth,
    });
    expect(add.statusCode).toBe(200);
    expect(add.json()).toEqual({ saved: true });

    const afterAdd = await app.inject({ method: 'GET', url: `/stories/${story.slug}`, headers: reader.auth });
    expect((afterAdd.json() as { isSaved: boolean }).isSaved).toBe(true);

    const remove = await app.inject({
      method: 'POST',
      url: `/stories/${story.slug}/save`,
      headers: reader.auth,
    });
    expect(remove.json()).toEqual({ saved: false });
    expect(await prisma.savedStory.count()).toBe(0);
  });

  it('keeps each reader shelf private', async () => {
    const { story } = await liveStory();
    const reader = await registerUser(app);
    const other = await registerUser(app);

    await app.inject({ method: 'POST', url: `/stories/${story.slug}/save`, headers: reader.auth });

    const mine = await app.inject({ method: 'GET', url: '/me/saved', headers: reader.auth });
    expect((mine.json() as Array<{ slug: string }>).map((row) => row.slug)).toEqual([story.slug]);

    const theirs = await app.inject({ method: 'GET', url: '/me/saved', headers: other.auth });
    expect(theirs.json()).toEqual([]);

    const anonymous = await app.inject({ method: 'POST', url: `/stories/${story.slug}/save` });
    expect(anonymous.statusCode).toBe(401);
  });

  it('lets the writer move the story between readable statuses', async () => {
    const { writer, story } = await liveStory();
    const releasedAt = (await prisma.story.findUniqueOrThrow({ where: { id: story.id } })).publishedAt;

    for (const status of ['COMPLETED', 'ON_HOLD', 'DISCONTINUED', 'ONGOING'] as const) {
      const patch = await app.inject({
        method: 'PATCH',
        url: `/stories/${story.id}`,
        headers: writer.auth,
        payload: { status },
      });
      expect(patch.statusCode).toBe(200);
      expect((patch.json() as { status: string }).status).toBe(status);
    }

    const row = await prisma.story.findUniqueOrThrow({ where: { id: story.id } });
    expect(row.publishedAt).toEqual(releasedAt);

    const discover = await app.inject({ method: 'GET', url: '/stories?limit=10' });
    expect((discover.json() as { items: Array<{ id: string }> }).items.map((item) => item.id)).toContain(story.id);
  });

  it('reserves review and removal for staff', async () => {
    const { writer, story } = await liveStory();

    for (const status of ['UNDER_REVIEW', 'REMOVED', 'DRAFT'] as const) {
      const patch = await app.inject({
        method: 'PATCH',
        url: `/stories/${story.id}`,
        headers: writer.auth,
        payload: { status },
      });
      expect(patch.statusCode).toBe(400);
    }
  });

  it('hides a removed story from readers but keeps it for the author', async () => {
    const { writer, story } = await liveStory();
    await prisma.story.update({ where: { id: story.id }, data: { status: 'REMOVED' } });

    const anonymous = await app.inject({ method: 'GET', url: `/stories/${story.slug}` });
    expect(anonymous.statusCode).toBe(404);

    const authorView = await app.inject({ method: 'GET', url: `/stories/${story.slug}`, headers: writer.auth });
    expect(authorView.statusCode).toBe(200);

    const listing = await app.inject({ method: 'GET', url: '/stories?limit=10' });
    expect((listing.json() as { items: unknown[] }).items).toHaveLength(0);
  });

  it('keeps the original release date when the writer only changes the status', async () => {
    const { writer, story } = await liveStory();
    const releasedAt = (await prisma.story.findUniqueOrThrow({ where: { id: story.id } })).publishedAt;
    expect(releasedAt).not.toBeNull();

    await app.inject({
      method: 'PATCH',
      url: `/stories/${story.id}`,
      headers: writer.auth,
      payload: { status: 'COMPLETED' },
    });

    const row = await prisma.story.findUniqueOrThrow({ where: { id: story.id } });
    expect(row.publishedAt).toEqual(releasedAt);
  });

  it('refuses to take a story live without a published chapter', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    const story = await createStory(app, writer, { title: 'अभी अधूरी कहानी' });

    const patch = await app.inject({
      method: 'PATCH',
      url: `/stories/${story.id}`,
      headers: writer.auth,
      payload: { status: 'ONGOING' },
    });
    expect(patch.statusCode).toBe(409);
    expect((await prisma.story.findUniqueOrThrow({ where: { id: story.id } })).status).toBe('DRAFT');
  });
});

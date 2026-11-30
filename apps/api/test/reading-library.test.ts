import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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

async function writerWithStory(chapters = 1) {
  const writer = await registerUser(app, { role: 'WRITER' });
  const story = await createStory(app, writer, { title: 'दीये की रात' });
  const ids: string[] = [];
  for (let index = 0; index < chapters; index += 1) {
    const chapter = await addChapter(app, writer, story.id, {
      title: `भाग ${index + 1}`,
      publish: true,
    });
    ids.push(chapter.id);
  }
  await publishStory(app, writer, story.id);
  return { writer, story, chapterIds: ids };
}

async function read(
  reader: TestUser,
  storyId: string,
  chapterId: string,
  percent = 40,
): Promise<void> {
  const response = await app.inject({
    method: 'POST',
    url: `/stories/${storyId}/progress`,
    headers: reader.auth,
    payload: { chapterId, percent },
  });
  expect(response.statusCode).toBe(200);
}

describe('library shelf (PRD §27)', () => {
  it('reports the resume point, the progress and the story status', async () => {
    const { writer, story, chapterIds } = await writerWithStory(1);
    const reader = await registerUser(app);
    await read(reader, story.id, chapterIds[0]!, 65);

    const first = await app.inject({ method: 'GET', url: '/me/library', headers: reader.auth });
    expect(first.statusCode).toBe(200);
    const item = (first.json() as Array<Record<string, unknown>>)[0]!;
    expect(item).toMatchObject({
      id: story.id,
      status: 'ONGOING',
      chapterCount: 1,
      percent: 65,
      lastChapter: { index: 1, title: 'भाग 1' },
      latestChapter: { index: 1, title: 'भाग 1' },
      newChapters: 0,
    });

    await addChapter(app, writer, story.id, { title: 'भाग 2', publish: true });
    const updated = await app.inject({
      method: 'GET',
      url: '/me/library',
      headers: reader.auth,
    });
    const after = (updated.json() as Array<Record<string, unknown>>)[0]!;
    expect(after.newChapters).toBe(1);
    expect(after.latestChapter).toMatchObject({ index: 2, title: 'भाग 2' });
    // The resume point does not move just because the writer published.
    expect(after.lastChapter).toMatchObject({ index: 1 });
  });

  it('counts the chapters published after the reader stopped', async () => {
    const { writer, story, chapterIds } = await writerWithStory(2);
    const reader = await registerUser(app);
    await read(reader, story.id, chapterIds[0]!, 30);

    await addChapter(app, writer, story.id, { title: 'भाग 3', publish: true });
    await addChapter(app, writer, story.id, { title: 'भाग 4', publish: true });

    const response = await app.inject({
      method: 'GET',
      url: '/me/library',
      headers: reader.auth,
    });
    const item = (response.json() as Array<Record<string, unknown>>)[0]!;
    expect(item.newChapters).toBe(3);
    expect(item.latestChapter).toMatchObject({ index: 4, title: 'भाग 4' });
  });

  it('drops one story from the shelf without touching the history', async () => {
    const { story, chapterIds } = await writerWithStory(1);
    const reader = await registerUser(app);
    await read(reader, story.id, chapterIds[0]!);

    const removed = await app.inject({
      method: 'DELETE',
      url: `/me/library/${story.id}`,
      headers: reader.auth,
    });
    expect(removed.statusCode).toBe(200);
    expect(removed.json()).toEqual({ removed: true });

    const shelf = await app.inject({ method: 'GET', url: '/me/library', headers: reader.auth });
    expect(shelf.json()).toEqual([]);

    const history = await app.inject({ method: 'GET', url: '/me/history', headers: reader.auth });
    expect((history.json() as unknown[]).length).toBe(1);

    const again = await app.inject({
      method: 'DELETE',
      url: `/me/library/${story.id}`,
      headers: reader.auth,
    });
    expect(again.json()).toEqual({ removed: false });
  });
});

describe('reading history (PRD §27)', () => {
  it('removes one chapter, then clears the rest', async () => {
    const { story, chapterIds } = await writerWithStory(2);
    const reader = await registerUser(app);
    await read(reader, story.id, chapterIds[0]!);
    await read(reader, story.id, chapterIds[1]!);

    const one = await app.inject({
      method: 'DELETE',
      url: `/me/history/${chapterIds[0]}`,
      headers: reader.auth,
    });
    expect(one.json()).toEqual({ removed: 1 });

    const left = await app.inject({ method: 'GET', url: '/me/history', headers: reader.auth });
    expect((left.json() as unknown[]).length).toBe(1);

    const all = await app.inject({ method: 'DELETE', url: '/me/history', headers: reader.auth });
    expect(all.json()).toEqual({ removed: 1 });

    const empty = await app.inject({ method: 'GET', url: '/me/history', headers: reader.auth });
    expect(empty.json()).toEqual([]);
  });

  it('cannot delete another reader’s history', async () => {
    const { story, chapterIds } = await writerWithStory(1);
    const reader = await registerUser(app);
    const stranger = await registerUser(app);
    await read(reader, story.id, chapterIds[0]!);

    const response = await app.inject({
      method: 'DELETE',
      url: `/me/history/${chapterIds[0]}`,
      headers: stranger.auth,
    });
    expect(response.json()).toEqual({ removed: 0 });

    const mine = await app.inject({ method: 'GET', url: '/me/history', headers: reader.auth });
    expect((mine.json() as unknown[]).length).toBe(1);
  });
});

describe('reading lists (PRD §27)', () => {
  it('creates, renames and deletes a list', async () => {
    const reader = await registerUser(app);

    const created = await app.inject({
      method: 'POST',
      url: '/me/lists',
      headers: reader.auth,
      payload: { name: 'रात की कहानियाँ' },
    });
    expect(created.statusCode).toBe(201);
    const list = created.json() as { id: string; name: string; itemCount: number };
    expect(list).toMatchObject({ name: 'रात की कहानियाँ', itemCount: 0 });

    const renamed = await app.inject({
      method: 'PATCH',
      url: `/me/lists/${list.id}`,
      headers: reader.auth,
      payload: { name: 'देर रात', description: 'सोने से पहले' },
    });
    expect(renamed.statusCode).toBe(200);
    expect(renamed.json()).toMatchObject({ name: 'देर रात', description: 'सोने से पहले' });

    const deleted = await app.inject({
      method: 'DELETE',
      url: `/me/lists/${list.id}`,
      headers: reader.auth,
    });
    expect(deleted.json()).toEqual({ deleted: true });

    const lists = await app.inject({ method: 'GET', url: '/me/lists', headers: reader.auth });
    expect(lists.json()).toEqual([]);
  });

  it('keeps one copy when the same story is added twice', async () => {
    const { story } = await writerWithStory(1);
    const reader = await registerUser(app);
    const created = await app.inject({
      method: 'POST',
      url: '/me/lists',
      headers: reader.auth,
      payload: { name: 'पढ़ना है' },
    });
    const list = created.json() as { id: string };

    const first = await app.inject({
      method: 'POST',
      url: `/me/lists/${list.id}/items`,
      headers: reader.auth,
      payload: { storyId: story.id },
    });
    expect(first.json()).toEqual({ added: true, itemCount: 1 });

    const second = await app.inject({
      method: 'POST',
      url: `/me/lists/${list.id}/items`,
      headers: reader.auth,
      payload: { storyId: story.id },
    });
    expect(second.json()).toEqual({ added: false, itemCount: 1 });

    const removed = await app.inject({
      method: 'DELETE',
      url: `/me/lists/${list.id}/items/${story.id}`,
      headers: reader.auth,
    });
    expect(removed.json()).toEqual({ removed: true, itemCount: 0 });
  });

  it('shows the resume point inside a list and carries the story summary', async () => {
    const { story, chapterIds } = await writerWithStory(2);
    const reader = await registerUser(app);
    await read(reader, story.id, chapterIds[0]!, 80);

    const created = await app.inject({
      method: 'POST',
      url: '/me/lists',
      headers: reader.auth,
      payload: { name: 'अधूरी कहानियाँ' },
    });
    const list = created.json() as { id: string };
    await app.inject({
      method: 'POST',
      url: `/me/lists/${list.id}/items`,
      headers: reader.auth,
      payload: { storyId: story.id },
    });

    const view = await app.inject({
      method: 'GET',
      url: `/me/lists/${list.id}`,
      headers: reader.auth,
    });
    expect(view.statusCode).toBe(200);
    const body = view.json() as {
      list: { itemCount: number };
      items: Array<Record<string, unknown>>;
    };
    expect(body.list.itemCount).toBe(1);
    expect(body.items[0]).toMatchObject({
      addedAt: expect.any(String),
      percent: 80,
      lastChapter: { index: 1 },
      newChapters: 1,
    });
    expect((body.items[0]!.story as { title: string }).title).toBe('दीये की रात');
  });

  it('answers 404 for another reader’s list', async () => {
    const reader = await registerUser(app);
    const stranger = await registerUser(app);
    const created = await app.inject({
      method: 'POST',
      url: '/me/lists',
      headers: reader.auth,
      payload: { name: 'निजी' },
    });
    const list = created.json() as { id: string };

    const view = await app.inject({
      method: 'GET',
      url: `/me/lists/${list.id}`,
      headers: stranger.auth,
    });
    expect(view.statusCode).toBe(404);

    const rename = await app.inject({
      method: 'PATCH',
      url: `/me/lists/${list.id}`,
      headers: stranger.auth,
      payload: { name: 'चुराया' },
    });
    expect(rename.statusCode).toBe(404);
  });

  it('refuses an empty name and a draft story', async () => {
    const reader = await registerUser(app);
    const empty = await app.inject({
      method: 'POST',
      url: '/me/lists',
      headers: reader.auth,
      payload: { name: '   ' },
    });
    expect(empty.statusCode).toBe(400);

    const writer = await registerUser(app, { role: 'WRITER' });
    const draft = await createStory(app, writer);
    const created = await app.inject({
      method: 'POST',
      url: '/me/lists',
      headers: reader.auth,
      payload: { name: 'ड्राफ़्ट' },
    });
    const list = created.json() as { id: string };
    const added = await app.inject({
      method: 'POST',
      url: `/me/lists/${list.id}/items`,
      headers: reader.auth,
      payload: { storyId: draft.id },
    });
    expect(added.statusCode).toBe(404);
  });
});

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

/** A live story with three chapters, all readable by anyone. */
async function readableStory() {
  const writer = await registerUser(app, { role: 'WRITER' });
  const story = await createStory(app, writer, { title: 'किताबों की गली' });
  const first = await addChapter(app, writer, story.id, { title: 'पहला भाग' });
  const second = await addChapter(app, writer, story.id, { title: 'दूसरा भाग' });
  const third = await addChapter(app, writer, story.id, { title: 'तीसरा भाग' });
  await publishStory(app, writer, story.id);
  return { writer, story, chapters: [first, second, third] };
}

describe('story reading system (PRD §12)', () => {
  it('serves the reader policy clients must obey', async () => {
    const response = await app.inject({ method: 'GET', url: '/reader/policy' });
    expect(response.statusCode).toBe(200);
    const policy = response.json() as {
      offline: { enabled: boolean; maxChapters: number };
      copy: { freeChapters: boolean; premiumChapters: boolean; maxChars: number };
    };
    expect(policy.offline.enabled).toBe(true);
    expect(policy.offline.maxChapters).toBeGreaterThan(0);
    // Free text may be copied; a premium chapter may not.
    expect(policy.copy.freeChapters).toBe(true);
    expect(policy.copy.premiumChapters).toBe(false);
    expect(policy.copy.maxChars).toBeGreaterThan(0);
  });

  it('returns every reading field on a chapter, and records history', async () => {
    const { story, chapters } = await readableStory();
    const reader = await registerUser(app);

    const response = await app.inject({
      method: 'GET',
      url: `/stories/${story.id}/chapters/${chapters[0]!.index}`,
      headers: reader.auth,
    });
    expect(response.statusCode).toBe(200);
    const chapter = response.json() as Record<string, unknown>;

    expect(chapter.isBookmarked).toBe(false);
    expect(chapter.progressPercent).toBe(0);
    expect(chapter.myFeedback).toBeNull();
    expect(chapter.feedbackCounts).toEqual({ LOVED: 0, CONFUSED: 0, TYPO: 0 });
    expect(chapter.copyAllowed).toBe(true);
    expect(chapter.offlineAllowed).toBe(true);

    const history = await prisma.readingHistory.findMany({ where: { userId: reader.id } });
    expect(history).toHaveLength(1);
    expect(history[0]!.chapterId).toBe(chapters[0]!.id);
  });

  it('toggles a bookmark and lists it on the shelf', async () => {
    const { story, chapters } = await readableStory();
    const reader = await registerUser(app);

    const on = await app.inject({
      method: 'POST',
      url: `/chapters/${chapters[1]!.id}/bookmark`,
      headers: reader.auth,
    });
    expect(on.statusCode).toBe(200);
    expect(on.json()).toEqual({ bookmarked: true });

    const shelf = await app.inject({ method: 'GET', url: '/me/bookmarks', headers: reader.auth });
    expect(shelf.statusCode).toBe(200);
    const rows = shelf.json() as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      chapterId: chapters[1]!.id,
      storyId: story.id,
      storySlug: story.slug,
      chapterIndex: 2,
      chapterTitle: 'दूसरा भाग',
    });

    // The chapter payload now reports the bookmark, so the reader button is right.
    const chapter = await app.inject({
      method: 'GET',
      url: `/stories/${story.id}/chapters/2`,
      headers: reader.auth,
    });
    expect((chapter.json() as { isBookmarked: boolean }).isBookmarked).toBe(true);

    const off = await app.inject({
      method: 'POST',
      url: `/chapters/${chapters[1]!.id}/bookmark`,
      headers: reader.auth,
    });
    expect(off.json()).toEqual({ bookmarked: false });
    const empty = await app.inject({ method: 'GET', url: '/me/bookmarks', headers: reader.auth });
    expect(empty.json()).toEqual([]);
  });

  it('keeps one bookmark per chapter, however often it is tapped', async () => {
    const { chapters } = await readableStory();
    const reader = await registerUser(app);

    for (let tap = 0; tap < 5; tap += 1) {
      await app.inject({
        method: 'POST',
        url: `/chapters/${chapters[0]!.id}/bookmark`,
        headers: reader.auth,
      });
    }
    const rows = await prisma.chapterBookmark.findMany({ where: { userId: reader.id } });
    expect(rows).toHaveLength(1);
  });

  it('saves chapter feedback once and lets the reader change it', async () => {
    const { chapters } = await readableStory();
    const reader = await registerUser(app);

    const first = await app.inject({
      method: 'POST',
      url: `/chapters/${chapters[0]!.id}/feedback`,
      headers: reader.auth,
      payload: { kind: 'LOVED' },
    });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({
      mine: { kind: 'LOVED', body: null },
      counts: { LOVED: 1, CONFUSED: 0, TYPO: 0 },
    });

    const changed = await app.inject({
      method: 'POST',
      url: `/chapters/${chapters[0]!.id}/feedback`,
      headers: reader.auth,
      payload: { kind: 'TYPO', body: 'तीसरी पंक्ति में नाम गलत है।' },
    });
    expect(changed.json()).toMatchObject({
      mine: { kind: 'TYPO', body: 'तीसरी पंक्ति में नाम गलत है।' },
      counts: { LOVED: 0, CONFUSED: 0, TYPO: 1 },
    });

    const read = await app.inject({
      method: 'GET',
      url: `/chapters/${chapters[0]!.id}/feedback`,
      headers: reader.auth,
    });
    expect(read.json()).toMatchObject({ mine: { kind: 'TYPO' }, counts: { TYPO: 1 } });

    // A second reader adds to the count without overwriting the first opinion.
    const other = await registerUser(app);
    await app.inject({
      method: 'POST',
      url: `/chapters/${chapters[0]!.id}/feedback`,
      headers: other.auth,
      payload: { kind: 'LOVED' },
    });
    const shared = await app.inject({ method: 'GET', url: `/chapters/${chapters[0]!.id}/feedback` });
    expect((shared.json() as { counts: Record<string, number> }).counts).toMatchObject({
      LOVED: 1,
      TYPO: 1,
    });
  });

  it('refuses feedback and bookmarks on a locked premium chapter', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    const story = await createStory(app, writer, { title: 'बंद कमरा' });
    // The first ten chapters are free whatever the price, so a locked one is 11th.
    for (let index = 1; index <= 10; index += 1) {
      await addChapter(app, writer, story.id, { title: `भाग ${index}` });
    }
    const locked = await addChapter(app, writer, story.id, {
      title: 'ग्यारहवाँ भाग',
      coinPrice: 50,
    });
    await publishStory(app, writer, story.id);
    const reader = await registerUser(app);

    const bookmark = await app.inject({
      method: 'POST',
      url: `/chapters/${locked.id}/bookmark`,
      headers: reader.auth,
    });
    expect(bookmark.statusCode).toBe(403);

    const feedback = await app.inject({
      method: 'POST',
      url: `/chapters/${locked.id}/feedback`,
      headers: reader.auth,
      payload: { kind: 'LOVED' },
    });
    expect(feedback.statusCode).toBe(403);

    const chapter = await app.inject({
      method: 'GET',
      url: `/stories/${story.id}/chapters/${locked.index}`,
      headers: reader.auth,
    });
    const body = chapter.json() as { copyAllowed: boolean; offlineAllowed: boolean };
    expect(body.copyAllowed).toBe(false);
    expect(body.offlineAllowed).toBe(false);
  });

  it('lists reading history newest first with story and chapter names', async () => {
    const { story, chapters } = await readableStory();
    const reader = await registerUser(app);

    for (const chapter of [chapters[0]!, chapters[1]!]) {
      await app.inject({
        method: 'GET',
        url: `/stories/${story.id}/chapters/${chapter.index}`,
        headers: reader.auth,
      });
    }

    const history = await app.inject({ method: 'GET', url: '/me/history', headers: reader.auth });
    expect(history.statusCode).toBe(200);
    const rows = history.json() as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      storyId: story.id,
      storyTitle: 'किताबों की गली',
      chapterTitle: 'दूसरा भाग',
    });
    expect(rows[0]!.readAt).toEqual(expect.any(String));

    // History is private to the reader.
    const anon = await app.inject({ method: 'GET', url: '/me/history' });
    expect(anon.statusCode).toBe(401);
  });

  it('tells the details page where the reader stopped', async () => {
    const { story, chapters } = await readableStory();
    const reader = await registerUser(app);

    await app.inject({
      method: 'POST',
      url: `/stories/${story.id}/progress`,
      headers: reader.auth,
      payload: { chapterId: chapters[1]!.id, percent: 42 },
    });

    const detail = await app.inject({
      method: 'GET',
      url: `/stories/${story.slug}`,
      headers: reader.auth,
    });
    expect((detail.json() as { progress: unknown }).progress).toMatchObject({
      chapterId: chapters[1]!.id,
      chapterIndex: 2,
      chapterTitle: 'दूसरा भाग',
      percent: 42,
    });

    // The reader who never opened the story gets no resume row.
    const other = await registerUser(app);
    const fresh = await app.inject({
      method: 'GET',
      url: `/stories/${story.slug}`,
      headers: other.auth,
    });
    expect((fresh.json() as { progress: unknown }).progress).toBeNull();
  });

  it('reports the saved percentage back when the reader reopens a chapter', async () => {
    const { story, chapters } = await readableStory();
    const reader = await registerUser(app);

    await app.inject({
      method: 'POST',
      url: `/stories/${story.id}/progress`,
      headers: reader.auth,
      payload: { chapterId: chapters[2]!.id, percent: 65 },
    });

    const reopened = await app.inject({
      method: 'GET',
      url: `/stories/${story.id}/chapters/3`,
      headers: reader.auth,
    });
    expect((reopened.json() as { progressPercent: number }).progressPercent).toBe(65);
  });
});

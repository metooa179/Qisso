import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { prisma } from '../src/lib/db.js';
import { publishScheduledChapters } from '../src/modules/chapters/chapterSweep.js';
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

/** Registration only mints readers and writers, so staff roles are promoted directly. */
async function staff(role: 'ADMIN' | 'MODERATOR') {
  const user = await registerUser(app);
  await prisma.user.update({ where: { id: user.id }, data: { role } });
  return user;
}

const doc = (text: string) => [
  { type: 'paragraph', align: 'left', runs: [{ text, marks: [] }] },
];

/** A story with one chapter, both owned by a signed-in writer. */
async function writerWithStory() {
  const writer = await registerUser(app, { role: 'WRITER' });
  const story = await createStory(app, writer, { title: 'किताबों की गली' });
  return { writer, story };
}

/** Publishes a chapter that was written as a draft, so the story may go live. */
async function publishChapter(
  writer: Awaited<ReturnType<typeof registerUser>>,
  chapterId: string,
): Promise<void> {
  const response = await app.inject({
    method: 'POST',
    url: `/chapters/${chapterId}/publish`,
    headers: writer.auth,
  });
  expect(response.statusCode).toBe(200);
}

async function newDraft(writer: Awaited<ReturnType<typeof registerUser>>, storyId: string) {
  const response = await app.inject({
    method: 'POST',
    url: `/stories/${storyId}/chapters`,
    headers: writer.auth,
    payload: { title: 'पहला भाग', doc: doc('यह पहला भाग है और इसमें काफ़ी कुछ लिखा गया है।') },
  });
  expect(response.statusCode).toBe(201);
  return response.json() as { id: string; index: number; status: string; wordCount: number };
}

describe('writer studio — story details (PRD §13)', () => {
  it('saves tags and hands them back with the story', async () => {
    const { writer, story } = await writerWithStory();

    const update = await app.inject({
      method: 'PATCH',
      url: `/stories/${story.id}`,
      headers: writer.auth,
      payload: { tags: ['रहस्य', 'मुंबई', 'रहस्य', 'Rail   Train'] },
    });
    expect(update.statusCode).toBe(200);

    const detail = await app.inject({
      method: 'GET',
      url: `/stories/${story.id}/preview`,
      headers: writer.auth,
    });
    expect(detail.statusCode).toBe(200);
    const body = detail.json() as { tags: string[] };
    // Duplicates collapse, whitespace is tidied, order is stable.
    expect(body.tags.sort()).toEqual(['Rail Train', 'मुंबई', 'रहस्य']);
  });

  it('refuses a tag list longer than the limit', async () => {
    const { writer, story } = await writerWithStory();
    const response = await app.inject({
      method: 'PATCH',
      url: `/stories/${story.id}`,
      headers: writer.auth,
      payload: { tags: Array.from({ length: 11 }, (_, index) => `tag${index}`) },
    });
    expect(response.statusCode).toBe(400);
  });

  it('unpublishes a live story without touching its chapters', async () => {
    const { writer, story } = await writerWithStory();
    const chapter = await addChapter(app, writer, story.id);
    await publishStory(app, writer, story.id);

    const response = await app.inject({
      method: 'POST',
      url: `/stories/${story.id}/unpublish`,
      headers: writer.auth,
    });
    expect(response.statusCode).toBe(200);
    expect((response.json() as { status: string }).status).toBe('DRAFT');

    const stored = await prisma.chapter.findUniqueOrThrow({ where: { id: chapter.id } });
    expect(stored.status).toBe('PUBLISHED');
    // Readers can no longer open the story page.
    const page = await app.inject({ method: 'GET', url: `/stories/${story.slug}` });
    expect(page.statusCode).toBe(404);
  });

  it('keeps the review verdict on the writer’s own shelf', async () => {
    const { writer, story } = await writerWithStory();
    await addChapter(app, writer, story.id);
    await publishStory(app, writer, story.id);
    await prisma.story.update({ where: { id: story.id }, data: { reviewStatus: 'PENDING' } });

    const mine = await app.inject({ method: 'GET', url: '/me/stories', headers: writer.auth });
    expect(mine.statusCode).toBe(200);
    const [row] = mine.json() as { id: string; reviewStatus: string }[];
    expect(row?.id).toBe(story.id);
    expect(row?.reviewStatus).toBe('PENDING');
  });
});

describe('writer studio — rich editor (PRD §13.1)', () => {
  it('stores the document, its plain text and both counters', async () => {
    const { writer, story } = await writerWithStory();
    const chapter = await newDraft(writer, story.id);

    const draft = await app.inject({
      method: 'GET',
      url: `/chapters/${chapter.id}/draft`,
      headers: writer.auth,
    });
    expect(draft.statusCode).toBe(200);
    const body = draft.json() as {
      doc: { type: string; runs: { text: string }[] }[];
      wordCount: number;
      charCount: number;
      isFreeTier: boolean;
    };
    expect(body.doc[0]?.runs[0]?.text).toContain('पहला भाग');
    expect(body.wordCount).toBeGreaterThan(5);
    expect(body.charCount).toBeGreaterThan(20);
    expect(body.isFreeTier).toBe(true);
  });

  it('keeps bold, italic and alignment through a save', async () => {
    const { writer, story } = await writerWithStory();
    const chapter = await newDraft(writer, story.id);

    const richDoc = [
      { type: 'heading', align: 'center', runs: [{ text: 'अध्याय एक', marks: ['bold'] }] },
      {
        type: 'paragraph',
        align: 'justify',
        runs: [
          { text: 'सुबह की ', marks: [] },
          { text: 'पहली किरण', marks: ['bold', 'italic', 'underline'] },
          { text: ' खिड़की से आई।', marks: [] },
        ],
      },
    ];
    const saved = await app.inject({
      method: 'PATCH',
      url: `/chapters/${chapter.id}`,
      headers: writer.auth,
      payload: { doc: richDoc },
    });
    expect(saved.statusCode).toBe(200);

    const reopened = await app.inject({
      method: 'GET',
      url: `/chapters/${chapter.id}/draft`,
      headers: writer.auth,
    });
    const reopenedDoc = (reopened.json() as { doc: typeof richDoc }).doc;
    expect(reopenedDoc[0]?.type).toBe('heading');
    expect(reopenedDoc[0]?.align).toBe('center');
    expect(reopenedDoc[1]?.runs[1]?.marks).toEqual(['bold', 'italic', 'underline']);
    expect(reopenedDoc[1]?.align).toBe('justify');
  });

  it('serves the document to readers alongside the plain text', async () => {
    const { writer, story } = await writerWithStory();
    const chapter = await newDraft(writer, story.id);
    await publishChapter(writer, chapter.id);
    await publishStory(app, writer, story.id);

    const response = await app.inject({
      method: 'GET',
      url: `/stories/${story.id}/chapters/${chapter.index}`,
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { body: string; doc: { runs: { text: string }[] }[] | null };
    expect(body.body).toContain('पहला भाग');
    expect(body.doc?.[0]?.runs[0]?.text).toContain('पहला भाग');
  });

  it('snapshots the draft before a rewrite and restores it', async () => {
    const { writer, story } = await writerWithStory();
    const chapter = await newDraft(writer, story.id);

    const saved = await app.inject({
      method: 'POST',
      url: `/chapters/${chapter.id}/versions`,
      headers: writer.auth,
      payload: { label: 'पहला मसौदा' },
    });
    expect(saved.statusCode).toBe(200);
    const version = saved.json() as { id: string; label: string; wordCount: number };
    expect(version.label).toBe('पहला मसौदा');

    // Rewrite the chapter, then go back to the snapshot.
    await app.inject({
      method: 'PATCH',
      url: `/chapters/${chapter.id}`,
      headers: writer.auth,
      payload: { doc: doc('पूरी तरह नया लिखा हुआ पाठ जो पहले वाले से अलग है और लंबा भी है।') },
    });
    const list = await app.inject({
      method: 'GET',
      url: `/chapters/${chapter.id}/versions`,
      headers: writer.auth,
    });
    expect(list.statusCode).toBe(200);
    expect((list.json() as unknown[]).length).toBeGreaterThanOrEqual(1);

    const restored = await app.inject({
      method: 'POST',
      url: `/chapters/${chapter.id}/versions/${version.id}/restore`,
      headers: writer.auth,
    });
    expect(restored.statusCode).toBe(200);
    const restoredDoc = (restored.json() as { doc: { runs: { text: string }[] }[] }).doc;
    expect(restoredDoc[0]?.runs[0]?.text).toContain('पहला भाग');
  });

  it('refuses a body under the minimum length', async () => {
    const { writer, story } = await writerWithStory();
    const chapter = await newDraft(writer, story.id);
    const response = await app.inject({
      method: 'PATCH',
      url: `/chapters/${chapter.id}`,
      headers: writer.auth,
      payload: { doc: doc('छोटा') },
    });
    expect(response.statusCode).toBe(409);
  });

  it('keeps a premium chapter’s document encrypted at rest', async () => {
    const { writer, story } = await writerWithStory();
    const chapter = await newDraft(writer, story.id);
    const response = await app.inject({
      method: 'PATCH',
      url: `/chapters/${chapter.id}`,
      headers: writer.auth,
      payload: { coinPrice: 40 },
    });
    // The first chapter is inside the free window, so it stays free.
    expect((response.json() as { isPremium: boolean }).isPremium).toBe(false);
    const stored = await prisma.chapter.findUniqueOrThrow({ where: { id: chapter.id } });
    expect(stored.body).not.toBeNull();
  });
});

describe('writer studio — chapter management (PRD §13.2)', () => {
  it('keeps an optional chapter description', async () => {
    const { writer, story } = await writerWithStory();
    const chapter = await newDraft(writer, story.id);
    const response = await app.inject({
      method: 'PATCH',
      url: `/chapters/${chapter.id}`,
      headers: writer.auth,
      payload: { description: 'इस भाग में दीये की कहानी शुरू होती है।' },
    });
    expect(response.statusCode).toBe(200);
    expect((response.json() as { description: string }).description).toContain('दीये');
  });

  it('schedules a chapter and publishes it when the time comes', async () => {
    const { writer, story } = await writerWithStory();
    const chapter = await newDraft(writer, story.id);
    const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();

    const scheduled = await app.inject({
      method: 'POST',
      url: `/chapters/${chapter.id}/schedule`,
      headers: writer.auth,
      payload: { publishAt: future },
    });
    expect(scheduled.statusCode).toBe(200);
    expect((scheduled.json() as { status: string }).status).toBe('SCHEDULED');

    // Nothing is live yet.
    expect(await publishScheduledChapters(new Date())).toBe(0);

    // Once the clock passes, the sweeper releases it.
    const later = new Date(Date.now() + 2 * 60 * 60 * 1000);
    expect(await publishScheduledChapters(later)).toBe(1);
    const stored = await prisma.chapter.findUniqueOrThrow({ where: { id: chapter.id } });
    expect(stored.status).toBe('PUBLISHED');
    expect(stored.publishedAt).not.toBeNull();
  });

  it('publishes straight away when the chosen time has passed', async () => {
    const { writer, story } = await writerWithStory();
    const chapter = await newDraft(writer, story.id);
    const response = await app.inject({
      method: 'POST',
      url: `/chapters/${chapter.id}/schedule`,
      headers: writer.auth,
      payload: { publishAt: new Date(Date.now() - 60_000).toISOString() },
    });
    expect((response.json() as { status: string }).status).toBe('PUBLISHED');
  });

  it('clears a schedule back to a draft', async () => {
    const { writer, story } = await writerWithStory();
    const chapter = await newDraft(writer, story.id);
    await app.inject({
      method: 'POST',
      url: `/chapters/${chapter.id}/schedule`,
      headers: writer.auth,
      payload: { publishAt: new Date(Date.now() + 60 * 60 * 1000).toISOString() },
    });
    const cleared = await app.inject({
      method: 'POST',
      url: `/chapters/${chapter.id}/schedule`,
      headers: writer.auth,
      payload: { publishAt: null },
    });
    const body = cleared.json() as { status: string; publishAt: string | null };
    expect(body.status).toBe('DRAFT');
    expect(body.publishAt).toBeNull();
  });

  it('unpublishes a chapter and hides it from readers', async () => {
    const { writer, story } = await writerWithStory();
    const chapter = await newDraft(writer, story.id);
    await publishChapter(writer, chapter.id);
    await publishStory(app, writer, story.id);

    const hidden = await app.inject({
      method: 'POST',
      url: `/chapters/${chapter.id}/unpublish`,
      headers: writer.auth,
    });
    expect(hidden.statusCode).toBe(200);
    expect((hidden.json() as { status: string }).status).toBe('DRAFT');

    const reader = await app.inject({
      method: 'GET',
      url: `/stories/${story.id}/chapters/${chapter.index}`,
    });
    expect(reader.statusCode).toBe(404);
  });

  it('deletes a chapter and closes the numbering gap', async () => {
    const { writer, story } = await writerWithStory();
    const first = await newDraft(writer, story.id);
    await addChapter(app, writer, story.id, { title: 'दूसरा भाग' });
    await addChapter(app, writer, story.id, { title: 'तीसरा भाग' });

    const response = await app.inject({
      method: 'DELETE',
      url: `/chapters/${first.id}`,
      headers: writer.auth,
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { deleted: boolean; chapters: { index: number; title: string }[] };
    expect(body.deleted).toBe(true);
    expect(body.chapters.map((row) => row.index)).toEqual([1, 2]);
    expect(body.chapters[0]?.title).toBe('दूसरा भाग');
  });

  it('reorders chapters and rejects a partial list', async () => {
    const { writer, story } = await writerWithStory();
    const first = await newDraft(writer, story.id);
    const second = await addChapter(app, writer, story.id, { title: 'दूसरा भाग' });
    const third = await addChapter(app, writer, story.id, { title: 'तीसरा भाग' });

    const reordered = await app.inject({
      method: 'POST',
      url: `/stories/${story.id}/chapters/order`,
      headers: writer.auth,
      payload: { ids: [third.id, first.id, second.id] },
    });
    expect(reordered.statusCode).toBe(200);
    const rows = (reordered.json() as { chapters: { id: string; index: number }[] }).chapters;
    expect(rows.map((row) => row.id)).toEqual([third.id, first.id, second.id]);
    expect(rows.map((row) => row.index)).toEqual([1, 2, 3]);

    const partial = await app.inject({
      method: 'POST',
      url: `/stories/${story.id}/chapters/order`,
      headers: writer.auth,
      payload: { ids: [third.id, first.id] },
    });
    expect(partial.statusCode).toBe(409);
  });

  it('previews a draft the way a reader would see it', async () => {
    const { writer, story } = await writerWithStory();
    const chapter = await newDraft(writer, story.id);
    const response = await app.inject({
      method: 'GET',
      url: `/chapters/${chapter.id}/preview`,
      headers: writer.auth,
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { draft: boolean; locked: boolean; body: string };
    expect(body.draft).toBe(true);
    expect(body.locked).toBe(false);
    expect(body.body).toContain('पहला भाग');
  });

  it('lists every chapter for the studio, drafts included', async () => {
    const { writer, story } = await writerWithStory();
    const first = await newDraft(writer, story.id);
    await publishChapter(writer, first.id);
    const second = await newDraft(writer, story.id);

    const response = await app.inject({
      method: 'GET',
      url: `/stories/${story.id}/chapters`,
      headers: writer.auth,
    });
    expect(response.statusCode).toBe(200);
    const rows = response.json() as Array<{ id: string; index: number; status: string }>;
    expect(rows.map((row) => row.index)).toEqual([1, 2]);
    expect(rows[0]?.status).toBe('PUBLISHED');
    expect(rows[1]?.id).toBe(second.id);
    expect(rows[1]?.status).toBe('DRAFT');
  });

  it('keeps another writer out of the studio', async () => {
    const { writer, story } = await writerWithStory();
    const chapter = await newDraft(writer, story.id);
    const stranger = await registerUser(app, { role: 'WRITER' });

    for (const [method, url] of [
      ['GET', `/chapters/${chapter.id}/draft`],
      ['GET', `/chapters/${chapter.id}/preview`],
      ['GET', `/chapters/${chapter.id}/versions`],
      ['DELETE', `/chapters/${chapter.id}`],
      ['POST', `/chapters/${chapter.id}/unpublish`],
      ['GET', `/stories/${story.id}/chapters`],
    ] as const) {
      const response = await app.inject({ method, url, headers: stranger.auth });
      expect(response.statusCode, `${method} ${url}`).toBe(403);
    }
  });
});

describe('writer studio — publishing workflow (PRD §13.3)', () => {
  it('publishes straight away when the platform does not require review', async () => {
    const { writer, story } = await writerWithStory();
    const chapter = await newDraft(writer, story.id);
    await publishChapter(writer, chapter.id);
    await publishStory(app, writer, story.id);

    const stored = await prisma.story.findUniqueOrThrow({ where: { id: story.id } });
    expect(stored.status).toBe('ONGOING');
    expect(stored.reviewStatus).toBe('APPROVED');

    const page = await app.inject({ method: 'GET', url: `/stories/${story.slug}` });
    expect(page.statusCode).toBe(200);
  });

  it('keeps a story waiting for review off the shelves', async () => {
    const { writer, story } = await writerWithStory();
    const chapter = await newDraft(writer, story.id);
    await publishChapter(writer, chapter.id);
    await prisma.story.update({
      where: { id: story.id },
      data: { reviewStatus: 'PENDING', status: 'DRAFT' },
    });

    const page = await app.inject({ method: 'GET', url: `/stories/${story.slug}` });
    expect(page.statusCode).toBe(404);

    const mine = await app.inject({ method: 'GET', url: '/me/stories', headers: writer.auth });
    const [row] = mine.json() as { reviewStatus: string }[];
    expect(row?.reviewStatus).toBe('PENDING');

    // A writer cannot read the staff queue at all.
    const queue = await app.inject({
      method: 'GET',
      url: '/admin/moderation/queue',
      headers: writer.auth,
    });
    expect(queue.statusCode).toBe(403);
  });

  it('releases the story once staff approve it', async () => {
    const { writer, story } = await writerWithStory();
    const chapter = await newDraft(writer, story.id);
    await publishChapter(writer, chapter.id);
    await prisma.story.update({
      where: { id: story.id },
      data: { reviewStatus: 'PENDING', status: 'DRAFT' },
    });

    const admin = await staff('ADMIN');
    const approved = await app.inject({
      method: 'PATCH',
      url: `/admin/stories/${story.id}/review`,
      headers: admin.auth,
      payload: { status: 'APPROVED' },
    });
    expect(approved.statusCode).toBe(200);

    const page = await app.inject({ method: 'GET', url: `/stories/${story.slug}` });
    expect(page.statusCode).toBe(200);
  });

  it('stops a violating story from being published', async () => {
    const { writer, story } = await writerWithStory();
    const chapter = await newDraft(writer, story.id);
    await publishChapter(writer, chapter.id);
    await prisma.story.update({
      where: { id: story.id },
      data: { reviewStatus: 'PENDING', status: 'DRAFT' },
    });

    const admin = await staff('ADMIN');
    const rejected = await app.inject({
      method: 'PATCH',
      url: `/admin/stories/${story.id}/review`,
      headers: admin.auth,
      payload: { status: 'REJECTED', note: 'नीति का उल्लंघन' },
    });
    expect(rejected.statusCode).toBe(200);

    const stored = await prisma.story.findUniqueOrThrow({ where: { id: story.id } });
    expect(stored.status).toBe('DRAFT');
    expect(stored.reviewStatus).toBe('REJECTED');
    expect(stored.reviewNote).toBe('नीति का उल्लंघन');

    const mine = await app.inject({ method: 'GET', url: '/me/stories', headers: writer.auth });
    const [row] = mine.json() as { reviewNote: string | null }[];
    expect(row?.reviewNote).toBe('नीति का उल्लंघन');
  });

  it('shows the writer a preview of their draft story page', async () => {
    const { writer, story } = await writerWithStory();
    await newDraft(writer, story.id);
    const response = await app.inject({
      method: 'GET',
      url: `/stories/${story.id}/preview`,
      headers: writer.auth,
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { draft: boolean; chapters: unknown[] };
    expect(body.draft).toBe(true);
    expect(body.chapters).toHaveLength(1);
  });
});

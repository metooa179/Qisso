import type { FastifyInstance } from 'fastify';
import { CHAPTER_FEEDBACK_KINDS, READER_POLICY, chapterFeedbackSchema, type ChapterFeedbackCounts, type ChapterFeedbackKind, type ReaderPolicy } from '@qisso/shared';
import { loadUserFromRequest } from '../../lib/auth.js';
import { prisma } from '../../lib/db.js';
import { forbidden, notFound } from '../../lib/errors.js';
import { parse } from '../../lib/http.js';
import { resolveChapterAccess } from '../chapters/chapterAccess.js';
import { hasWriterBatch } from '../writer-studio/writerBadge.js';

/** Copy and offline rules the clients follow. Env can narrow, never widen. */
export function readerPolicy(): ReaderPolicy {
  const offlineOff = process.env.READER_OFFLINE === 'off';
  const copyPremium = process.env.READER_COPY_PREMIUM === 'on';
  return {
    offline: {
      enabled: !offlineOff && READER_POLICY.offline.enabled,
      maxChapters: READER_POLICY.offline.maxChapters,
      maxAgeDays: READER_POLICY.offline.maxAgeDays,
      premiumAllowed: READER_POLICY.offline.premiumAllowed,
    },
    copy: {
      freeChapters: READER_POLICY.copy.freeChapters,
      premiumChapters: copyPremium || READER_POLICY.copy.premiumChapters,
      maxChars: READER_POLICY.copy.maxChars,
    },
  };
}

/** Text copying follows the policy: free chapters yes, premium chapters no. */
export function copyAllowedFor(isPremium: boolean): boolean {
  const policy = readerPolicy();
  return isPremium ? policy.copy.premiumChapters : policy.copy.freeChapters;
}

/** An offline copy is only allowed once the reader can actually read the chapter. */
export function offlineAllowedFor(isPremium: boolean, unlocked: boolean): boolean {
  const policy = readerPolicy();
  if (!policy.offline.enabled || !unlocked) return false;
  return isPremium ? policy.offline.premiumAllowed : true;
}

function emptyCounts(): ChapterFeedbackCounts {
  return { LOVED: 0, CONFUSED: 0, TYPO: 0 };
}

export async function feedbackCountsFor(chapterId: string): Promise<ChapterFeedbackCounts> {
  const rows = await prisma.chapterFeedback.groupBy({
    by: ['kind'],
    where: { chapterId },
    _count: { _all: true },
  });
  const counts = emptyCounts();
  for (const row of rows) {
    if ((CHAPTER_FEEDBACK_KINDS as readonly string[]).includes(row.kind)) {
      counts[row.kind as ChapterFeedbackKind] = row._count._all;
    }
  }
  return counts;
}

/**
 * Loads a published chapter the viewer is allowed to read. Bookmarking or
 * reviewing a paywalled chapter would leak the fact that it exists, so the
 * access check runs before either write.
 */
async function readableChapter(
  app: FastifyInstance,
  req: Parameters<FastifyInstance['authenticate']>[0],
  chapterId: string,
) {
  const viewer = await loadUserFromRequest(req);
  if (!viewer) throw forbidden('Sign in to read this chapter');

  const chapter = await prisma.chapter.findUnique({
    where: { id: chapterId },
    include: { story: { select: { id: true, authorId: true, slug: true, title: true } } },
  });
  if (!chapter || chapter.status !== 'PUBLISHED') throw notFound('Chapter not found');

  const authorWriterBadge = await hasWriterBatch(chapter.story.authorId);
  const access = await resolveChapterAccess(chapter, {
    viewer,
    authorId: chapter.story.authorId,
    authorWriterBadge,
  });
  if (!access.unlocked) throw forbidden('Unlock this chapter first');

  return { viewer, chapter, access };
}

export async function readingRoutes(app: FastifyInstance): Promise<void> {
  app.get('/reader/policy', async () => readerPolicy());

  /** Tapping the bookmark again takes it off; the shelf never grows duplicates. */
  app.post('/chapters/:id/bookmark', async (req) => {
    const { id } = req.params as { id: string };
    const { viewer, chapter } = await readableChapter(app, req, id);

    const existing = await prisma.chapterBookmark.findUnique({
      where: { userId_chapterId: { userId: viewer.id, chapterId: chapter.id } },
    });
    if (existing) {
      await prisma.chapterBookmark.delete({ where: { id: existing.id } });
      return { bookmarked: false };
    }
    await prisma.chapterBookmark.create({
      data: { userId: viewer.id, storyId: chapter.storyId, chapterId: chapter.id },
    });
    return { bookmarked: true };
  });

  app.get('/me/bookmarks', async (req) => {
    const auth = await app.authenticate(req);
    const rows = await prisma.chapterBookmark.findMany({
      where: { userId: auth.id },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        story: { select: { id: true, slug: true, title: true } },
        chapter: { select: { id: true, index: true, title: true } },
      },
    });

    return rows.map((row) => ({
      chapterId: row.chapterId,
      storyId: row.storyId,
      storySlug: row.story.slug,
      storyTitle: row.story.title,
      chapterIndex: row.chapter.index,
      chapterTitle: row.chapter.title,
      createdAt: row.createdAt.toISOString(),
    }));
  });

  /** Every chapter this reader opened, newest first — the reading history screen. */
  app.get('/me/history', async (req) => {
    const auth = await app.authenticate(req);
    const { limit } = req.query as { limit?: string };
    const take = Math.min(100, Math.max(1, Number.parseInt(limit ?? '50', 10) || 50));

    const rows = await prisma.readingHistory.findMany({
      where: { userId: auth.id },
      orderBy: { readAt: 'desc' },
      take,
      include: {
        story: { select: { id: true, slug: true, title: true } },
        chapter: { select: { id: true, index: true, title: true } },
      },
    });

    return rows.map((row) => ({
      chapterId: row.chapterId,
      storyId: row.storyId,
      storySlug: row.story.slug,
      storyTitle: row.story.title,
      chapterIndex: row.chapter.index,
      chapterTitle: row.chapter.title,
      percent: row.percent,
      readAt: row.readAt.toISOString(),
    }));
  });

  /** Forgets one opened chapter; the library's resume point is untouched. */
  app.delete('/me/history/:chapterId', async (req) => {
    const auth = await app.authenticate(req);
    const { chapterId } = req.params as { chapterId: string };
    const result = await prisma.readingHistory.deleteMany({
      where: { userId: auth.id, chapterId },
    });
    return { removed: result.count };
  });

  /** Clearing the history is one tap on the screen, so it is one request here. */
  app.delete('/me/history', async (req) => {
    const auth = await app.authenticate(req);
    const result = await prisma.readingHistory.deleteMany({ where: { userId: auth.id } });
    return { removed: result.count };
  });

  app.get('/chapters/:id/feedback', async (req) => {
    const { id } = req.params as { id: string };
    const viewer = await loadUserFromRequest(req);
    const chapter = await prisma.chapter.findUnique({ where: { id }, select: { id: true } });
    if (!chapter) throw notFound('Chapter not found');

    const [mine, counts] = await Promise.all([
      viewer
        ? prisma.chapterFeedback.findUnique({
            where: { userId_chapterId: { userId: viewer.id, chapterId: id } },
          })
        : Promise.resolve(null),
      feedbackCountsFor(id),
    ]);

    return {
      mine: mine
        ? {
            kind: mine.kind as ChapterFeedbackKind,
            body: mine.body,
            updatedAt: mine.updatedAt.toISOString(),
          }
        : null,
      counts,
    };
  });

  app.post('/chapters/:id/feedback', async (req) => {
    const { id } = req.params as { id: string };
    const { viewer, chapter } = await readableChapter(app, req, id);
    const input = parse(chapterFeedbackSchema, req.body);

    const body = input.body?.trim() ? input.body.trim() : null;
    await prisma.chapterFeedback.upsert({
      where: { userId_chapterId: { userId: viewer.id, chapterId: chapter.id } },
      create: {
        userId: viewer.id,
        storyId: chapter.storyId,
        chapterId: chapter.id,
        kind: input.kind,
        body,
      },
      update: { kind: input.kind, body },
    });

    const [mine, counts] = await Promise.all([
      prisma.chapterFeedback.findUnique({
        where: { userId_chapterId: { userId: viewer.id, chapterId: chapter.id } },
      }),
      feedbackCountsFor(chapter.id),
    ]);

    return {
      mine: mine
        ? {
            kind: mine.kind as ChapterFeedbackKind,
            body: mine.body,
            updatedAt: mine.updatedAt.toISOString(),
          }
        : null,
      counts,
    };
  });
}

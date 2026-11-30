import type { FastifyInstance } from 'fastify';
import { createChapterSchema, hasRole, scheduleChapterSchema, updateChapterSchema, type ChapterWriterStatus } from '@qisso/shared';
import { loadUserFromRequest } from '../../lib/auth.js';
import { prisma } from '../../lib/db.js';
import { conflict, forbidden, notFound } from '../../lib/errors.js';

import { parse } from '../../lib/http.js';

import { announceChapter } from '../stories/storyFanout.js';
import { refreshStoryCounters } from '../stories/service.js';

import { isFreeTierChapter, resolveChapterAccess } from './chapterAccess.js';
import { requireOwnedChapter } from './service.js';
import { hasWriterBatch } from '../writer-studio/writerBadge.js';

import { chapterList, reindexChapters, shouldSnapshot, snapshotChapter, storeChapterContent, storedContent, writerChapterRow } from '../writer-studio/service.js';
import { copyAllowedFor, feedbackCountsFor, offlineAllowedFor } from '../reading/controller.js';

/** The shortest body a chapter may be saved with, matching the schema's floor. */
const CHAPTER_MIN_CHARS = 20;

export async function chapterRoutes(app: FastifyInstance): Promise<void> {
  /** The writer's chapter list: drafts, scheduled and live parts in order. */
  app.get('/stories/:storyId/chapters', async (req) => {
    const auth = await app.authenticate(req);
    const { storyId } = req.params as { storyId: string };
    const story = await prisma.story.findUnique({
      where: { id: storyId },
      select: { authorId: true },
    });
    if (!story) throw notFound('Story not found');
    if (story.authorId !== auth.id && !hasRole(auth.role, ['ADMIN'])) throw forbidden();
    return chapterList(storyId);
  });

  app.post('/stories/:storyId/chapters', async (req, reply) => {
    const auth = await app.authenticate(req);
    const { storyId } = req.params as { storyId: string };
    const input = parse(createChapterSchema, req.body);

    const story = await prisma.story.findUnique({ where: { id: storyId } });
    if (!story) throw notFound('Story not found');
    if (story.authorId !== auth.id && !hasRole(auth.role, ['ADMIN'])) throw forbidden();

    const last = await prisma.chapter.findFirst({
      where: { storyId },
      orderBy: { index: 'desc' },
      select: { index: true },
    });
    // Chapters inside the free window stay free even if a price was typed in.
    const index = (last?.index ?? 0) + 1;
    const isPremium = !isFreeTierChapter(index) && input.coinPrice > 0;
    const content = storeChapterContent({ doc: input.doc, body: input.body, isPremium });
    if (content.plain.trim().length < CHAPTER_MIN_CHARS) {
      throw conflict('chapter_too_short', `A chapter needs at least ${CHAPTER_MIN_CHARS} characters`);
    }

    const now = new Date();
    const publishAt = input.publishAt ? new Date(input.publishAt) : null;
    const scheduled = Boolean(publishAt && !input.publish);
    const status = input.publish ? 'PUBLISHED' : scheduled ? 'SCHEDULED' : 'DRAFT';

    const chapter = await prisma.chapter.create({
      data: {
        storyId,
        index,
        title: input.title,
        description: input.description ?? null,
        ...content.columns,
        wordCount: content.wordCount,
        charCount: content.charCount,
        isPremium,
        coinPrice: isPremium ? input.coinPrice : 0,
        status,
        publishedAt: input.publish ? now : null,
        publishAt: scheduled ? publishAt : null,
        ...(isPremium && content.premiumPayload
          ? { premiumBody: { create: content.premiumPayload } }
          : {}),
      },
    });

    if (status === 'PUBLISHED') {
      await refreshStoryCounters(storyId);
      if (!story.publishedAt) {
        await prisma.story.update({ where: { id: storyId }, data: { publishedAt: now } });
      }
      void announceChapter(chapter.id);
    }

    reply.code(201);
    return {
      id: chapter.id,
      index: chapter.index,
      isPremium: chapter.isPremium,
      coinPrice: chapter.coinPrice,
      status: chapter.status,
      wordCount: chapter.wordCount,
      charCount: chapter.charCount,
      publishAt: chapter.publishAt?.toISOString() ?? null,
    };
  });

  app.patch('/chapters/:id', async (req) => {
    const auth = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const input = parse(updateChapterSchema, req.body);

    const chapter = await prisma.chapter.findUnique({
      where: { id },
      include: { story: { select: { authorId: true } } },
    });
    if (!chapter) throw notFound('Chapter not found');
    if (chapter.story.authorId !== auth.id && !hasRole(auth.role, ['ADMIN'])) throw forbidden();

    const nextPrice = input.coinPrice ?? chapter.coinPrice;
    const isPremium = !isFreeTierChapter(chapter.index) && nextPrice > 0;
    const contentChanged = input.doc !== undefined || input.body !== undefined;
    const content = contentChanged
      ? storeChapterContent({ doc: input.doc, body: input.body, isPremium })
      : null;
    if (content && content.plain.trim().length < CHAPTER_MIN_CHARS) {
      throw conflict('chapter_too_short', `A chapter needs at least ${CHAPTER_MIN_CHARS} characters`);
    }
    // A rewrite is worth keeping: the text about to be replaced becomes a snapshot.
    const snapshot = Boolean(contentChanged) && (await shouldSnapshot(id));

    const updated = await prisma.$transaction(async (tx) => {
      if (snapshot) await snapshotChapter(tx, chapter);
      const result = await tx.chapter.update({
        where: { id },
        data: {
          ...(input.title ? { title: input.title } : {}),
          ...(input.description !== undefined ? { description: input.description || null } : {}),
          coinPrice: isPremium ? nextPrice : 0,
          isPremium,
          ...(content
            ? {
                ...content.columns,
                wordCount: content.wordCount,
                charCount: content.charCount,
                ...(content.premiumPayload
                  ? {
                      premiumBody: {
                        upsert: { create: content.premiumPayload, update: content.premiumPayload },
                      },
                    }
                  : {}),
              }
            : {}),
          ...(input.status && input.status !== chapter.status
            ? writerStatusPatch(input.status, chapter, input.publishAt)
            : {}),
        },
      });
      if (content && !isPremium) {
        await tx.premiumBody.deleteMany({ where: { chapterId: id } });
      }
      return result;
    });

    if (chapter.status === 'PUBLISHED' || updated.status === 'PUBLISHED') {
      await refreshStoryCounters(chapter.storyId);
    }
    return writerChapterRow(updated);
  });

  app.post('/chapters/:id/publish', async (req) => {
    const { id } = req.params as { id: string };
    const chapter = await requireOwnedChapter(app, req, id);
    const updated = await prisma.chapter.update({
      where: { id },
      data: { status: 'PUBLISHED', publishedAt: chapter.publishedAt ?? new Date(), publishAt: null },
    });
    await refreshStoryCounters(chapter.storyId);
    // Publishing twice must not ring the bell twice: only a status change announces.
    if (chapter.status !== 'PUBLISHED') void announceChapter(updated.id);
    return { id: updated.id, status: updated.status };
  });

  /** Takes a live chapter back to drafts; the text and its unlocks stay put. */
  app.post('/chapters/:id/unpublish', async (req) => {
    const { id } = req.params as { id: string };
    const chapter = await requireOwnedChapter(app, req, id);
    const updated = await prisma.chapter.update({
      where: { id },
      data: { status: 'DRAFT', publishAt: null },
    });
    await refreshStoryCounters(chapter.storyId);
    return { id: updated.id, status: updated.status };
  });

  /** Scheduled release (PRD §13.2). A null time simply clears the schedule. */
  app.post('/chapters/:id/schedule', async (req) => {
    const { id } = req.params as { id: string };
    const chapter = await requireOwnedChapter(app, req, id);
    const input = parse(scheduleChapterSchema, req.body ?? {});

    if (!input.publishAt) {
      const cleared = await prisma.chapter.update({
        where: { id },
        data: {
          publishAt: null,
          status: chapter.status === 'SCHEDULED' ? 'DRAFT' : chapter.status,
        },
      });
      return {
        id: cleared.id,
        status: cleared.status,
        publishAt: cleared.publishAt?.toISOString() ?? null,
      };
    }

    const when = new Date(input.publishAt);
    // A time in the past is a publish request, not a schedule.
    if (when.getTime() <= Date.now()) {
      const published = await prisma.chapter.update({
        where: { id },
        data: {
          status: 'PUBLISHED',
          publishedAt: chapter.publishedAt ?? new Date(),
          publishAt: null,
        },
      });
      await refreshStoryCounters(chapter.storyId);
      if (chapter.status !== 'PUBLISHED') void announceChapter(published.id);
      return { id: published.id, status: published.status, publishAt: null };
    }

    const scheduled = await prisma.chapter.update({
      where: { id },
      data: { status: 'SCHEDULED', publishAt: when },
    });
    return {
      id: scheduled.id,
      status: scheduled.status,
      publishAt: scheduled.publishAt?.toISOString() ?? null,
    };
  });

  /** Deletes a chapter and closes the gap in the numbering. */
  app.delete('/chapters/:id', async (req) => {
    const { id } = req.params as { id: string };
    const chapter = await requireOwnedChapter(app, req, id);
    await prisma.chapter.delete({ where: { id } });
    await prisma.$transaction((tx) => reindexChapters(tx, chapter.storyId));
    await refreshStoryCounters(chapter.storyId);
    return { deleted: true, chapters: await chapterList(chapter.storyId) };
  });

  /** The writer's own copy of a chapter, published or not. */
  app.get('/stories/:storyId/chapters/:index', async (req) => {
    const { storyId, index } = req.params as { storyId: string; index: string };
    const chapterIndex = Number.parseInt(index, 10);
    if (!Number.isInteger(chapterIndex)) throw notFound('Chapter not found');

    const viewer = await loadUserFromRequest(req);
    const chapter = await prisma.chapter.findUnique({
      where: { storyId_index: { storyId, index: chapterIndex } },
      include: {
        story: {
          select: {
            authorId: true,
            status: true,
            slug: true,
            title: true,
            language: true,
            author: { select: { id: true, displayName: true, avatarUrl: true, verified: true, verifiedTier: true } },
          },
        },
        premiumBody: true,
      },
    });
    if (!chapter || chapter.status !== 'PUBLISHED') throw notFound('Chapter not found');

    const authorWriterBadge = await hasWriterBatch(chapter.story.authorId);
    const access = await resolveChapterAccess(chapter, {
      viewer,
      authorId: chapter.story.authorId,
      authorWriterBadge,
    });
    const unlocked = access.unlocked;

    const neighbours = await prisma.chapter.findMany({
      where: { storyId, status: 'PUBLISHED' },
      orderBy: { index: 'asc' },
      select: { index: true },
    });
    const position = neighbours.findIndex((n) => n.index === chapter.index);

    if (viewer && unlocked) {
      await prisma.readProgress.upsert({
        where: { userId_storyId: { userId: viewer.id, storyId } },
        create: { userId: viewer.id, storyId, chapterId: chapter.id },
        update: { chapterId: chapter.id },
      });
      // The history keeps every chapter, not just the story's latest position.
      await prisma.readingHistory.upsert({
        where: { userId_chapterId: { userId: viewer.id, chapterId: chapter.id } },
        create: { userId: viewer.id, storyId, chapterId: chapter.id },
        update: {},
      });
      await prisma.story.update({ where: { id: storyId }, data: { readCount: { increment: 1 } } });
    }

    const [bookmark, myFeedback, counts, progress] = await Promise.all([
      viewer
        ? prisma.chapterBookmark.findUnique({
            where: { userId_chapterId: { userId: viewer.id, chapterId: chapter.id } },
            select: { id: true },
          })
        : Promise.resolve(null),
      viewer
        ? prisma.chapterFeedback.findUnique({
            where: { userId_chapterId: { userId: viewer.id, chapterId: chapter.id } },
          })
        : Promise.resolve(null),
      feedbackCountsFor(chapter.id),
      viewer && unlocked
        ? prisma.readProgress.findUnique({
            where: { userId_storyId: { userId: viewer.id, storyId } },
            select: { chapterId: true, percent: true },
          })
        : Promise.resolve(null),
    ]);

    // Decrypted once: premium text is expensive to open and must not be left around.
    const content = unlocked
      ? storedContent(chapter, chapter.premiumBody)
      : { doc: null, body: '' };

    return {
      id: chapter.id,
      storyId,
      index: chapter.index,
      title: chapter.title,
      description: chapter.description,
      body: content.body,
      doc: content.doc,
      isPremium: chapter.isPremium,
      coinPrice: chapter.coinPrice,
      isUnlocked: unlocked,
      locked: !unlocked,
      isFreeTier: access.isFreeTier,
      unlockedWith: access.unlockedWith,
      unlockMethods: access.unlockMethods,
      freeAt: access.freeAt?.toISOString() ?? null,
      nextChapterIndex: neighbours[position + 1]?.index ?? null,
      previousChapterIndex: neighbours[position - 1]?.index ?? null,
      storySlug: chapter.story.slug,
      storyTitle: chapter.story.title,
      language: chapter.story.language,
      author: { ...chapter.story.author, writerBadge: authorWriterBadge },
      isBookmarked: Boolean(bookmark),
      progressPercent: progress && progress.chapterId === chapter.id ? progress.percent : 0,
      myFeedback: myFeedback
        ? {
            kind: myFeedback.kind,
            body: myFeedback.body,
            updatedAt: myFeedback.updatedAt.toISOString(),
          }
        : null,
      feedbackCounts: counts,
      copyAllowed: unlocked && copyAllowedFor(chapter.isPremium),
      offlineAllowed: offlineAllowedFor(chapter.isPremium, unlocked),
    };
  });
}

/** Status changes carry their own dates: scheduling needs one, publishing clears it. */
function writerStatusPatch(
  status: ChapterWriterStatus,
  chapter: { publishedAt: Date | null },
  publishAt: string | null | undefined,
) {
  if (status === 'PUBLISHED') {
    return { status, publishAt: null, publishedAt: chapter.publishedAt ?? new Date() };
  }
  if (status === 'SCHEDULED') {
    if (!publishAt) {
      throw conflict('schedule_needs_time', 'A scheduled chapter needs a release time');
    }
    return { status, publishAt: new Date(publishAt) };
  }
  return { status, publishAt: null };
}

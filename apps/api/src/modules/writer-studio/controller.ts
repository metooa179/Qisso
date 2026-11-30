import type { FastifyInstance } from 'fastify';
import { RICH_LIMITS, chapterOrderSchema, chapterVersionSchema, docWordCount, hasRole, type RichDoc } from '@qisso/shared';

import { prisma } from '../../lib/db.js';
import { conflict, forbidden, notFound } from '../../lib/errors.js';

import { parse } from '../../lib/http.js';


import { refreshStoryCounters } from '../stories/service.js';

import { isFreeTierChapter } from '../chapters/chapterAccess.js';
import { hasWriterBatch } from '../writer-studio/writerBadge.js';

import { chapterDraftView, chapterList, snapshotChapter, storeChapterContent, storedContent } from '../writer-studio/service.js';


/** The shortest body a chapter may be saved with, matching the schema's floor. */

import { requireOwnedChapter } from '../chapters/service.js';

export async function writerStudioRoutes(app: FastifyInstance): Promise<void> {
  app.get('/chapters/:id/draft', async (req) => {
    const auth = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const chapter = await prisma.chapter.findUnique({
      where: { id },
      include: {
        story: { select: { id: true, slug: true, title: true, authorId: true } },
        premiumBody: true,
      },
    });
    if (!chapter) throw notFound('Chapter not found');
    if (chapter.story.authorId !== auth.id && !hasRole(auth.role, ['ADMIN'])) throw forbidden();

    const content = storedContent(chapter, chapter.premiumBody);
    return {
      ...chapterDraftView(chapter, chapter.story),
      doc: content.doc,
      wordCount: chapter.wordCount || docWordCount(content.doc),
      charCount: chapter.charCount || content.body.length,
    };
  });

  /** A draft exactly as the reader would meet it (PRD §13.2 preview). */
  app.get('/chapters/:id/preview', async (req) => {
    const auth = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const chapter = await prisma.chapter.findUnique({
      where: { id },
      include: {
        story: {
          select: {
            id: true,
            slug: true,
            title: true,
            language: true,
            authorId: true,
            author: {
              select: {
                id: true,
                displayName: true,
                avatarUrl: true,
                verified: true,
                verifiedTier: true,
              },
            },
          },
        },
        premiumBody: true,
      },
    });
    if (!chapter) throw notFound('Chapter not found');
    if (chapter.story.authorId !== auth.id && !hasRole(auth.role, ['ADMIN'])) throw forbidden();

    const content = storedContent(chapter, chapter.premiumBody);
    const authorWriterBadge = await hasWriterBatch(chapter.story.authorId);
    const neighbours = await prisma.chapter.findMany({
      where: { storyId: chapter.storyId, status: 'PUBLISHED' },
      orderBy: { index: 'asc' },
      select: { index: true },
    });
    const position = neighbours.findIndex((row) => row.index === chapter.index);

    return {
      id: chapter.id,
      storyId: chapter.storyId,
      index: chapter.index,
      title: chapter.title,
      description: chapter.description,
      body: content.body,
      doc: content.doc,
      isPremium: chapter.isPremium,
      coinPrice: chapter.coinPrice,
      // The owner always sees the whole chapter, whatever the paywall says.
      isUnlocked: true,
      locked: false,
      isFreeTier: isFreeTierChapter(chapter.index),
      unlockedWith: null,
      unlockMethods: [],
      freeAt: null,
      nextChapterIndex: neighbours[position + 1]?.index ?? null,
      previousChapterIndex: neighbours[position - 1]?.index ?? null,
      storySlug: chapter.story.slug,
      storyTitle: chapter.story.title,
      language: chapter.story.language,
      author: { ...chapter.story.author, writerBadge: authorWriterBadge },
      isBookmarked: false,
      progressPercent: 0,
      myFeedback: null,
      feedbackCounts: { LOVED: 0, CONFUSED: 0, TYPO: 0 },
      copyAllowed: false,
      offlineAllowed: false,
      draft: true,
    };
  });

  /** Draft history: the snapshots autosave leaves behind (PRD §13.1). */
  app.get('/chapters/:id/versions', async (req) => {
    const { id } = req.params as { id: string };
    await requireOwnedChapter(app, req, id);
    const rows = await prisma.chapterVersion.findMany({
      where: { chapterId: id },
      orderBy: { createdAt: 'desc' },
      take: RICH_LIMITS.versions,
      select: { id: true, label: true, wordCount: true, createdAt: true },
    });
    return rows.map((row) => ({
      id: row.id,
      label: row.label,
      wordCount: row.wordCount,
      createdAt: row.createdAt.toISOString(),
    }));
  });

  app.get('/chapters/:id/versions/:versionId', async (req) => {
    const { id, versionId } = req.params as { id: string; versionId: string };
    await requireOwnedChapter(app, req, id);
    const version = await prisma.chapterVersion.findFirst({
      where: { id: versionId, chapterId: id },
    });
    if (!version) throw notFound('Version not found');
    return {
      id: version.id,
      label: version.label,
      title: version.title,
      description: version.description,
      wordCount: version.wordCount,
      createdAt: version.createdAt.toISOString(),
      doc: JSON.parse(version.doc) as RichDoc,
    };
  });

  app.post('/chapters/:id/versions', async (req) => {
    const { id } = req.params as { id: string };
    const input = parse(chapterVersionSchema, req.body ?? {});
    const chapter = await requireOwnedChapter(app, req, id);
    const saved = await prisma.$transaction(async (tx) => {
      await snapshotChapter(tx, chapter, input.label ?? null);
      return tx.chapterVersion.findFirst({ where: { chapterId: id }, orderBy: { createdAt: 'desc' } });
    });
    if (!saved) throw conflict('empty_chapter', 'Write something before saving a snapshot');
    return {
      id: saved.id,
      label: saved.label,
      wordCount: saved.wordCount,
      createdAt: saved.createdAt.toISOString(),
    };
  });

  app.post('/chapters/:id/versions/:versionId/restore', async (req) => {
    const { id, versionId } = req.params as { id: string; versionId: string };
    const chapter = await requireOwnedChapter(app, req, id);
    const version = await prisma.chapterVersion.findFirst({
      where: { id: versionId, chapterId: id },
    });
    if (!version) throw notFound('Version not found');

    const content = storeChapterContent({
      doc: JSON.parse(version.doc) as RichDoc,
      isPremium: chapter.isPremium,
    });
    const restored = await prisma.$transaction(async (tx) => {
      // Keep the text being replaced, so a restore is itself undoable.
      await snapshotChapter(tx, chapter, 'Before restore');
      return tx.chapter.update({
        where: { id },
        data: {
          title: version.title,
          description: version.description,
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
        },
      });
    });
    return chapterDraftView(restored, chapter.story);
  });

  /** Chapter order is the writer's call (PRD §13.2). */
  app.post('/stories/:storyId/chapters/order', async (req) => {
    const auth = await app.authenticate(req);
    const { storyId } = req.params as { storyId: string };
    const input = parse(chapterOrderSchema, req.body);
    const story = await prisma.story.findUnique({
      where: { id: storyId },
      select: { authorId: true },
    });
    if (!story) throw notFound('Story not found');
    if (story.authorId !== auth.id && !hasRole(auth.role, ['ADMIN'])) throw forbidden();

    const existing = await prisma.chapter.findMany({
      where: { storyId },
      select: { id: true },
      orderBy: { index: 'asc' },
    });
    const known = new Set(existing.map((row) => row.id));
    const sent = new Set(input.ids);
    if (
      sent.size !== input.ids.length ||
      sent.size !== known.size ||
      input.ids.some((id) => !known.has(id))
    ) {
      throw conflict('bad_order', 'Send every chapter of this story exactly once');
    }

    await prisma.$transaction(async (tx) => {
      // Park the rows in a negative range so the unique index never collides.
      for (const [position, id] of input.ids.entries()) {
        await tx.chapter.update({ where: { id }, data: { index: -(position + 1) } });
      }
      for (const [position, id] of input.ids.entries()) {
        await tx.chapter.update({ where: { id }, data: { index: position + 1 } });
      }
    });
    await refreshStoryCounters(storyId);
    return { chapters: await chapterList(storyId) };
  });
}

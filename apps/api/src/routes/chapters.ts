import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  RICH_LIMITS,
  chapterOrderSchema,
  chapterVersionSchema,
  createChapterSchema,
  docWordCount,
  hasRole,
  scheduleChapterSchema,
  updateChapterSchema,
  type ChapterWriterStatus,
  type RichDoc,
} from '@qisso/shared';
import { loadUserFromRequest } from '../lib/auth.js';
import { prisma } from '../lib/db.js';
import {
  conflict,
  forbidden,
  notFound,
  serviceUnavailable,
  tooManyRequests,
} from '../lib/errors.js';
import { isTransientDbError, withDbRetry } from '../lib/retry.js';
import { parse } from '../lib/http.js';
import { notify } from '../services/notify.js';
import { announceChapter } from '../services/storyFanout.js';
import { refreshStoryCounters } from '../services/stories.js';
import { debitCoins, recordAuthorEarning } from '../services/coins.js';
import { isFreeTierChapter, resolveChapterAccess } from '../services/chapterAccess.js';
import { hasWriterBatch } from '../services/writerBadge.js';
import { loadAdSettings } from '../services/ads.js';
import {
  chapterDraftView,
  chapterList,
  reindexChapters,
  shouldSnapshot,
  snapshotChapter,
  storeChapterContent,
  storedContent,
  writerChapterRow,
} from '../services/writerStudio.js';
import { copyAllowedFor, feedbackCountsFor, offlineAllowedFor } from './reading.js';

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
    const input = parse(scheduleChapterSchema, req.body ?? {});
    const chapter = await requireOwnedChapter(app, req, id);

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

  app.post('/chapters/:id/unlock', async (req) => {
    const auth = await app.authenticate(req);
    const { id } = req.params as { id: string };

    const chapter = await prisma.chapter.findUnique({
      where: { id },
      include: { story: { select: { authorId: true, slug: true } } },
    });
    if (!chapter || chapter.status !== 'PUBLISHED') throw notFound('Chapter not found');
    if (!chapter.isPremium || isFreeTierChapter(chapter.index)) {
      throw conflict('chapter_is_free', 'This chapter is already free');
    }

    const existing = await prisma.unlock.findUnique({
      where: { userId_chapterId: { userId: auth.id, chapterId: id } },
    });
    if (existing) {
      const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: auth.id } });
      return {
        unlocked: true,
        coinsSpent: existing.coinsSpent,
        unlockedWith: existing.method,
        freeAt: null,
        wallet: walletView(wallet),
      };
    }

    if (chapter.story.authorId === auth.id) {
      const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: auth.id } });
      return { unlocked: true, coinsSpent: 0, unlockedWith: null, freeAt: null, wallet: walletView(wallet) };
    }

    const price = chapter.coinPrice;
    try {
      // A second tap on the same chapter lands while the first transaction still
      // holds SQLite's write lock; retrying the transient failure keeps it a
      // no-op instead of a 500.
      const wallet = await withDbRetry(() => prisma.$transaction(async (tx) => {
        const existingUnlock = await tx.unlock.findUnique({
          where: { userId_chapterId: { userId: auth.id, chapterId: id } },
        });
        if (existingUnlock) {
          return tx.wallet.findUniqueOrThrow({ where: { userId: auth.id } });
        }

        await debitCoins(tx, {
          userId: auth.id,
          amount: price,
          type: 'UNLOCK',
          reference: id,
          idempotencyKey: `unlock:${auth.id}:${id}`,
        });

        await tx.unlock.create({
          data: { userId: auth.id, chapterId: id, coinsSpent: price, method: 'COINS' },
        });
        await recordAuthorEarning(tx, {
          authorId: chapter.story.authorId,
          source: 'UNLOCK',
          grossCoins: price,
          referenceId: id,
          storyId: chapter.storyId,
          chapterId: id,
        });
        return tx.wallet.findUniqueOrThrow({ where: { userId: auth.id } });
      }));

      void notify({
        userId: auth.id,
        type: 'PREMIUM_UNLOCK',
        titleKey: 'notifPremiumUnlockTitle',
        bodyKey: 'notifPremiumUnlockBody',
        bodyParams: {
          chapter: chapter.title || `#${chapter.index}`,
          coins: price,
        },
        href: `/story/${chapter.story.slug}`,
      });

      return {
        unlocked: true,
        coinsSpent: price,
        unlockedWith: 'COINS',
        freeAt: null,
        wallet: walletView(wallet),
      };
    } catch (error) {
      // Two taps racing each other: the unique unlock row wins, the second is a no-op.
      if (isUniqueViolation(error)) {
        const won = await prisma.unlock.findUnique({
          where: { userId_chapterId: { userId: auth.id, chapterId: id } },
        });
        if (!won) throw conflict('unlock_conflict', 'Unlock could not be completed. Try again.');
        const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: auth.id } });
        return {
          unlocked: true,
          coinsSpent: won.coinsSpent,
          unlockedWith: won.method,
          freeAt: null,
          wallet: walletView(wallet),
        };
      }
      if (isTransientDbError(error)) {
        throw serviceUnavailable('db_busy', 'The wallet is busy right now. Try again in a moment.');
      }
      throw error;
    }
  });

  /**
   * Rewarded-ad unlock. The client plays an ad, then calls this; the server
   * records the impression and grants access. There is no ad network callback
   * to verify against, so a daily cap keeps the loop from being free money.
   */
  app.post('/chapters/:id/unlock/ad', async (req) => {
    const auth = await app.authenticate(req);
    const { id } = req.params as { id: string };

    const chapter = await prisma.chapter.findUnique({
      where: { id },
      include: {
        story: {
          select: {
            authorId: true,
            adsEnabled: true,
            rewardedAdsEnabled: true,
          },
        },
      },
    });
    if (!chapter || chapter.status !== 'PUBLISHED') throw notFound('Chapter not found');
    if (!chapter.isPremium || isFreeTierChapter(chapter.index)) {
      throw conflict('chapter_is_free', 'This chapter is already free');
    }

    if (await hasWriterBatch(chapter.story.authorId)) {
      throw forbidden(
        'This writer holds the Qisso lekhak batch. Their chapters open with coins or the free wait.',
        'ad_unlock_disabled',
      );
    }

    if (!chapter.story.adsEnabled || !chapter.story.rewardedAdsEnabled) {
      throw forbidden(
        'The writer turned off rewarded unlocks for this story.',
        'ad_unlock_disabled',
      );
    }

    const adSettings = await loadAdSettings();
    const rewardedRules = await prisma.adPlacement.findUnique({ where: { key: 'rewarded' } });
    if (!rewardedRules?.enabled) {
      throw forbidden('Rewarded ads are switched off right now.', 'ad_unlock_disabled');
    }

    const existing = await prisma.unlock.findUnique({
      where: { userId_chapterId: { userId: auth.id, chapterId: id } },
    });

    if (!existing) {
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const claimsToday = await prisma.adRewardClaim.count({
        where: { userId: auth.id, createdAt: { gte: since } },
      });
      if (claimsToday >= adSettings.rewardedPerDay) {
        throw tooManyRequests('Daily ad unlocks are used up. Try again in 24 hours.');
      }

      try {
        await prisma.$transaction([
          prisma.adImpression.create({
            data: {
              placement: 'rewarded',
              format: 'rewarded',
              storyId: chapter.storyId,
              chapterId: chapter.id,
              userId: auth.id,
            },
          }),
          prisma.adRewardClaim.create({
            data: {
              userId: auth.id,
              storyId: chapter.storyId,
              chapterId: chapter.id,
              // The client reports completion; there is no provider callback yet,
              // so the daily cap is the guard rail.
              verified: false,
            },
          }),
          prisma.unlock.create({
            data: { userId: auth.id, chapterId: id, coinsSpent: 0, method: 'AD' },
          }),
        ]);
      } catch (error) {
        // Two taps racing each other: the first unlock row wins.
        if (!isUniqueViolation(error)) throw error;
      }
    }

    const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: auth.id } });
    return {
      unlocked: true,
      coinsSpent: existing?.coinsSpent ?? 0,
      unlockedWith: existing?.method ?? 'AD',
      freeAt: null,
      wallet: walletView(wallet),
    };
  });
}

function walletView(wallet: {
  coinBalance: number;
  lifetimePurchased: number;
  lifetimeSpent: number;
  lifetimeEarned: number;
}) {
  return {
    coinBalance: wallet.coinBalance,
    lifetimePurchased: wallet.lifetimePurchased,
    lifetimeSpent: wallet.lifetimeSpent,
    lifetimeEarned: wallet.lifetimeEarned,
    pendingPayoutCoins: 0,
  };
}

/** A chapter only its author (or staff) may touch. */
async function requireOwnedChapter(app: FastifyInstance, req: FastifyRequest, id: string) {
  const auth = await app.authenticate(req);
  const chapter = await prisma.chapter.findUnique({
    where: { id },
    include: { story: { select: { id: true, slug: true, title: true, authorId: true } } },
  });
  if (!chapter) throw notFound('Chapter not found');
  if (chapter.story.authorId !== auth.id && !hasRole(auth.role, ['ADMIN'])) throw forbidden();
  return chapter;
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

export function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: string }).code === 'P2002'
  );
}

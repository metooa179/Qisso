import type { FastifyInstance } from 'fastify';
import { createChapterSchema, hasRole, updateChapterSchema } from '@qisso/shared';
import { decrypt, encrypt } from '../lib/crypto.js';
import { loadUserFromRequest } from '../lib/auth.js';
import { prisma } from '../lib/db.js';
import {
  conflict,
  forbidden,
  notFound,
  paymentRequired,
  serviceUnavailable,
  tooManyRequests,
} from '../lib/errors.js';
import { isTransientDbError, withDbRetry } from '../lib/retry.js';
import { parse, wordCount } from '../lib/http.js';
import { refreshStoryCounters } from '../services/stories.js';
import { recordAuthorEarning } from '../services/coins.js';
import { isFreeTierChapter, resolveChapterAccess } from '../services/chapterAccess.js';
import { hasWriterBatch } from '../services/writerBadge.js';
import { loadAdSettings } from '../services/ads.js';
import { copyAllowedFor, feedbackCountsFor, offlineAllowedFor } from './reading.js';

export async function chapterRoutes(app: FastifyInstance): Promise<void> {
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
    const now = new Date();

    const chapter = await prisma.chapter.create({
      data: {
        storyId,
        index,
        title: input.title,
        body: isPremium ? null : input.body,
        isPremium,
        coinPrice: isPremium ? input.coinPrice : 0,
        wordCount: wordCount(input.body),
        status: input.publish ? 'PUBLISHED' : 'DRAFT',
        publishedAt: input.publish ? now : null,
        ...(isPremium
          ? { premiumBody: { create: encrypt(input.body) } }
          : {}),
      },
    });

    if (input.publish) {
      await refreshStoryCounters(storyId);
      if (!story.publishedAt) {
        await prisma.story.update({ where: { id: storyId }, data: { publishedAt: now } });
      }
    }

    reply.code(201);
    return {
      id: chapter.id,
      index: chapter.index,
      isPremium: chapter.isPremium,
      coinPrice: chapter.coinPrice,
      status: chapter.status,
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
    const bodyChanged = input.body !== undefined;
    const encrypted = bodyChanged && isPremium ? encrypt(input.body!) : null;

    const updated = await prisma.$transaction(async (tx) => {
      const result = await tx.chapter.update({
        where: { id },
        data: {
          ...(input.title ? { title: input.title } : {}),
          coinPrice: isPremium ? nextPrice : 0,
          isPremium,
          ...(bodyChanged
            ? {
                body: isPremium ? null : input.body,
                wordCount: wordCount(input.body!),
                ...(encrypted
                  ? { premiumBody: { upsert: { create: encrypted, update: encrypted } } }
                  : {}),
              }
            : {}),
        },
      });
      if (bodyChanged && !isPremium) {
        await tx.premiumBody.deleteMany({ where: { chapterId: id } });
      }
      return result;
    });

    if (chapter.status === 'PUBLISHED') await refreshStoryCounters(chapter.storyId);
    return { id: updated.id, index: updated.index, isPremium: updated.isPremium, coinPrice: updated.coinPrice };
  });

  app.post('/chapters/:id/publish', async (req) => {
    const auth = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const chapter = await prisma.chapter.findUnique({
      where: { id },
      include: { story: { select: { authorId: true } } },
    });
    if (!chapter) throw notFound('Chapter not found');
    if (chapter.story.authorId !== auth.id && !hasRole(auth.role, ['ADMIN'])) throw forbidden();

    const updated = await prisma.chapter.update({
      where: { id },
      data: { status: 'PUBLISHED', publishedAt: chapter.publishedAt ?? new Date() },
    });
    await refreshStoryCounters(chapter.storyId);
    return { id: updated.id, status: updated.status };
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

    const body = unlocked
      ? (chapter.isPremium && chapter.premiumBody ? decrypt(chapter.premiumBody) : (chapter.body ?? ''))
      : '';

    return {
      id: chapter.id,
      storyId,
      index: chapter.index,
      title: chapter.title,
      body,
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
      include: { story: { select: { authorId: true } } },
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
        const debit = await tx.wallet.updateMany({
          where: { userId: auth.id, coinBalance: { gte: price } },
          data: { coinBalance: { decrement: price }, lifetimeSpent: { increment: price } },
        });
        if (debit.count === 0) {
          throw paymentRequired(
            'insufficient_coins',
            `This chapter costs ${price} coins. Top up to continue.`,
          );
        }

        const updatedWallet = await tx.wallet.findUniqueOrThrow({ where: { userId: auth.id } });
        await tx.unlock.create({
          data: { userId: auth.id, chapterId: id, coinsSpent: price, method: 'COINS' },
        });
        await tx.coinTransaction.create({
          data: {
            userId: auth.id,
            delta: -price,
            type: 'UNLOCK',
            balanceAfter: updatedWallet.coinBalance,
            reference: id,
            idempotencyKey: `unlock:${auth.id}:${id}`,
          },
        });
        await recordAuthorEarning(tx, {
          authorId: chapter.story.authorId,
          source: 'UNLOCK',
          grossCoins: price,
          referenceId: id,
        });
        return updatedWallet;
      }));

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

export function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: string }).code === 'P2002'
  );
}

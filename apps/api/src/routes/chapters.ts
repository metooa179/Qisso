import type { FastifyInstance } from 'fastify';
import { createChapterSchema, updateChapterSchema } from '@katha/shared';
import { decrypt, encrypt } from '../lib/crypto.js';
import { loadUserFromRequest } from '../lib/auth.js';
import { prisma } from '../lib/db.js';
import { conflict, forbidden, notFound, paymentRequired } from '../lib/errors.js';
import { parse, wordCount } from '../lib/http.js';
import { refreshStoryCounters } from '../services/stories.js';
import { recordAuthorEarning } from '../services/coins.js';

export async function chapterRoutes(app: FastifyInstance): Promise<void> {
  app.post('/stories/:storyId/chapters', async (req, reply) => {
    const auth = await app.requireRole(req, ['WRITER', 'ADMIN']);
    const { storyId } = req.params as { storyId: string };
    const input = parse(createChapterSchema, req.body);

    const story = await prisma.story.findUnique({ where: { id: storyId } });
    if (!story) throw notFound('Story not found');
    if (story.authorId !== auth.id && auth.role !== 'ADMIN') throw forbidden();

    const last = await prisma.chapter.findFirst({
      where: { storyId },
      orderBy: { index: 'desc' },
      select: { index: true },
    });
    const isPremium = input.coinPrice > 0;
    const now = new Date();

    const chapter = await prisma.chapter.create({
      data: {
        storyId,
        index: (last?.index ?? 0) + 1,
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
    const auth = await app.requireRole(req, ['WRITER', 'ADMIN']);
    const { id } = req.params as { id: string };
    const input = parse(updateChapterSchema, req.body);

    const chapter = await prisma.chapter.findUnique({
      where: { id },
      include: { story: { select: { authorId: true } } },
    });
    if (!chapter) throw notFound('Chapter not found');
    if (chapter.story.authorId !== auth.id && auth.role !== 'ADMIN') throw forbidden();

    const nextPrice = input.coinPrice ?? chapter.coinPrice;
    const isPremium = nextPrice > 0;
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
    const auth = await app.requireRole(req, ['WRITER', 'ADMIN']);
    const { id } = req.params as { id: string };
    const chapter = await prisma.chapter.findUnique({
      where: { id },
      include: { story: { select: { authorId: true } } },
    });
    if (!chapter) throw notFound('Chapter not found');
    if (chapter.story.authorId !== auth.id && auth.role !== 'ADMIN') throw forbidden();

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
            author: { select: { id: true, displayName: true, avatarUrl: true, verified: true, verifiedTier: true } },
          },
        },
        premiumBody: true,
      },
    });
    if (!chapter || chapter.status !== 'PUBLISHED') throw notFound('Chapter not found');

    const isAuthor = viewer?.id === chapter.story.authorId;
    const isAdmin = viewer?.role === 'ADMIN';
    const unlock = viewer
      ? await prisma.unlock.findUnique({
          where: { userId_chapterId: { userId: viewer.id, chapterId: chapter.id } },
        })
      : null;

    const unlocked = !chapter.isPremium || isAuthor || isAdmin || Boolean(unlock);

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
      await prisma.story.update({ where: { id: storyId }, data: { readCount: { increment: 1 } } });
    }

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
      nextChapterIndex: neighbours[position + 1]?.index ?? null,
      previousChapterIndex: neighbours[position - 1]?.index ?? null,
      storySlug: chapter.story.slug,
      storyTitle: chapter.story.title,
      author: chapter.story.author,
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
    if (!chapter.isPremium) throw conflict('chapter_is_free', 'This chapter is already free');

    const existing = await prisma.unlock.findUnique({
      where: { userId_chapterId: { userId: auth.id, chapterId: id } },
    });
    if (existing) {
      const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: auth.id } });
      return { unlocked: true, coinsSpent: existing.coinsSpent, wallet: walletView(wallet) };
    }

    if (chapter.story.authorId === auth.id) {
      const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: auth.id } });
      return { unlocked: true, coinsSpent: 0, wallet: walletView(wallet) };
    }

    const price = chapter.coinPrice;
    try {
      const wallet = await prisma.$transaction(async (tx) => {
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
        await tx.unlock.create({ data: { userId: auth.id, chapterId: id, coinsSpent: price } });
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
      });

      return { unlocked: true, coinsSpent: price, wallet: walletView(wallet) };
    } catch (error) {
      // Two taps racing each other: the unique unlock row wins, the second is a no-op.
      if (isUniqueViolation(error)) {
        const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: auth.id } });
        return { unlocked: true, coinsSpent: price, wallet: walletView(wallet) };
      }
      throw error;
    }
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

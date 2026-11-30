import type { FastifyInstance } from 'fastify';
import { ECONOMY, commentSchema, findGiftSticker, giftSchema, ratingSchema } from '@qisso/shared';
import { prisma } from '../lib/db.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { encodeCursor, parse } from '../lib/http.js';
import { toStorySummary, ratingAverage } from '../lib/serialize.js';
import { debitCoins, recordAuthorEarning } from '../services/coins.js';
import { storyInclude } from '../services/stories.js';

const commentAuthor = { id: true, displayName: true, avatarUrl: true } as const;

export async function engagementRoutes(app: FastifyInstance): Promise<void> {
  app.post('/stories/:id/like', async (req) => {
    const auth = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const story = await prisma.story.findUnique({ where: { id }, select: { id: true } });
    if (!story) throw notFound('Story not found');

    const existing = await prisma.like.findUnique({
      where: { userId_storyId: { userId: auth.id, storyId: id } },
    });

    if (existing) {
      await prisma.$transaction([
        prisma.like.delete({ where: { id: existing.id } }),
        prisma.story.update({ where: { id }, data: { likeCount: { decrement: 1 } } }),
      ]);
    } else {
      await prisma.$transaction([
        prisma.like.create({ data: { userId: auth.id, storyId: id } }),
        prisma.story.update({ where: { id }, data: { likeCount: { increment: 1 } } }),
      ]);
    }

    const updated = await prisma.story.findUniqueOrThrow({
      where: { id },
      select: { likeCount: true },
    });
    return { liked: !existing, likeCount: updated.likeCount };
  });

  app.post('/stories/:id/rating', async (req) => {
    const auth = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const { stars } = parse(ratingSchema, req.body);

    const story = await prisma.story.findUnique({ where: { id } });
    if (!story) throw notFound('Story not found');

    const previous = await prisma.rating.findUnique({
      where: { userId_storyId: { userId: auth.id, storyId: id } },
    });

    await prisma.$transaction(async (tx) => {
      if (previous) {
        await tx.rating.update({
          where: { id: previous.id },
          data: { stars },
        });
        await tx.story.update({
          where: { id },
          data: { ratingSum: { increment: stars - previous.stars } },
        });
      } else {
        await tx.rating.create({ data: { userId: auth.id, storyId: id, stars } });
        await tx.story.update({
          where: { id },
          data: { ratingSum: { increment: stars }, ratingCount: { increment: 1 } },
        });
      }
    });

    const updated = await prisma.story.findUniqueOrThrow({ where: { id } });
    return {
      myRating: stars,
      ratingAverage: ratingAverage(updated),
      ratingCount: updated.ratingCount,
    };
  });

  app.get('/stories/:id/comments', async (req) => {
    const { id } = req.params as { id: string };
    const query = req.query as { cursor?: string; limit?: string };
    const limit = Math.min(Number(query.limit ?? 20) || 20, 50);
    const offset = query.cursor ? Number(Buffer.from(query.cursor, 'base64url').toString()) || 0 : 0;

    const rows = await prisma.comment.findMany({
      where: { storyId: id, deletedAt: null },
      include: { user: { select: commentAuthor } },
      orderBy: { createdAt: 'desc' },
      skip: offset,
      take: limit + 1,
    });

    return {
      items: rows.slice(0, limit).map((c) => ({
        id: c.id,
        body: c.body,
        createdAt: c.createdAt.toISOString(),
        author: c.user,
      })),
      nextCursor: rows.length > limit ? encodeCursor(offset + limit) : null,
    };
  });

  app.post('/stories/:id/comments', async (req, reply) => {
    const auth = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const { body } = parse(commentSchema, req.body);

    const story = await prisma.story.findUnique({ where: { id }, select: { id: true } });
    if (!story) throw notFound('Story not found');

    const comment = await prisma.$transaction(async (tx) => {
      const created = await tx.comment.create({
        data: { userId: auth.id, storyId: id, body },
        include: { user: { select: commentAuthor } },
      });
      await tx.story.update({ where: { id }, data: { commentCount: { increment: 1 } } });
      return created;
    });

    reply.code(201);
    return {
      id: comment.id,
      body: comment.body,
      createdAt: comment.createdAt.toISOString(),
      author: comment.user,
    };
  });

  app.post('/stories/:id/gift', async (req) => {
    const auth = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const input = parse(giftSchema, req.body);

    const sticker = input.giftId ? findGiftSticker(input.giftId) : undefined;
    if (input.giftId && !sticker) throw badRequest('unknown_gift', 'Unknown sticker');
    const coins = sticker?.coins ?? input.coins;
    if (!coins) throw badRequest('gift_required', 'giftId or coins is required');
    if (coins > ECONOMY.maxGiftCoins) {
      throw badRequest('gift_too_large', 'A single gift can be up to ₹' + ECONOMY.maxGiftCoins);
    }

    const story = await prisma.story.findUnique({ where: { id }, include: storyInclude });
    if (!story) throw notFound('Story not found');
    if (story.authorId === auth.id) throw conflict('self_gift', 'You cannot gift your own story');

    const wallet = await prisma.$transaction(async (tx) => {
      await debitCoins(tx, {
        userId: auth.id,
        amount: coins,
        type: 'GIFT',
        reference: id,
        idempotencyKey: `gift:${auth.id}:${id}:${Date.now()}`,
      });
      await tx.gift.create({
        data: {
          fromUserId: auth.id,
          storyId: id,
          authorId: story.authorId,
          coins,
          giftId: sticker?.id ?? null,
          label: sticker?.label ?? null,
          art: sticker?.art ?? null,
          message: input.message ?? null,
        },
      });
      await recordAuthorEarning(tx, {
        authorId: story.authorId,
        source: 'GIFT',
        grossCoins: coins,
        referenceId: id,
      });
      return tx.wallet.findUniqueOrThrow({ where: { userId: auth.id } });
    });

    return {
      wallet: {
        coinBalance: wallet.coinBalance,
        lifetimePurchased: wallet.lifetimePurchased,
        lifetimeSpent: wallet.lifetimeSpent,
        lifetimeEarned: wallet.lifetimeEarned,
        pendingPayoutCoins: 0,
      },
    };
  });

  /** Supporters wall: who sent which sticker, newest first. */
  app.get('/stories/:id/gifters', async (req) => {
    await app.authenticate(req);
    const { id } = req.params as { id: string };
    const gifts = await prisma.gift.findMany({
      where: { storyId: id },
      orderBy: { createdAt: 'desc' },
      take: 30,
      include: {
        fromUser: { select: { id: true, displayName: true, avatarUrl: true } },
      },
    });

    return gifts.map((gift) => ({
      id: gift.id,
      coins: gift.coins,
      giftId: gift.giftId,
      label: gift.label,
      art: gift.art,
      message: gift.message,
      createdAt: gift.createdAt.toISOString(),
      supporter: {
        id: gift.fromUser.id,
        displayName: gift.fromUser.displayName,
        avatarUrl: gift.fromUser.avatarUrl,
      },
    }));
  });

  app.post('/stories/:id/progress', async (req) => {
    const auth = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const { chapterId, percent } = req.body as { chapterId?: string; percent?: number };
    if (!chapterId) throw badRequest('chapter_required', 'chapterId is required');
    const safePercent = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));

    const chapter = await prisma.chapter.findFirst({
      where: { id: chapterId, storyId: id, status: 'PUBLISHED' },
    });
    if (!chapter) throw notFound('Chapter not found');

    await prisma.$transaction([
      prisma.readProgress.upsert({
        where: { userId_storyId: { userId: auth.id, storyId: id } },
        create: { userId: auth.id, storyId: id, chapterId, percent: safePercent },
        update: { chapterId, percent: safePercent },
      }),
      // The history keeps a per-chapter percentage, so a chapter reopened later
      // shows how far it was read rather than just that it was opened.
      prisma.readingHistory.upsert({
        where: { userId_chapterId: { userId: auth.id, chapterId } },
        create: { userId: auth.id, storyId: id, chapterId, percent: safePercent },
        update: { percent: safePercent, readAt: new Date() },
      }),
    ]);
    return { saved: true, percent: safePercent };
  });

  app.get('/me/library', async (req) => {
    const auth = await app.authenticate(req);
    const rows = await prisma.readProgress.findMany({
      where: { userId: auth.id },
      include: {
        story: { include: storyInclude },
        chapter: { select: { index: true, title: true } },
      },
      orderBy: { updatedAt: 'desc' },
      take: 50,
    });

    return rows.map((row) => ({
      ...toStorySummary(row.story),
      lastChapter: { index: row.chapter.index, title: row.chapter.title },
      lastReadAt: row.updatedAt.toISOString(),
    }));
  });

  app.get('/me/unlocks', async (req) => {
    const auth = await app.authenticate(req);
    const rows = await prisma.unlock.findMany({
      where: { userId: auth.id },
      include: {
        chapter: {
          select: { id: true, index: true, title: true, story: { include: storyInclude } },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return rows.map((row) => ({
      chapterId: row.chapterId,
      chapterIndex: row.chapter.index,
      chapterTitle: row.chapter.title,
      coinsSpent: row.coinsSpent,
      unlockedAt: row.createdAt.toISOString(),
      story: toStorySummary(row.chapter.story),
    }));
  });
}

import type { FastifyInstance } from 'fastify';
import { ECONOMY, commentSchema, findGiftSticker, giftSchema, ratingSchema } from '@qisso/shared';
import { prisma } from '../lib/db.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { encodeCursor, parse } from '../lib/http.js';
import { toStorySummary, toWalletView, ratingAverage } from '../lib/serialize.js';
import { debitCoins, recordAuthorEarning } from '../services/coins.js';
import { libraryViews } from '../services/library.js';
import { notify } from '../services/notify.js';
import { storyInclude } from '../services/stories.js';

const commentAuthor = { id: true, displayName: true, avatarUrl: true } as const;

/** Reply targets are looked up in one query so a page of comments stays two round trips. */
async function parentNames(parentIds: (string | null)[]): Promise<Map<string, string>> {
  const ids = parentIds.filter((id): id is string => Boolean(id));
  if (ids.length === 0) return new Map();
  const rows = await prisma.comment.findMany({
    where: { id: { in: ids } },
    select: { id: true, user: { select: { displayName: true } } },
  });
  return new Map(rows.map((row) => [row.id, row.user.displayName]));
}

export async function engagementRoutes(app: FastifyInstance): Promise<void> {
  app.post('/stories/:id/like', async (req) => {
    const auth = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const story = await prisma.story.findUnique({
      where: { id },
      select: { id: true, authorId: true, slug: true, title: true },
    });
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
    // A withdrawn like is not news; only the tap that adds one rings the bell.
    if (!existing && story.authorId !== auth.id) {
      void notify({
        userId: story.authorId,
        type: 'STORY_LIKE',
        titleKey: 'notifStoryLike',
        params: { name: auth.displayName },
        body: story.title,
        href: `/story/${story.slug}`,
      });
    }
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

    const parents = await parentNames(rows.map((row) => row.parentId));
    return {
      items: rows.slice(0, limit).map((c) => ({
        id: c.id,
        body: c.body,
        createdAt: c.createdAt.toISOString(),
        parentId: c.parentId ?? null,
        replyTo: c.parentId ? (parents.get(c.parentId) ?? null) : null,
        author: c.user,
      })),
      nextCursor: rows.length > limit ? encodeCursor(offset + limit) : null,
    };
  });

  app.post('/stories/:id/comments', async (req, reply) => {
    const auth = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const { body, parentId } = parse(commentSchema, req.body);

    const story = await prisma.story.findUnique({
      where: { id },
      select: { id: true, authorId: true, slug: true, title: true },
    });
    if (!story) throw notFound('Story not found');

    // A reply answers a live comment on this story; a stale id becomes a new thread
    // rather than a notification to somebody the reader did not mean to ping.
    const parent = parentId
      ? await prisma.comment.findFirst({
          where: { id: parentId, storyId: id, deletedAt: null },
          select: { id: true, userId: true, user: { select: { displayName: true } } },
        })
      : null;

    const comment = await prisma.$transaction(async (tx) => {
      const created = await tx.comment.create({
        data: { userId: auth.id, storyId: id, body, parentId: parent?.id ?? null },
        include: { user: { select: commentAuthor } },
      });
      await tx.story.update({ where: { id }, data: { commentCount: { increment: 1 } } });
      return created;
    });

    if (parent && parent.userId !== auth.id) {
      void notify({
        userId: parent.userId,
        type: 'COMMENT_REPLY',
        titleKey: 'notifCommentReply',
        params: { name: auth.displayName },
        body: body.slice(0, 80),
        href: `/story/${story.slug}`,
      });
    } else if (!parent && story.authorId !== auth.id) {
      void notify({
        userId: story.authorId,
        type: 'STORY_COMMENT',
        titleKey: 'notifStoryComment',
        params: { name: auth.displayName },
        body: body.slice(0, 80),
        href: `/story/${story.slug}`,
      });
    }

    reply.code(201);
    return {
      id: comment.id,
      body: comment.body,
      createdAt: comment.createdAt.toISOString(),
      parentId: comment.parentId ?? null,
      replyTo: parent?.user.displayName ?? null,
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
      const spend = await debitCoins(tx, {
        userId: auth.id,
        amount: coins,
        type: 'GIFT',
        reference: id,
        idempotencyKey:
          input.idempotencyKey ?? `gift:${auth.id}:${id}:${sticker?.id ?? coins}:${Date.now()}`,
      });
      // A retried tap replays the same key: the coins moved once, so the gift row
      // and the author's cut must not be written a second time.
      if (!spend.applied) return tx.wallet.findUniqueOrThrow({ where: { userId: auth.id } });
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
        storyId: id,
      });
      return tx.wallet.findUniqueOrThrow({ where: { userId: auth.id } });
    });

    return { wallet: toWalletView(wallet, 0) };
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
    return libraryViews(auth.id);
  });

  /**
   * Off the continue-reading shelf only. The history row and the save stay, so a
   * reader who removes a story by mistake can still find it in both places.
   */
  app.delete('/me/library/:storyId', async (req) => {
    const auth = await app.authenticate(req);
    const { storyId } = req.params as { storyId: string };
    const existing = await prisma.readProgress.findUnique({
      where: { userId_storyId: { userId: auth.id, storyId } },
    });
    if (!existing) return { removed: false };
    await prisma.readProgress.delete({ where: { id: existing.id } });
    return { removed: true };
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

import type { FastifyInstance } from 'fastify';
import { ANALYTICS_LIMITS, ratingSchema } from '@qisso/shared';
import { prisma } from '../../lib/db.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { parse } from '../../lib/http.js';
import { ratingAverage } from '../../lib/serialize.js';


import { notify } from '../notifications/service.js';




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


  app.post('/stories/:id/progress', async (req) => {
    const auth = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const { chapterId, percent, seconds } = req.body as {
      chapterId?: string;
      percent?: number;
      /** Seconds since the reader's previous beat, for the §36 reading-time metric. */
      seconds?: number;
    };
    if (!chapterId) throw badRequest('chapter_required', 'chapterId is required');
    const safePercent = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
    // A tab left open overnight must not claim a night of reading, so one beat
    // is capped; the client resends the rest as it keeps reading.
    const safeSeconds = Math.max(
      0,
      Math.min(ANALYTICS_LIMITS.maxSecondsPerBeat, Math.round(Number(seconds) || 0)),
    );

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
        create: { userId: auth.id, storyId: id, chapterId, percent: safePercent, seconds: safeSeconds },
        update: {
          percent: safePercent,
          readAt: new Date(),
          ...(safeSeconds > 0 ? { seconds: { increment: safeSeconds } } : {}),
        },
      }),
    ]);
    return { saved: true, percent: safePercent };
  });
}

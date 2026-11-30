import type { FastifyInstance } from 'fastify';

import { commentSchema } from '@qisso/shared';
import { prisma } from '../../lib/db.js';
import { notFound } from '../../lib/errors.js';
import { encodeCursor, parse } from '../../lib/http.js';



import { notify } from '../notifications/service.js';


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

export async function commentRoutes(app: FastifyInstance): Promise<void> {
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
}

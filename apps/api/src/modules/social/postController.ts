import type { FastifyInstance } from 'fastify';
import { createPostSchema, hasRole, postCommentSchema } from '@qisso/shared';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../lib/db.js';
import { forbidden, notFound } from '../../lib/errors.js';
import { parse } from '../../lib/http.js';
import { canViewProfileContent } from '../profiles/follows.js';
import { notify } from '../notifications/service.js';

const postInclude = {
  author: {
    select: { id: true, displayName: true, avatarUrl: true, verified: true, verifiedTier: true },
  },
  comments: {
    where: { deletedAt: null },
    orderBy: { createdAt: 'asc' },
    take: 20,
    include: {
      user: {
        select: { id: true, displayName: true, avatarUrl: true, verifiedTier: true },
      },
    },
  },
} satisfies Prisma.PostInclude;

/** The parent's author name is resolved separately: a self-relation is not in the include. */
async function replyNames(parentIds: string[]): Promise<Map<string, string>> {
  const ids = parentIds.filter(Boolean);
  if (ids.length === 0) return new Map();
  const rows = await prisma.postComment.findMany({
    where: { id: { in: ids } },
    select: { id: true, user: { select: { displayName: true } } },
  });
  return new Map(rows.map((row) => [row.id, row.user.displayName]));
}

type PostWithRelations = Prisma.PostGetPayload<{ include: typeof postInclude }>;

function toPostView(
  post: PostWithRelations,
  viewerId: string | null,
  likedIds: Set<string>,
  parents: Map<string, string> = new Map(),
) {
  return {
    id: post.id,
    body: post.body,
    imageUrl: post.imageUrl,
    videoUrl: post.videoUrl,
    likeCount: post.likeCount,
    commentCount: post.commentCount,
    likedByMe: likedIds.has(post.id),
    createdAt: post.createdAt.toISOString(),
    author: {
      id: post.author.id,
      displayName: post.author.displayName,
      avatarUrl: post.author.avatarUrl,
      verified: post.author.verified,
      verifiedTier: (post.author.verifiedTier ?? null) as 'SILVER' | 'GOLD' | 'DIAMOND' | null,
    },
    comments: post.comments.map((comment) => ({
      id: comment.id,
      body: comment.body,
      createdAt: comment.createdAt.toISOString(),
      parentId: comment.parentId ?? null,
      replyTo: comment.parentId ? (parents.get(comment.parentId) ?? null) : null,
      author: {
        id: comment.user.id,
        displayName: comment.user.displayName,
        avatarUrl: comment.user.avatarUrl,
        verifiedTier: (comment.user.verifiedTier ?? null) as
          | 'SILVER'
          | 'GOLD'
          | 'DIAMOND'
          | null,
      },
    })),
  };
}

export async function postRoutes(app: FastifyInstance): Promise<void> {
  /** The feed is the one social surface a signed-out visitor may still read. */
  app.get('/posts', async (req) => {
    const viewer = await app.optionalUser(req);
    const query = req.query as { limit?: string; authorId?: string };
    const limit = Math.min(Number(query.limit ?? 20) || 20, 50);

    // A private profile's timeline is part of the shelf it keeps closed.
    if (query.authorId && query.authorId !== viewer?.id) {
      const author = await prisma.user.findUnique({
        where: { id: query.authorId },
        select: { id: true, role: true, profileVisibility: true },
      });
      if (author && !(await canViewProfileContent(viewer, author))) return [];
    }

    const posts = await prisma.post.findMany({
      where: { deletedAt: null, ...(query.authorId ? { authorId: query.authorId } : {}) },
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: postInclude,
    });

    const liked = viewer
      ? await prisma.postLike.findMany({
          where: { userId: viewer.id, postId: { in: posts.map((post) => post.id) } },
          select: { postId: true },
        })
      : [];

    const parents = await replyNames(
      posts.flatMap((post) => post.comments.map((comment) => comment.parentId ?? '')),
    );
    return posts.map((post) =>
      toPostView(post, viewer?.id ?? null, new Set(liked.map((row) => row.postId)), parents),
    );
  });

  app.post(
    '/posts',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const viewer = await app.authenticate(req);
      const input = parse(createPostSchema, req.body);

      const post = await prisma.post.create({
        data: {
          authorId: viewer.id,
          body: input.body,
          imageUrl: input.imageUrl ?? null,
          videoUrl: input.videoUrl ?? null,
        },
        include: postInclude,
      });

      reply.code(201);
      return toPostView(post, viewer.id, new Set());
    },
  );

  app.delete('/posts/:id', async (req) => {
    const viewer = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const post = await prisma.post.findUnique({ where: { id } });
    if (!post || post.deletedAt) throw notFound('Post not found');
    if (post.authorId !== viewer.id && !hasRole(viewer.role, ['ADMIN'])) {
      throw forbidden('You can only delete your own posts');
    }
    await prisma.post.update({ where: { id }, data: { deletedAt: new Date() } });
    return { id, deleted: true };
  });

  app.post('/posts/:id/like', async (req) => {
    const viewer = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const post = await prisma.post.findUnique({ where: { id } });
    if (!post || post.deletedAt) throw notFound('Post not found');

    const existing = await prisma.postLike.findUnique({
      where: { postId_userId: { postId: id, userId: viewer.id } },
    });

    if (existing) {
      await prisma.$transaction([
        prisma.postLike.delete({ where: { id: existing.id } }),
        prisma.post.update({ where: { id }, data: { likeCount: { decrement: 1 } } }),
      ]);
      return { liked: false, likeCount: Math.max(0, post.likeCount - 1) };
    }

    await prisma.$transaction([
      prisma.postLike.create({ data: { postId: id, userId: viewer.id } }),
      prisma.post.update({ where: { id }, data: { likeCount: { increment: 1 } } }),
    ]);
    if (post.authorId !== viewer.id) {
      void notify({
        userId: post.authorId,
        type: 'POST_LIKE',
        titleKey: 'notifPostLike',
        params: { name: viewer.displayName },
        body: post.body.slice(0, 80),
        href: '/feed',
      });
    }
    return { liked: true, likeCount: post.likeCount + 1 };
  });

  app.post('/posts/:id/comments', async (req, reply) => {
    const viewer = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const input = parse(postCommentSchema, req.body);
    const post = await prisma.post.findUnique({ where: { id } });
    if (!post || post.deletedAt) throw notFound('Post not found');

    // A reply must answer a comment on this same post; anything else is a new thread.
    const parent = input.parentId
      ? await prisma.postComment.findFirst({
          where: { id: input.parentId, postId: id, deletedAt: null },
          select: { id: true, userId: true, user: { select: { displayName: true } } },
        })
      : null;
    if (input.parentId && !parent) throw notFound('Comment not found');

    const comment = await prisma.postComment.create({
      data: { postId: id, userId: viewer.id, body: input.body, parentId: parent?.id ?? null },
      include: {
        user: { select: { id: true, displayName: true, avatarUrl: true, verifiedTier: true } },
      },
    });
    await prisma.post.update({ where: { id }, data: { commentCount: { increment: 1 } } });

    if (parent && parent.userId !== viewer.id) {
      void notify({
        userId: parent.userId,
        type: 'COMMENT_REPLY',
        titleKey: 'notifCommentReply',
        params: { name: viewer.displayName },
        body: input.body.slice(0, 80),
        href: '/feed',
      });
    } else if (!parent && post.authorId !== viewer.id) {
      void notify({
        userId: post.authorId,
        type: 'POST_COMMENT',
        titleKey: 'notifPostComment',
        params: { name: viewer.displayName },
        body: input.body.slice(0, 80),
        href: '/feed',
      });
    }

    reply.code(201);
    return {
      id: comment.id,
      body: comment.body,
      createdAt: comment.createdAt.toISOString(),
      parentId: comment.parentId ?? null,
      replyTo: parent?.user.displayName ?? null,
      author: {
        id: comment.user.id,
        displayName: comment.user.displayName,
        avatarUrl: comment.user.avatarUrl,
        verifiedTier: (comment.user.verifiedTier ?? null) as 'SILVER' | 'GOLD' | 'DIAMOND' | null,
      },
    };
  });
}

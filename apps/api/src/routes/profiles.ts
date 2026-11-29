import type { FastifyInstance } from 'fastify';
import type { Role } from '@qisso/shared';
import { STORY_READABLE_STATUS, followRequestActionSchema } from '@qisso/shared';
import type { Prisma } from '@prisma/client';
import { loadUserFromRequest } from '../lib/auth.js';
import { prisma } from '../lib/db.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { decodeCursor, encodeCursor, parse } from '../lib/http.js';
import { toStorySummary } from '../lib/serialize.js';
import {
  ACCEPTED,
  blockUser,
  canViewProfileContent,
  followerCountOf,
  isBlockedEitherWay,
  respondToFollowRequest,
  toggleFollow,
} from '../services/follows.js';
import { storyInclude } from '../services/stories.js';
import { writerBadgesFor } from '../services/writerBadge.js';

const PAGE_SIZE = 20;

/** Columns safe to hand another reader; phone, email and birth date stay home. */
const cardSelect = {
  id: true,
  displayName: true,
  username: true,
  bio: true,
  avatarUrl: true,
  coverUrl: true,
  country: true,
  verified: true,
  verifiedTier: true,
  role: true,
  contentLocale: true,
  profileVisibility: true,
  createdAt: true,
  deletedAt: true,
  deactivatedAt: true,
} as const;

function pageLimit(raw: unknown): number {
  const requested = Number.parseInt(String(raw ?? ''), 10);
  return Number.isFinite(requested) ? Math.min(Math.max(requested, 1), 50) : PAGE_SIZE;
}

async function targetUserOrThrow(id: string) {
  const user = await prisma.user.findUnique({ where: { id }, select: cardSelect });
  // A soft-deleted account keeps its row for the ledger; the profile is gone.
  // A deactivated one is only hidden until its owner signs in again.
  if (!user || user.deletedAt || user.deactivatedAt) throw notFound('User not found');
  return user;
}

/**
 * A block works both ways, and answering 404 rather than 403 keeps the fact of
 * the block out of the response.
 */
async function assertNotBlocked(viewerId: string | null, targetId: string): Promise<void> {
  if (!viewerId || viewerId === targetId) return;
  if (await isBlockedEitherWay(viewerId, targetId)) throw notFound('User not found');
}

/**
 * Follow edges are listed from whichever side the caller asked for, then the rows'
 * counters are fetched in two grouped queries instead of one per row.
 */
async function followList(
  side: 'followers' | 'following',
  targetId: string,
  viewerId: string | null,
  cursor: string | undefined,
  limit: number,
) {
  const offset = decodeCursor(cursor);
  const orderBy = [{ createdAt: 'desc' as const }, { id: 'desc' as const }];
  const page = { orderBy, skip: offset, take: limit + 1 };
  const rows =
    side === 'followers'
      ? (
          await prisma.follow.findMany({
            where: { followingId: targetId, ...ACCEPTED },
            select: { follower: { select: cardSelect } },
            ...page,
          })
        ).map((edge) => edge.follower)
      : (
          await prisma.follow.findMany({
            where: { followerId: targetId, ...ACCEPTED },
            select: { following: { select: cardSelect } },
            ...page,
          })
        ).map((edge) => edge.following);

  const people = rows.filter((person) => !person.deletedAt).slice(0, limit);
  const ids = people.map((person) => person.id);

  const [followerCounts, storyCounts, mine] = await Promise.all([
    prisma.follow.groupBy({
      by: ['followingId'],
      where: { followingId: { in: ids }, ...ACCEPTED },
      _count: { _all: true },
    }),
    prisma.story.groupBy({
      by: ['authorId'],
      where: { authorId: { in: ids }, status: { in: [...STORY_READABLE_STATUS] } },
      _count: { _all: true },
    }),
    viewerId
      ? prisma.follow.findMany({
          where: { followerId: viewerId, followingId: { in: ids }, ...ACCEPTED },
          select: { followingId: true },
        })
      : Promise.resolve([]),
  ]);

  const followers = new Map(followerCounts.map((row) => [row.followingId, row._count._all]));
  const stories = new Map(storyCounts.map((row) => [row.authorId, row._count._all]));
  const following = new Set(mine.map((row) => row.followingId));

  return {
    items: people.map((person) => ({
      id: person.id,
      displayName: person.displayName,
      username: person.username,
      avatarUrl: person.avatarUrl,
      verified: person.verified,
      verifiedTier: person.verifiedTier as 'SILVER' | 'GOLD' | 'DIAMOND' | null,
      role: person.role as Role,
      followerCount: followers.get(person.id) ?? 0,
      storyCount: stories.get(person.id) ?? 0,
      isFollowing: following.has(person.id),
      isSelf: viewerId === person.id,
    })),
    nextCursor: rows.length > limit ? encodeCursor(offset + limit) : null,
  };
}

/** Public profiles: any signed-in reader can look up any account and its edges. */
export async function profileRoutes(app: FastifyInstance): Promise<void> {
  app.get('/users/:id', async (req) => {
    const { id } = req.params as { id: string };
    const viewer = await loadUserFromRequest(req);
    await assertNotBlocked(viewer?.id ?? null, id);
    const target = await targetUserOrThrow(id);
    const storiesWhere: Prisma.StoryWhereInput = {
      authorId: id,
      status: { in: [...STORY_READABLE_STATUS] },
    };

    const [followerCount, followingCount, storyCount, postCount, reads, likes, edge, canView] =
      await Promise.all([
        followerCountOf(id),
        prisma.follow.count({ where: { followerId: id, ...ACCEPTED } }),
        prisma.story.count({ where: storiesWhere }),
        prisma.post.count({ where: { authorId: id, deletedAt: null } }),
        prisma.story.aggregate({ where: storiesWhere, _sum: { readCount: true } }),
        prisma.story.aggregate({ where: storiesWhere, _sum: { likeCount: true } }),
        viewer
          ? prisma.follow.findUnique({
              where: { followerId_followingId: { followerId: viewer.id, followingId: id } },
            })
          : Promise.resolve(null),
        canViewProfileContent(viewer, target),
      ]);

    return {
      id: target.id,
      displayName: target.displayName,
      username: target.username,
      bio: target.bio,
      avatarUrl: target.avatarUrl,
      coverUrl: target.coverUrl,
      country: target.country,
      verified: target.verified,
      verifiedTier: target.verifiedTier,
      role: target.role,
      contentLocale: target.contentLocale,
      profileVisibility: target.profileVisibility,
      joinedAt: target.createdAt.toISOString(),
      followerCount,
      followingCount,
      storyCount,
      postCount,
      totalReads: reads._sum.readCount ?? 0,
      totalLikes: likes._sum.likeCount ?? 0,
      writerBadge: (await writerBadgesFor([id])).get(id) ?? false,
      isFollowing: edge?.status === 'ACCEPTED',
      isRequested: edge?.status === 'PENDING',
      isBlocked: false,
      canViewContent: canView,
      isSelf: viewer?.id === id,
    };
  });

  app.get('/users/:id/followers', async (req) => {
    const { id } = req.params as { id: string };
    const viewer = await loadUserFromRequest(req);
    await assertNotBlocked(viewer?.id ?? null, id);
    const target = await targetUserOrThrow(id);
    // A private shelf is closed to everyone but its followers; an empty page
    // reads as "locked" once the client sees canViewContent: false.
    if (!(await canViewProfileContent(viewer, target))) {
      return { items: [], nextCursor: null };
    }
    const query = req.query as { cursor?: string; limit?: string };
    return followList('followers', id, viewer?.id ?? null, query.cursor, pageLimit(query.limit));
  });

  app.get('/users/:id/following', async (req) => {
    const { id } = req.params as { id: string };
    const viewer = await loadUserFromRequest(req);
    await assertNotBlocked(viewer?.id ?? null, id);
    const target = await targetUserOrThrow(id);
    if (!(await canViewProfileContent(viewer, target))) {
      return { items: [], nextCursor: null };
    }
    const query = req.query as { cursor?: string; limit?: string };
    return followList('following', id, viewer?.id ?? null, query.cursor, pageLimit(query.limit));
  });

  /** Published works only, newest first — the same catalogue the reader can open. */
  app.get('/users/:id/stories', async (req) => {
    const { id } = req.params as { id: string };
    const viewer = await loadUserFromRequest(req);
    await assertNotBlocked(viewer?.id ?? null, id);
    const target = await targetUserOrThrow(id);
    if (!(await canViewProfileContent(viewer, target))) {
      return { items: [], nextCursor: null };
    }
    const query = req.query as { cursor?: string; limit?: string };
    const offset = decodeCursor(query.cursor);
    const limit = pageLimit(query.limit);

    const rows = await prisma.story.findMany({
      where: { authorId: id, status: { in: [...STORY_READABLE_STATUS] } },
      include: storyInclude,
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      skip: offset,
      take: limit + 1,
    });
    const page = rows.slice(0, limit);
    const badges = await writerBadgesFor([id]);
    return {
      items: page.map((row) =>
        toStorySummary({ ...row, authorWriterBadge: badges.get(row.authorId) ?? false }),
      ),
      nextCursor: rows.length > limit ? encodeCursor(offset + limit) : null,
    };
  });

  /** Follow, unfollow, or ask — one button, and the server decides which it is. */
  app.post('/users/:id/follow', async (req) => {
    const viewer = await app.authenticate(req);
    const { id } = req.params as { id: string };
    if (id === viewer.id) throw conflict('self_follow', 'You cannot follow yourself');
    await assertNotBlocked(viewer.id, id);
    const target = await targetUserOrThrow(id);
    return toggleFollow(viewer, target);
  });

  app.post('/users/:id/block', async (req) => {
    const viewer = await app.authenticate(req);
    const { id } = req.params as { id: string };
    if (id === viewer.id) throw badRequest('self_block', 'You cannot block yourself');
    await targetUserOrThrow(id);
    await blockUser(viewer.id, id);
    return { blocked: true };
  });

  app.delete('/users/:id/block', async (req) => {
    const viewer = await app.authenticate(req);
    const { id } = req.params as { id: string };
    await prisma.block.deleteMany({ where: { blockerId: viewer.id, blockedId: id } });
    return { blocked: false };
  });

  /** Settings list, newest first, so an old block can be found and undone. */
  app.get('/me/blocks', async (req) => {
    const viewer = await app.authenticate(req);
    const rows = await prisma.block.findMany({
      where: { blockerId: viewer.id },
      orderBy: { createdAt: 'desc' },
      include: {
        blocked: { select: { id: true, displayName: true, username: true, avatarUrl: true } },
      },
    });
    return {
      items: rows.map((row) => ({
        id: row.blocked.id,
        displayName: row.blocked.displayName,
        username: row.blocked.username,
        avatarUrl: row.blocked.avatarUrl,
        blockedAt: row.createdAt.toISOString(),
      })),
    };
  });

  /** Requests waiting on a private profile the caller owns. */
  app.get('/me/follow-requests', async (req) => {
    const viewer = await app.authenticate(req);
    const rows = await prisma.follow.findMany({
      where: { followingId: viewer.id, status: 'PENDING' },
      orderBy: { createdAt: 'desc' },
      include: {
        follower: {
          select: {
            id: true,
            displayName: true,
            username: true,
            avatarUrl: true,
            verified: true,
            verifiedTier: true,
          },
        },
      },
    });
    return {
      items: rows.map((row) => ({
        id: row.follower.id,
        displayName: row.follower.displayName,
        username: row.follower.username,
        avatarUrl: row.follower.avatarUrl,
        verified: row.follower.verified,
        verifiedTier: row.follower.verifiedTier,
        requestedAt: row.createdAt.toISOString(),
      })),
    };
  });

  app.post('/me/follow-requests/:userId', async (req) => {
    const viewer = await app.authenticate(req);
    const { userId } = req.params as { userId: string };
    const input = parse(followRequestActionSchema, req.body);
    const status = await respondToFollowRequest(viewer.id, userId, input.action);
    return { status };
  });
}

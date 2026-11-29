import type { FastifyInstance } from 'fastify';
import type { Role } from '@qisso/shared';
import type { Prisma } from '@prisma/client';
import { loadUserFromRequest } from '../lib/auth.js';
import { prisma } from '../lib/db.js';
import { notFound } from '../lib/errors.js';
import { decodeCursor, encodeCursor } from '../lib/http.js';
import { toStorySummary } from '../lib/serialize.js';
import { storyInclude } from '../services/stories.js';
import { writerBadgesFor } from '../services/writerBadge.js';

const PAGE_SIZE = 20;

/** Columns safe to hand another reader; phone, email and birth date stay home. */
const cardSelect = {
  id: true,
  displayName: true,
  avatarUrl: true,
  verified: true,
  verifiedTier: true,
  role: true,
  contentLocale: true,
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
            where: { followingId: targetId },
            select: { follower: { select: cardSelect } },
            ...page,
          })
        ).map((edge) => edge.follower)
      : (
          await prisma.follow.findMany({
            where: { followerId: targetId },
            select: { following: { select: cardSelect } },
            ...page,
          })
        ).map((edge) => edge.following);

  const people = rows.filter((person) => !person.deletedAt).slice(0, limit);
  const ids = people.map((person) => person.id);

  const [followerCounts, storyCounts, mine] = await Promise.all([
    prisma.follow.groupBy({
      by: ['followingId'],
      where: { followingId: { in: ids } },
      _count: { _all: true },
    }),
    prisma.story.groupBy({
      by: ['authorId'],
      where: { authorId: { in: ids }, status: 'PUBLISHED' },
      _count: { _all: true },
    }),
    viewerId
      ? prisma.follow.findMany({
          where: { followerId: viewerId, followingId: { in: ids } },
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
    const target = await targetUserOrThrow(id);
    const storiesWhere: Prisma.StoryWhereInput = { authorId: id, status: 'PUBLISHED' };

    const [followerCount, followingCount, storyCount, reads, edge] = await Promise.all([
      prisma.follow.count({ where: { followingId: id } }),
      prisma.follow.count({ where: { followerId: id } }),
      prisma.story.count({ where: storiesWhere }),
      prisma.story.aggregate({ where: storiesWhere, _sum: { readCount: true } }),
      viewer
        ? prisma.follow.findUnique({
            where: { followerId_followingId: { followerId: viewer.id, followingId: id } },
          })
        : Promise.resolve(null),
    ]);

    return {
      id: target.id,
      displayName: target.displayName,
      avatarUrl: target.avatarUrl,
      verified: target.verified,
      verifiedTier: target.verifiedTier,
      role: target.role,
      contentLocale: target.contentLocale,
      joinedAt: target.createdAt.toISOString(),
      followerCount,
      followingCount,
      storyCount,
      totalReads: reads._sum.readCount ?? 0,
      writerBadge: (await writerBadgesFor([id])).get(id) ?? false,
      isFollowing: Boolean(edge),
      isSelf: viewer?.id === id,
    };
  });

  app.get('/users/:id/followers', async (req) => {
    const { id } = req.params as { id: string };
    const viewer = await loadUserFromRequest(req);
    await targetUserOrThrow(id);
    const query = req.query as { cursor?: string; limit?: string };
    return followList('followers', id, viewer?.id ?? null, query.cursor, pageLimit(query.limit));
  });

  app.get('/users/:id/following', async (req) => {
    const { id } = req.params as { id: string };
    const viewer = await loadUserFromRequest(req);
    await targetUserOrThrow(id);
    const query = req.query as { cursor?: string; limit?: string };
    return followList('following', id, viewer?.id ?? null, query.cursor, pageLimit(query.limit));
  });

  /** Published works only, newest first — the same catalogue the reader can open. */
  app.get('/users/:id/stories', async (req) => {
    const { id } = req.params as { id: string };
    await targetUserOrThrow(id);
    const query = req.query as { cursor?: string; limit?: string };
    const offset = decodeCursor(query.cursor);
    const limit = pageLimit(query.limit);

    const rows = await prisma.story.findMany({
      where: { authorId: id, status: 'PUBLISHED' },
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
}

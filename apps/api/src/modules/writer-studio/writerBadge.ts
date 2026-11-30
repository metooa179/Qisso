import { hasWriterBadge, type WriterStanding } from '@qisso/shared';
import { prisma } from '../../lib/db.js';

/**
 * The लेखक batch is earned, not granted: 250 followers and 2,000 reads across
 * everything the writer has published. Views come from `Story.readCount`, the
 * same counter the story page shows.
 */
export async function writerStanding(authorId: string): Promise<WriterStanding> {
  const [followers, reads] = await Promise.all([
    prisma.follow.count({ where: { followingId: authorId, status: 'ACCEPTED' } }),
    prisma.story.aggregate({ where: { authorId }, _sum: { readCount: true } }),
  ]);
  const views = reads._sum.readCount ?? 0;
  return { followers, views, writerBadge: hasWriterBadge(followers, views) };
}

export async function hasWriterBatch(authorId: string): Promise<boolean> {
  return (await writerStanding(authorId)).writerBadge;
}

/**
 * Badge flags for a whole page of stories in two queries, so a list never runs
 * one follow-count and one read-sum per row.
 */
export async function writerBadgesFor(authorIds: string[]): Promise<Map<string, boolean>> {
  const ids = [...new Set(authorIds)];
  if (ids.length === 0) return new Map();

  const [follows, reads] = await Promise.all([
    prisma.follow.groupBy({
      by: ['followingId'],
      where: { followingId: { in: ids }, status: 'ACCEPTED' },
      _count: { _all: true },
    }),
    prisma.story.groupBy({
      by: ['authorId'],
      where: { authorId: { in: ids } },
      _sum: { readCount: true },
    }),
  ]);

  const followers = new Map(follows.map((row) => [row.followingId, row._count._all]));
  const views = new Map(reads.map((row) => [row.authorId, row._sum.readCount ?? 0]));

  return new Map(
    ids.map((id) => [id, hasWriterBadge(followers.get(id) ?? 0, views.get(id) ?? 0)]),
  );
}

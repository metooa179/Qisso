import { prisma } from '../../lib/db.js';

/**
 * Releases stories an admin scheduled. The story must already be approved, so a
 * queue decision is never bypassed by the clock.
 */
export async function publishScheduledStories(now = new Date()): Promise<number> {
  const due = await prisma.story.findMany({
    where: { status: 'DRAFT', reviewStatus: 'APPROVED', publishAt: { not: null, lte: now } },
    select: { id: true },
  });
  if (due.length === 0) return 0;

  const result = await prisma.story.updateMany({
    where: { id: { in: due.map((row) => row.id) } },
    data: { status: 'ONGOING', publishedAt: now, publishAt: null },
  });
  return result.count;
}

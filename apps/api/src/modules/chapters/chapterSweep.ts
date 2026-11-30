import { prisma } from '../../lib/db.js';
import { refreshStoryCounters } from '../stories/service.js';
import { announceChapter } from '../stories/storyFanout.js';

/**
 * Releases chapters a writer scheduled (PRD §13.2). The clock only ever moves a
 * chapter forward to PUBLISHED; taking it back down is the writer's decision.
 */
export async function publishScheduledChapters(now = new Date()): Promise<number> {
  const due = await prisma.chapter.findMany({
    where: { status: 'SCHEDULED', publishAt: { not: null, lte: now } },
    select: { id: true, storyId: true },
  });
  if (due.length === 0) return 0;

  await prisma.chapter.updateMany({
    where: { id: { in: due.map((row) => row.id) } },
    data: { status: 'PUBLISHED', publishAt: null, publishedAt: now },
  });

  // Chapter counters drive the story's chapter count, premium shelf and free window.
  for (const storyId of new Set(due.map((row) => row.storyId))) {
    await refreshStoryCounters(storyId);
  }
  // A scheduled release reaches followers exactly like a manual one.
  for (const row of due) await announceChapter(row.id);
  return due.length;
}

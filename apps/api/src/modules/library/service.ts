import { prisma } from '../../lib/db.js';
import { toStorySummary } from '../../lib/serialize.js';
import { storyInclude } from '../stories/service.js';

/** A story's published chapters in reading order, newest last. */
async function publishedChapters(storyIds: string[]) {
  if (storyIds.length === 0) return new Map<string, { index: number; title: string }[]>();
  const rows = await prisma.chapter.findMany({
    where: { storyId: { in: storyIds }, status: 'PUBLISHED' },
    select: { storyId: true, index: true, title: true },
    orderBy: { index: 'asc' },
  });
  const map = new Map<string, { index: number; title: string }[]>();
  for (const row of rows) {
    const list = map.get(row.storyId) ?? [];
    list.push({ index: row.index, title: row.title });
    map.set(row.storyId, list);
  }
  return map;
}

/**
 * What is new for one story: the last published chapter and how many came after
 * the reader's place. A reader who is current gets `newChapters: 0`, which is
 * what lets the card say "all caught up" instead of guessing.
 */
export function freshness(
  chapters: { index: number; title: string }[],
  lastIndex: number | null,
): { latest: { index: number; title: string } | null; newChapters: number } {
  const latest = chapters.length > 0 ? chapters[chapters.length - 1] ?? null : null;
  if (!latest || lastIndex === null) return { latest, newChapters: 0 };
  return { latest, newChapters: chapters.filter((chapter) => chapter.index > lastIndex).length };
}

/** Continue reading, newest first: resume point, progress and what is new. */
export async function libraryViews(userId: string, take = 50) {
  const rows = await prisma.readProgress.findMany({
    where: { userId },
    include: {
      story: { include: storyInclude },
      chapter: { select: { index: true, title: true } },
    },
    orderBy: { updatedAt: 'desc' },
    take,
  });
  if (rows.length === 0) return [];

  const chapters = await publishedChapters(rows.map((row) => row.storyId));
  return rows.map((row) => {
    const { latest, newChapters } = freshness(
      chapters.get(row.storyId) ?? [],
      row.chapter.index,
    );
    return {
      ...toStorySummary(row.story),
      lastChapter: { index: row.chapter.index, title: row.chapter.title },
      lastReadAt: row.updatedAt.toISOString(),
      percent: row.percent,
      latestChapter: latest,
      newChapters,
    };
  });
}

/** The same facts for a reading list, where a story may be untouched. */
export async function listItemViews(
  userId: string,
  items: { storyId: string; addedAt: Date; story: Parameters<typeof toStorySummary>[0] }[],
) {
  if (items.length === 0) return [];
  const storyIds = items.map((item) => item.storyId);
  const [chapters, progress] = await Promise.all([
    publishedChapters(storyIds),
    prisma.readProgress.findMany({
      where: { userId, storyId: { in: storyIds } },
      include: { chapter: { select: { index: true, title: true } } },
    }),
  ]);
  const byStory = new Map(progress.map((row) => [row.storyId, row]));

  return items.map((item) => {
    const row = byStory.get(item.storyId);
    const { newChapters } = freshness(chapters.get(item.storyId) ?? [], row?.chapter.index ?? null);
    return {
      story: toStorySummary(item.story),
      addedAt: item.addedAt.toISOString(),
      lastChapter: row ? { index: row.chapter.index, title: row.chapter.title } : null,
      percent: row?.percent ?? 0,
      newChapters,
    };
  });
}

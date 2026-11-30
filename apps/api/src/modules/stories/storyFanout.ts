import { prisma } from '../../lib/db.js';
import { notifyMany } from '../notifications/service.js';

/**
 * Followers of the writer are the audience for a chapter or a story change.
 * Blocked pairs are already excluded: a block removes the follow row.
 */
async function followerIdsOf(authorId: string): Promise<string[]> {
  const rows = await prisma.follow.findMany({
    where: { followingId: authorId, status: 'ACCEPTED' },
    select: { followerId: true },
  });
  return rows.map((row) => row.followerId);
}

/**
 * One bell ring per follower when a chapter goes live (PRD §26 "नया चैप्टर").
 * Best-effort like every notification: a failed lookup must not surface as an
 * unhandled rejection in a publish request that already succeeded.
 */
export async function announceChapter(chapterId: string): Promise<void> {
  try {
    await announceChapterNow(chapterId);
  } catch {
    /* the chapter is published either way */
  }
}

async function announceChapterNow(chapterId: string): Promise<void> {
  const chapter = await prisma.chapter.findUnique({
    where: { id: chapterId },
    select: {
      title: true,
      index: true,
      status: true,
      story: { select: { id: true, slug: true, title: true, authorId: true } },
    },
  });
  if (!chapter || chapter.status !== 'PUBLISHED') return;

  const followers = await followerIdsOf(chapter.story.authorId);
  await notifyMany(
    followers.map((userId) => ({
      userId,
      type: 'NEW_CHAPTER' as const,
      titleKey: 'notifNewChapterTitle' as const,
      params: { chapter: chapter.title || `#${chapter.index}` },
      bodyKey: 'notifNewChapterBody' as const,
      bodyParams: { story: chapter.story.title },
      href: `/story/${chapter.story.slug}/chapter/${chapter.index}`,
    })),
  );
}

/** A story that goes live or changes status is news to the same followers. */
export async function announceStoryUpdate(storyId: string): Promise<void> {
  try {
    await announceStoryUpdateNow(storyId);
  } catch {
    /* the story is published either way */
  }
}

async function announceStoryUpdateNow(storyId: string): Promise<void> {
  const story = await prisma.story.findUnique({
    where: { id: storyId },
    select: { title: true, slug: true, authorId: true },
  });
  if (!story) return;

  const followers = await followerIdsOf(story.authorId);
  await notifyMany(
    followers.map((userId) => ({
      userId,
      type: 'STORY_UPDATE' as const,
      titleKey: 'notifStoryUpdateTitle' as const,
      params: { story: story.title },
      bodyKey: 'notifStoryUpdateBody' as const,
      href: `/story/${story.slug}`,
    })),
  );
}

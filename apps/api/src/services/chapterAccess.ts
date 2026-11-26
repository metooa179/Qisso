import { CHAPTER_ACCESS, type UnlockMethod } from '@qisso/shared';
import { prisma } from '../lib/db.js';

const HOUR_MS = 60 * 60 * 1000;

export interface AccessChapter {
  id: string;
  index: number;
  isPremium: boolean;
  storyId: string;
}

export interface AccessViewer {
  id: string;
  role: string;
}

export interface ChapterAccess {
  unlocked: boolean;
  isFreeTier: boolean;
  unlockedWith: UnlockMethod | null;
  /** When the reader's wait ends; null when no clock is running. */
  freeAt: Date | null;
}

/** The opening chapters are free even when the writer attached a price. */
export function isFreeTierChapter(index: number): boolean {
  return index <= CHAPTER_ACCESS.freeChapters;
}

export function freeAtFor(startedAt: Date): Date {
  return new Date(startedAt.getTime() + CHAPTER_ACCESS.autoFreeAfterHours * HOUR_MS);
}

/**
 * Decides whether a reader may see a chapter body, and starts the free-unlock
 * clock on their first locked visit so the chapter opens on its own later.
 */
export async function resolveChapterAccess(
  chapter: AccessChapter,
  options: { viewer: AccessViewer | null; authorId: string; now?: Date },
): Promise<ChapterAccess> {
  const now = options.now ?? new Date();
  const isFreeTier = isFreeTierChapter(chapter.index);

  if (isFreeTier || !chapter.isPremium) {
    return { unlocked: true, isFreeTier, unlockedWith: null, freeAt: null };
  }

  const viewer = options.viewer;
  if (!viewer) return { unlocked: false, isFreeTier, unlockedWith: null, freeAt: null };
  if (viewer.id === options.authorId || viewer.role === 'ADMIN') {
    return { unlocked: true, isFreeTier, unlockedWith: null, freeAt: null };
  }

  const unlock = await prisma.unlock.findUnique({
    where: { userId_chapterId: { userId: viewer.id, chapterId: chapter.id } },
    select: { method: true },
  });
  if (unlock) {
    return {
      unlocked: true,
      isFreeTier,
      unlockedWith: unlock.method as UnlockMethod,
      freeAt: null,
    };
  }

  const wait = await prisma.chapterUnlockWait.upsert({
    where: { userId_chapterId: { userId: viewer.id, chapterId: chapter.id } },
    create: { userId: viewer.id, chapterId: chapter.id },
    update: {},
    select: { startedAt: true },
  });
  const freeAt = freeAtFor(wait.startedAt);

  if (now < freeAt) return { unlocked: false, isFreeTier, unlockedWith: null, freeAt };

  await prisma.unlock.upsert({
    where: { userId_chapterId: { userId: viewer.id, chapterId: chapter.id } },
    create: { userId: viewer.id, chapterId: chapter.id, coinsSpent: 0, method: 'WAIT' },
    update: {},
  });
  return { unlocked: true, isFreeTier, unlockedWith: 'WAIT', freeAt };
}

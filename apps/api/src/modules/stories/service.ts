import { hasRole, isStoryReadable, STORY_READABLE_STATUS } from '@qisso/shared';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../lib/db.js';
import { isFreeTierChapter } from '../chapters/chapterAccess.js';
import { AppError, notFound } from '../../lib/errors.js';
import { randomId } from '../../lib/crypto.js';

const authorSelect = { id: true, displayName: true, avatarUrl: true, verified: true, verifiedTier: true } as const;

export const storyInclude = {
  author: { select: authorSelect },
  // The writer's order is the shelf order: rank 0 is the story's primary category.
  categories: { orderBy: { rank: 'asc' } },
  tags: { orderBy: { tag: 'asc' } },
} as const;

/** Tags are written whole: the writer's list replaces whatever was there. */
export function tagRows(tags: string[]) {
  const seen = new Set<string>();
  const rows: { tag: string }[] = [];
  for (const raw of tags) {
    const tag = raw.trim().replace(/\s+/g, ' ');
    const key = tag.toLowerCase();
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    rows.push({ tag });
  }
  return rows;
}

export function slugify(title: string): string {
  const base = title
    .toLowerCase()
    // Devanagari and other Indic vowel signs are combining marks, not letters.
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return base || 'qisso';
}

export async function uniqueSlug(title: string): Promise<string> {
  const base = slugify(title);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidate = `${base}-${randomId(3)}`;
    const clash = await prisma.story.findUnique({ where: { slug: candidate } });
    if (!clash) return candidate;
  }
  return `${base}-${randomId(6)}`;
}

/** Drafts stay hidden from the public, but the author needs them to keep editing. */
export async function findStoryBySlugForViewer(slug: string, viewerId: string | null, role?: string) {
  const story = await prisma.story.findUnique({ where: { slug }, include: storyInclude });
  const isOwner = story && viewerId === story.authorId;
  if (!story || (!isStoryReadable(story.status) && !isOwner && !hasRole(role, ['ADMIN']))) {
    throw notFound('Story not found');
  }
  return story;
}

export async function findStoryOrThrow(id: string) {
  const story = await prisma.story.findUnique({ where: { id }, include: storyInclude });
  if (!story) throw new AppError(404, 'story_not_found', 'Story not found');
  return story;
}

/** Recompute the denormalised chapter counters after a chapter changes state. */
export async function refreshStoryCounters(storyId: string): Promise<void> {
  const chapters = await prisma.chapter.findMany({
    where: { storyId, status: 'PUBLISHED' },
    select: { isPremium: true, index: true },
  });
  await prisma.story.update({
    where: { id: storyId },
    data: {
      chapterCount: chapters.length,
      freeChapterCount: chapters.filter((c) => !c.isPremium || isFreeTierChapter(c.index)).length,
    },
  });
}

export async function discoverStories(params: {
  q?: string;
  language?: string;
  category?: string;
  sort: 'recent' | 'popular' | 'rating';
  offset: number;
  limit: number;
}) {
  const where: Prisma.StoryWhereInput = { status: { in: [...STORY_READABLE_STATUS] } };
  if (params.language) where.language = params.language;
  // A story is filed under one to five shelves, so a category filter matches any of them.
  if (params.category) where.categories = { some: { slug: params.category } };
  if (params.q) {
    where.OR = [
      { title: { contains: params.q } },
      { description: { contains: params.q } },
      { author: { displayName: { contains: params.q } } },
      // Writer keywords (PRD §13) are searchable, so a tag chip leads somewhere.
      { tags: { some: { tag: { contains: params.q } } } },
    ];
  }

  const take = params.limit + 1;

  if (params.sort === 'rating') {
    // Average rating is derived from two counters, so rank the strongest candidates
    // in memory rather than adding a denormalised average column.
    const candidates = await prisma.story.findMany({
      where,
      include: storyInclude,
      orderBy: [{ ratingCount: 'desc' }, { likeCount: 'desc' }],
      take: 200,
    });
    const ranked = candidates
      .filter((s) => s.ratingCount > 0)
      .sort(
        (a, b) =>
          b.ratingSum / b.ratingCount - a.ratingSum / a.ratingCount || b.ratingCount - a.ratingCount,
      );
    const page = ranked.slice(params.offset, params.offset + take);
    return {
      rows: page.slice(0, params.limit),
      hasMore: page.length > params.limit,
    };
  }

  const rows = await prisma.story.findMany({
    where,
    include: storyInclude,
    orderBy:
      params.sort === 'popular'
        ? [{ readCount: 'desc' }, { likeCount: 'desc' }, { id: 'desc' }]
        : [{ publishedAt: 'desc' }, { id: 'desc' }],
    skip: params.offset,
    take,
  });

  return { rows: rows.slice(0, params.limit), hasMore: rows.length > params.limit };
}

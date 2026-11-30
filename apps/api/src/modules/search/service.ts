import { SEARCH_LIMITS, SEARCH_TRENDING_WINDOWS, STORY_READABLE_STATUS, type CategorySlug, type LanguageCode, type Role, type SearchCategoryHit, type SearchGroup, type SearchHistoryEntry, type SearchInsights, type SearchPersonHit, type SearchResponse, type SearchStoryHit, type SearchStoryPage, type SearchSuggestion, type SearchSynonymView, type SearchTagHit, type SearchTrendingTerm, type StorySummary, type SearchTrendingWindow, type SearchType } from '@qisso/shared';
import { prisma } from '../../lib/db.js';
import { conflict, notFound } from '../../lib/errors.js';
import { toStorySummary } from '../../lib/serialize.js';
import { categoryCatalogue } from '../stories/categories.js';
import { storyInclude } from '../stories/service.js';
import { writerBadgesFor } from '../writer-studio/writerBadge.js';
import { openSearchStoryScores, openSearchTarget, searchEngineName } from './opensearch.js';
import { loadRanking, loadSynonyms, normalizeScores, scoreStory } from './rank.js';
import { bestMatch, expandTerms, normalizeQuery, parseExpansion, queryTokens, stemVariants } from './text.js';

/** The ranker looks at this many candidates before it pages. */
const CANDIDATE_CAP = 500;

/** Prisma keeps language and shelf as text; the shared type narrows both. */
function summary(row: Parameters<typeof toStorySummary>[0]): StorySummary {
  return toStorySummary(row) as unknown as StorySummary;
}

export { searchEngineName } from './opensearch.js';
export { loadRanking, saveRanking } from './rank.js';

interface SearchInput {
  q: string;
  language?: string;
  limit?: number;
  cursor?: number;
}

/** Query text after normalisation, synonym expansion and caps. */
async function prepare(query: string) {
  const normalized = normalizeQuery(query);
  const tokens = queryTokens(normalized);
  const synonyms = await loadSynonyms();
  const { terms, via } = expandTerms(
    [...tokens, ...stemVariants(tokens)],
    synonyms,
    SEARCH_LIMITS.expansionTerms,
  );
  return { normalized, tokens, terms, via };
}

/**
 * Rank stories for one query.
 *
 * OpenSearch answers the story half when it is configured and healthy; anything
 * else — no cluster, a timeout, a bad mapping — falls back to the database
 * ranker, which is why this function always has an answer to give.
 */
export async function rankStories(input: SearchInput): Promise<SearchStoryPage> {
  const limit = Math.min(input.limit ?? SEARCH_LIMITS.pageSize, 50);
  const offset = input.cursor ?? 0;
  const { terms, via } = await prepare(input.q);
  if (terms.length === 0) {
    return { items: [], nextCursor: null, terms: [], engine: searchEngineName(), total: 0 };
  }

  const weights = await loadRanking();
  const target = openSearchTarget();
  const external = target
    ? await openSearchStoryScores(target, {
        q: terms.join(' '),
        language: input.language,
        size: CANDIDATE_CAP,
      })
    : null;

  if (external) {
    const ordered = [...external.entries()].sort((a, b) => b[1] - a[1]);
    const page = ordered.slice(offset, offset + limit);
    const rows = await prisma.story.findMany({
      where: { id: { in: page.map(([id]) => id) } },
      include: storyInclude,
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    const top = page[0]?.[1] ?? 1;
    const badges = await writerBadgesFor(rows.map((row) => row.authorId));
    const items: SearchStoryHit[] = [];
    for (const [id, score] of page) {
      const story = byId.get(id);
      if (!story) continue;
      // The external score orders the page; the local matcher only explains it.
      const local = scoreStory(
        { ...story, author: { displayName: story.author.displayName } },
        terms,
        weights,
      );
      items.push({
        story: summary({
          ...story,
          authorWriterBadge: badges.get(story.authorId) ?? false,
        }),
        score: Math.round((score / top) * 1000) / 10,
        matchedOn: local?.matchedOn ?? 'title',
        ...(local?.matchedTerm ? { matchedTerm: local.matchedTerm } : {}),
      });
    }
    return {
      items,
      nextCursor: offset + limit < ordered.length ? String(offset + limit) : null,
      terms,
      engine: 'opensearch',
      total: ordered.length,
    };
  }

  const candidates = await prisma.story.findMany({
    where: {
      status: { in: [...STORY_READABLE_STATUS] },
      ...(input.language ? { language: input.language } : {}),
      OR: terms.flatMap((term) => [
        { title: { contains: term } },
        { description: { contains: term } },
        { tags: { some: { tag: { contains: term } } } },
        { author: { displayName: { contains: term } } },
      ]),
    },
    include: storyInclude,
    orderBy: [{ readCount: 'desc' }, { publishedAt: 'desc' }],
    take: CANDIDATE_CAP,
  });

  const scored = candidates
    .map((row) => scoreStory(row, terms, weights))
    .filter((row): row is NonNullable<typeof row> => row !== null)
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));

  const page = scored.slice(offset, offset + limit);
  const byId = new Map(candidates.map((row) => [row.id, row]));
  const badges = await writerBadgesFor(page.map((row) => byId.get(row.id)?.authorId ?? ''));
  const items: SearchStoryHit[] = page.map((row) => {
    const story = byId.get(row.id)!;
    const matchedTerm = row.matchedTerm ?? undefined;
    const via_ = matchedTerm ? via.get(matchedTerm) : undefined;
    return {
      story: summary({
        ...story,
        authorWriterBadge: badges.get(story.authorId) ?? false,
      }),
      score: 0,
      matchedOn: row.matchedOn,
      ...(matchedTerm ? { matchedTerm } : {}),
      ...(via_ ? { matchedVia: via_ } : {}),
    };
  });
  const normalized = normalizeScores(page);
  for (const [index, item] of items.entries()) item.score = normalized[index]?.score ?? 0;

  return {
    items,
    nextCursor: offset + limit < scored.length ? String(offset + limit) : null,
    terms,
    engine: 'sql',
    total: scored.length,
  };
}

export async function searchPeople(params: {
  q: string;
  kind: 'writer' | 'user';
  limit?: number;
}): Promise<SearchPersonHit[]> {
  const limit = Math.min(params.limit ?? SEARCH_LIMITS.pageSize, 50);
  const { terms } = await prepare(params.q);
  if (terms.length === 0) return [];

  const roles: Role[] = params.kind === 'writer' ? ['WRITER'] : ['READER'];
  const rows = await prisma.user.findMany({
    where: {
      role: { in: roles },
      banned: false,
      deletedAt: null,
      OR: terms.flatMap((term) => [
        { displayName: { contains: term } },
        { username: { contains: term } },
      ]),
    },
    select: {
      id: true,
      displayName: true,
      username: true,
      avatarUrl: true,
      verified: true,
      role: true,
      _count: { select: { stories: true, followers: true } },
    },
    take: CANDIDATE_CAP,
  });

  const scored = rows
    .map((row) => {
      const name = bestMatch(row.displayName, terms);
      const handle = bestMatch(row.username, terms);
      const strength = Math.max(name.strength * 100, handle.strength * 60);
      if (strength <= 0) return null;
      const boost =
        (row.verified ? 3 : 0) + Math.min(6, Math.log10(1 + row._count.followers) * 3);
      return { row, score: strength + boost };
    })
    .filter((row): row is NonNullable<typeof row> => row !== null)
    .sort((a, b) => b.score - a.score || a.row.displayName.localeCompare(b.row.displayName));

  const top = scored[0]?.score ?? 1;
  return scored.slice(0, limit).map(({ row, score }) => ({
    id: row.id,
    displayName: row.displayName,
    username: row.username,
    avatarUrl: row.avatarUrl,
    verified: row.verified,
    role: row.role as Role,
    storyCount: row._count.stories,
    followerCount: row._count.followers,
    score: Math.round((score / top) * 1000) / 10,
  }));
}

export async function searchCategories(params: {
  q: string;
  limit?: number;
}): Promise<SearchCategoryHit[]> {
  const limit = Math.min(params.limit ?? SEARCH_LIMITS.pageSize, 50);
  const { terms } = await prepare(params.q);
  if (terms.length === 0) return [];

  const { all } = await categoryCatalogue();
  const scored = all
    .map((row) => {
      const label = bestMatch(row.label, terms);
      const english = bestMatch(row.english, terms);
      const slug = bestMatch(row.slug, terms);
      const strength = Math.max(label.strength * 100, english.strength * 80, slug.strength * 70);
      if (strength <= 0) return null;
      return { row, score: strength + Math.min(5, Math.log10(1 + row.storyCount) * 3) };
    })
    .filter((row): row is NonNullable<typeof row> => row !== null)
    .sort((a, b) => b.score - a.score || a.row.sortOrder - b.row.sortOrder);

  const top = scored[0]?.score ?? 1;
  return scored.slice(0, limit).map(({ row, score }) => ({
    slug: row.slug as CategorySlug,
    label: row.label,
    english: row.english,
    group: row.group,
    storyCount: row.storyCount,
    score: Math.round((score / top) * 1000) / 10,
  }));
}

export async function searchTags(params: { q: string; limit?: number }): Promise<SearchTagHit[]> {
  const limit = Math.min(params.limit ?? SEARCH_LIMITS.pageSize, 50);
  const { terms } = await prepare(params.q);
  if (terms.length === 0) return [];

  const rows = await prisma.storyTag.findMany({
    where: {
      story: { status: { in: [...STORY_READABLE_STATUS] } },
      OR: terms.map((term) => ({ tag: { contains: term } })),
    },
    select: { tag: true },
    take: 4000,
  });

  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.tag, (counts.get(row.tag) ?? 0) + 1);

  const scored = [...counts.entries()]
    .map(([tag, count]) => {
      const strength = bestMatch(tag, terms).strength;
      if (strength <= 0) return null;
      return { tag, count, score: strength * 100 + Math.min(5, Math.log10(1 + count) * 3) };
    })
    .filter((row): row is NonNullable<typeof row> => row !== null)
    .sort((a, b) => b.score - a.score || b.count - a.count);

  const top = scored[0]?.score ?? 1;
  return scored.slice(0, limit).map(({ tag, count, score }) => ({
    tag,
    storyCount: count,
    score: Math.round((score / top) * 1000) / 10,
  }));
}

const emptyGroup = <T,>(): SearchGroup<T> => ({ items: [], total: 0 });

/**
 * Global search: one query, five collections, five rows each unless narrowed.
 * Every group is optional — `types` skips the ones the client does not draw.
 */
export async function searchAll(params: {
  q: string;
  types?: string[];
  language?: string;
  limit?: number;
  viewerId?: string | null;
}): Promise<SearchResponse> {
  const started = Date.now();
  const limit = Math.min(params.limit ?? SEARCH_LIMITS.groupSize, SEARCH_LIMITS.groupSize);
  const wanted = new Set<SearchType>(
    (params.types?.length ? params.types : ['story', 'writer', 'user', 'category', 'tag']) as SearchType[],
  );
  const { terms } = await prepare(params.q);

  const [stories, writers, users, categories, tags] = await Promise.all([
    wanted.has('story')
      ? rankStories({ q: params.q, language: params.language, limit })
      : Promise.resolve(null),
    wanted.has('writer') ? searchPeople({ q: params.q, kind: 'writer', limit }) : Promise.resolve([]),
    wanted.has('user') ? searchPeople({ q: params.q, kind: 'user', limit }) : Promise.resolve([]),
    wanted.has('category') ? searchCategories({ q: params.q, limit }) : Promise.resolve([]),
    wanted.has('tag') ? searchTags({ q: params.q, limit }) : Promise.resolve([]),
  ]);

  const totalHits =
    (stories?.total ?? 0) + writers.length + users.length + categories.length + tags.length;

  // The log is fire-and-forget: a reader's page must not fail because a row
  // could not be written.
  void recordSearch({
    userId: params.viewerId ?? null,
    query: params.q,
    kind: 'all',
    language: params.language ?? null,
    hits: totalHits,
  });

  return {
    query: params.q.trim(),
    terms,
    language: (params.language as LanguageCode | undefined) ?? null,
    engine: stories?.engine ?? searchEngineName(),
    took: Date.now() - started,
    stories: stories
      ? { items: stories.items, total: stories.total }
      : emptyGroup<SearchStoryHit>(),
    writers: { items: writers, total: writers.length },
    users: { items: users, total: users.length },
    categories: { items: categories, total: categories.length },
    tags: { items: tags, total: tags.length },
  };
}

/**
 * Type-ahead. An empty query answers the reader's own history plus what everyone
 * is searching for right now, so the box is never blank.
 */
export async function suggestions(params: {
  q: string;
  language?: string;
  limit?: number;
  viewerId?: string | null;
}): Promise<SearchSuggestion[]> {
  const limit = Math.min(params.limit ?? SEARCH_LIMITS.suggestions, 20);
  const normalized = normalizeQuery(params.q);

  if (!normalized) {
    const [history, trending] = await Promise.all([
      params.viewerId ? searchHistory(params.viewerId, 5) : Promise.resolve([]),
      trendingSearches({ window: 'week', limit: 5 }),
    ]);
    return [
      ...history.map((row) => ({ text: row.query, kind: 'history' as const })),
      ...trending.map((row) => ({ text: row.query, kind: 'trending' as const })),
    ].slice(0, limit);
  }

  const { terms } = await prepare(params.q);
  const [stories, writers, categories, tags, popular] = await Promise.all([
    prisma.story.findMany({
      where: {
        status: { in: [...STORY_READABLE_STATUS] },
        ...(params.language ? { language: params.language } : {}),
        OR: terms.map((term) => ({ title: { contains: term } })),
      },
      select: { title: true, slug: true },
      orderBy: { readCount: 'desc' },
      take: 4,
    }),
    prisma.user.findMany({
      where: {
        role: 'WRITER',
        banned: false,
        deletedAt: null,
        OR: terms.flatMap((term) => [
          { displayName: { contains: term } },
          { username: { contains: term } },
        ]),
      },
      select: { id: true, displayName: true },
      take: 3,
    }),
    categoryCatalogue(),
    prisma.storyTag.findMany({
      where: { tag: { contains: normalized } },
      select: { tag: true },
      take: 200,
    }),
    prisma.searchQueryLog.findMany({
      where: { normalized: { startsWith: normalized }, hits: { gt: 0 } },
      select: { query: true },
      orderBy: { createdAt: 'desc' },
      take: 20,
    }),
  ]);

  const rows: SearchSuggestion[] = [
    ...stories.map((row) => ({
      text: row.title,
      kind: 'story' as const,
      href: `/story/${row.slug}`,
    })),
    ...writers.map((row) => ({
      text: row.displayName,
      kind: 'writer' as const,
      href: `/author/${row.id}`,
    })),
    ...categories.all
      .filter(
        (row) =>
          row.label.toLowerCase().includes(normalized) ||
          row.english.toLowerCase().includes(normalized) ||
          row.slug.includes(normalized),
      )
      .slice(0, 2)
      .map((row) => ({
        text: row.label,
        kind: 'category' as const,
        href: `/category/${row.slug}`,
      })),
    ...[...new Set(tags.map((row) => row.tag))]
      .slice(0, 2)
      .map((tag) => ({ text: tag, kind: 'tag' as const })),
    ...popular.map((row) => ({ text: row.query, kind: 'trending' as const })),
  ];

  const seen = new Set<string>();
  const unique: SearchSuggestion[] = [];
  for (const row of rows) {
    const key = row.text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(row);
  }
  return unique.slice(0, limit);
}

/** Most-run queries in the window, dropping terms that never found anything. */
export async function trendingSearches(params: {
  window?: SearchTrendingWindow;
  limit?: number;
}): Promise<SearchTrendingTerm[]> {
  const days = SEARCH_TRENDING_WINDOWS[params.window ?? 'week'] ?? SEARCH_LIMITS.trendingDays;
  const limit = Math.min(params.limit ?? SEARCH_LIMITS.trendingTerms, 50);
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

  const grouped = await prisma.searchQueryLog.groupBy({
    by: ['normalized'],
    where: { createdAt: { gte: since }, hits: { gt: 0 } },
    _count: { _all: true },
    orderBy: { _count: { normalized: 'desc' } },
    take: limit,
  });
  if (grouped.length === 0) return [];

  // One extra read keeps the spelling the readers actually used, newest first.
  const recent = await prisma.searchQueryLog.findMany({
    where: {
      createdAt: { gte: since },
      normalized: { in: grouped.map((row) => row.normalized) },
    },
    select: { normalized: true, query: true },
    orderBy: { createdAt: 'desc' },
  });
  const display = new Map<string, string>();
  for (const row of recent) if (!display.has(row.normalized)) display.set(row.normalized, row.query);

  return grouped.map((row) => ({
    query: display.get(row.normalized) ?? row.normalized,
    count: row._count._all,
  }));
}

/**
 * Record one search. Signed-in readers also get a history row (one per distinct
 * query), which is what the "recent searches" list reads back.
 */
export async function recordSearch(input: {
  userId: string | null;
  query: string;
  kind: string;
  language?: string | null;
  hits: number;
}): Promise<void> {
  const normalized = normalizeQuery(input.query);
  if (!normalized) return;
  try {
    await prisma.searchQueryLog.create({
      data: {
        userId: input.userId,
        query: input.query.trim(),
        normalized,
        kind: input.kind,
        language: input.language ?? null,
        hits: input.hits,
      },
    });
    if (input.userId) {
      await prisma.searchHistory.upsert({
        where: { userId_normalized: { userId: input.userId, normalized } },
        create: {
          userId: input.userId,
          query: input.query.trim(),
          normalized,
          hits: input.hits,
        },
        update: { query: input.query.trim(), hits: input.hits },
      });
    }
  } catch {
    // Analytics must never break the search that produced it.
  }
}

export async function searchHistory(userId: string, limit: number): Promise<SearchHistoryEntry[]> {
  const rows = await prisma.searchHistory.findMany({
    where: { userId },
    orderBy: { updatedAt: 'desc' },
    take: Math.min(limit, 50),
  });
  return rows.map((row) => ({
    id: row.id,
    query: row.query,
    hits: row.hits,
    searchedAt: row.updatedAt.toISOString(),
  }));
}

export async function deleteSearchHistoryEntry(userId: string, id: string): Promise<{ removed: number }> {
  const row = await prisma.searchHistory.findUnique({ where: { id } });
  if (!row || row.userId !== userId) throw notFound('Search history entry not found');
  await prisma.searchHistory.delete({ where: { id } });
  return { removed: 1 };
}

export async function clearSearchHistory(userId: string): Promise<{ removed: number }> {
  const result = await prisma.searchHistory.deleteMany({ where: { userId } });
  return { removed: result.count };
}

/** What the admin panel shows: volume, misses and the words behind both. */
export async function searchInsights(): Promise<SearchInsights> {
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const [searches, empty, top, misses] = await Promise.all([
    prisma.searchQueryLog.count({ where: { createdAt: { gte: since } } }),
    prisma.searchQueryLog.count({ where: { createdAt: { gte: since }, hits: 0 } }),
    prisma.searchQueryLog.groupBy({
      by: ['normalized'],
      where: { createdAt: { gte: since } },
      _count: { _all: true },
      orderBy: { _count: { normalized: 'desc' } },
      take: SEARCH_LIMITS.trendingTerms,
    }),
    prisma.searchQueryLog.groupBy({
      by: ['normalized'],
      where: { createdAt: { gte: since }, hits: 0 },
      _count: { _all: true },
      orderBy: { _count: { normalized: 'desc' } },
      take: SEARCH_LIMITS.trendingTerms,
    }),
  ]);

  return {
    searches,
    empty,
    topQueries: top.map((row) => ({ query: row.normalized, count: row._count._all })),
    emptyQueries: misses.map((row) => ({ query: row.normalized, count: row._count._all })),
    engine: searchEngineName(),
  };
}

export async function listSynonyms(): Promise<SearchSynonymView[]> {
  const rows = await prisma.searchSynonym.findMany({ orderBy: { term: 'asc' } });
  return rows.map((row) => ({
    id: row.id,
    term: row.term,
    expansion: parseExpansion(row.expansion),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }));
}

export async function createSynonym(input: {
  term: string;
  expansion: string[];
}): Promise<SearchSynonymView> {
  const term = normalizeQuery(input.term);
  const expansion = [...new Set(input.expansion.map(normalizeQuery).filter(Boolean))];
  if (!term || expansion.length === 0) throw conflict('invalid_synonym', 'A synonym needs a term and one expansion');

  const count = await prisma.searchSynonym.count();
  if (count >= SEARCH_LIMITS.synonyms) {
    throw conflict('synonym_limit', `At most ${SEARCH_LIMITS.synonyms} synonym groups`);
  }

  const existing = await prisma.searchSynonym.findUnique({ where: { term } });
  if (existing) throw conflict('synonym_exists', `"${term}" already has a synonym group`);

  const row = await prisma.searchSynonym.create({
    data: { term, expansion: expansion.join(',') },
  });
  return {
    id: row.id,
    term: row.term,
    expansion: parseExpansion(row.expansion),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function updateSynonym(
  id: string,
  input: { term?: string; expansion?: string[] },
): Promise<SearchSynonymView> {
  const row = await prisma.searchSynonym.findUnique({ where: { id } });
  if (!row) throw notFound('Synonym not found');

  const term = input.term ? normalizeQuery(input.term) : row.term;
  const expansion = input.expansion
    ? [...new Set(input.expansion.map(normalizeQuery).filter(Boolean))].join(',')
    : row.expansion;
  if (!term || !expansion) throw conflict('invalid_synonym', 'A synonym needs a term and one expansion');

  const updated = await prisma.searchSynonym.update({ where: { id }, data: { term, expansion } });
  return {
    id: updated.id,
    term: updated.term,
    expansion: parseExpansion(updated.expansion),
    createdAt: updated.createdAt.toISOString(),
    updatedAt: updated.updatedAt.toISOString(),
  };
}

export async function deleteSynonym(id: string): Promise<{ removed: boolean }> {
  const row = await prisma.searchSynonym.findUnique({ where: { id } });
  if (!row) throw notFound('Synonym not found');
  await prisma.searchSynonym.delete({ where: { id } });
  return { removed: true };
}

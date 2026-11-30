import { DEFAULT_SEARCH_RANKING, SEARCH_LIMITS, type SearchRankingWeights, type SearchRankingView } from '@qisso/shared';
import { prisma } from '../../lib/db.js';
import { bestMatch, normalizeQuery, parseExpansion } from './text.js';

export type RankingSignal = keyof SearchRankingWeights;

/** Weights as stored, or the shipped defaults when no admin has saved any. */
export async function loadRanking(): Promise<SearchRankingView> {
  const row = await prisma.searchRanking.findUnique({ where: { id: 'global' } });
  if (!row) {
    return { ...DEFAULT_SEARCH_RANKING, updatedAt: new Date(0).toISOString(), customised: false };
  }
  return {
    title: row.title,
    description: row.description,
    tags: row.tags,
    author: row.author,
    popularity: row.popularity,
    recency: row.recency,
    completion: row.completion,
    updatedAt: row.updatedAt.toISOString(),
    customised: true,
  };
}

export async function saveRanking(
  input: Partial<SearchRankingWeights>,
): Promise<SearchRankingView> {
  const current = await loadRanking();
  const weights = {
    title: input.title ?? current.title,
    description: input.description ?? current.description,
    tags: input.tags ?? current.tags,
    author: input.author ?? current.author,
    popularity: input.popularity ?? current.popularity,
    recency: input.recency ?? current.recency,
    completion: input.completion ?? current.completion,
  };
  const row = await prisma.searchRanking.upsert({
    where: { id: 'global' },
    create: { id: 'global', ...weights },
    update: weights,
  });
  return { ...weights, updatedAt: row.updatedAt.toISOString(), customised: true };
}

/** `term → expansions`, normalised on both sides so a lookup is one map read. */
export async function loadSynonyms(): Promise<Map<string, string[]>> {
  const rows = await prisma.searchSynonym.findMany({
    orderBy: { term: 'asc' },
    take: SEARCH_LIMITS.synonyms,
  });
  const map = new Map<string, string[]>();
  for (const row of rows) {
    const term = normalizeQuery(row.term);
    const expansion = parseExpansion(row.expansion);
    if (term && expansion.length > 0) map.set(term, expansion);
  }
  return map;
}

export interface RankableStory {
  id: string;
  title: string;
  description: string;
  status: string;
  readCount: number;
  likeCount: number;
  publishedAt: Date | null;
  tags: { tag: string }[];
  author: { displayName: string };
}

export interface StoryScore {
  id: string;
  score: number;
  matchedOn: 'title' | 'tags' | 'description' | 'author';
  matchedTerm: string | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Score one story against the expanded terms.
 *
 * A story that only matches on popularity is not a match: at least one of the
 * four text signals has to fire, otherwise every popular story would answer
 * every query.
 */
export function scoreStory(
  story: RankableStory,
  terms: string[],
  weights: SearchRankingWeights,
): StoryScore | null {
  const title = bestMatch(story.title, terms);
  const tags = bestMatch(story.tags.map((row) => row.tag).join(' '), terms);
  const description = bestMatch(story.description, terms);
  const author = bestMatch(story.author.displayName, terms);

  const textSignals = [
    { field: 'title' as const, strength: title.strength, term: title.term, weight: weights.title },
    { field: 'tags' as const, strength: tags.strength, term: tags.term, weight: weights.tags },
    {
      field: 'description' as const,
      strength: description.strength,
      term: description.term,
      weight: weights.description,
    },
    { field: 'author' as const, strength: author.strength, term: author.term, weight: weights.author },
  ].filter((signal) => signal.strength > 0 && signal.weight > 0);

  if (textSignals.length === 0) return null;

  const textScore = textSignals.reduce((sum, signal) => sum + signal.strength * signal.weight, 0);
  const best = textSignals.reduce((top, signal) =>
    signal.strength * signal.weight > top.strength * top.weight ? signal : top,
  );

  const engagement = Math.min(1, Math.log10(1 + story.readCount + story.likeCount * 3) / 5);
  const ageDays = story.publishedAt
    ? Math.max(0, (Date.now() - story.publishedAt.getTime()) / DAY_MS)
    : 365;
  const freshness = Math.max(0, 1 - ageDays / 365);
  const finished = story.status === 'COMPLETED' ? 1 : 0;

  const score =
    textScore +
    engagement * weights.popularity +
    freshness * weights.recency +
    finished * weights.completion;

  return { id: story.id, score, matchedOn: best.field, matchedTerm: best.term };
}

/** Scores as 0–100 relative to the best hit, so the UI never prints raw weights. */
export function normalizeScores(scores: StoryScore[]): StoryScore[] {
  const top = scores.reduce((max, row) => Math.max(max, row.score), 0);
  if (top <= 0) return scores.map((row) => ({ ...row, score: 0 }));
  return scores.map((row) => ({ ...row, score: Math.round((row.score / top) * 1000) / 10 }));
}

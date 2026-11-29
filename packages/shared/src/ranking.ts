/**
 * "For you" ranking, ported from X's open-source `the-algorithm` home-mixer.
 *
 * The shape follows X's pipeline: candidate sources (in-network / out-of-network),
 * a cheap light ranker that trims the pool, a heavy ranker that sums weighted
 * engagement predictions, then out-of-network scaling and an author diversity
 * discount before the final sort.
 *
 * X ships a trained model for the heavy ranker; Qisso has no ML service, so the
 * engagement probabilities are estimated from the counters we already keep
 * (Bayesian-smoothed rates). The weights and the two post-processing factors are
 * the real values from the open-source repo, so the ordering behaviour matches
 * even though the probability estimates are a deterministic stand-in.
 */

export type RankingSource = 'IN_NETWORK' | 'OUT_OF_NETWORK';

export interface EngagementCounters {
  readCount: number;
  likeCount: number;
  commentCount: number;
  shareCount: number;
  ratingSum: number;
  ratingCount: number;
  chapterCount: number;
}

export interface RankCandidate extends EngagementCounters {
  id: string;
  authorId: string;
  language: string;
  /** Primary shelf. Kept for callers that still hold one category per story. */
  category: string;
  /** Every shelf the story sits on, primary first. Defaults to `[category]`. */
  categories?: readonly string[];
  /** Epoch ms; used for the recency half-life. */
  publishedAtMs: number;
}

export interface RankViewer {
  language: string;
  followedAuthorIds: readonly string[];
  /** Shelves the viewer subscribed to; a story matches on any of its shelves. */
  followedCategories?: readonly string[];
  readStoryIds: readonly string[];
  /** 0..1 per author: share of this viewer's reading that came from that author. */
  authorAffinity: Readonly<Record<string, number>>;
  /** 0..1 per category. */
  categoryAffinity: Readonly<Record<string, number>>;
}

export interface RankedStory {
  candidate: RankCandidate;
  source: RankingSource;
  score: number;
  /** Score before the author diversity discount, kept for debugging and tests. */
  baseScore: number;
  lightScore: number;
}

/**
 * X's heavy-ranker label weights. Reply and retweet outweigh a favourite,
 * video completion is worth almost nothing on its own, and negative feedback is
 * a full negative unit. Qisso's closest actions map 1:1 onto these labels.
 */
export const HEAVY_RANKER_WEIGHTS = {
  favorite: 0.5, // like
  reply: 1, // comment
  retweet: 1, // share
  goodClick: 0.2, // open and stay
  completion: 0.005, // video_playback_50 analogue: finished the chapter
  negativeFeedback: -1, // already read / hidden
} as const;

/** X scales every out-of-network candidate by this factor (`OONTweetScalingScorer`). */
export const OON_SCALE = 0.75;

/** X's `AuthorDiversityDiscountProvider`: 0.5 decay with a 0.25 floor. */
export const AUTHOR_DIVERSITY = { decay: 0.5, floor: 0.25 } as const;

/**
 * Qisso-side features. X gets these from UTEG/SimClusters embeddings; here they
 * are explicit viewer signals, so they stay small next to the engagement terms.
 */
export const AFFINITY_WEIGHTS = {
  author: 0.4,
  language: 0.25,
  category: 0.2,
  /**
   * An explicit shelf follow outranks inferred reading affinity: the reader said
   * so, while `category` is only what they happened to read.
   */
  followedCategory: 0.6,
} as const;

/** Shelves a candidate sits on; older callers only send the primary one. */
export function candidateCategories(candidate: RankCandidate): readonly string[] {
  const shelves = candidate.categories ?? [candidate.category];
  return shelves.length > 0 ? shelves : [candidate.category];
}

/** True when any of the story's three shelves is on the viewer's follow list. */
export function matchesFollowedCategory(
  candidate: RankCandidate,
  viewer: RankViewer | null,
): boolean {
  const followed = viewer?.followedCategories ?? [];
  if (followed.length === 0) return false;
  return candidateCategories(candidate).some((slug) => followed.includes(slug));
}

/** Gentle recency decay: a story loses half its reach weight every two weeks. */
export const RECENCY_HALF_LIFE_HOURS = 14 * 24;

/** Prior strength for the smoothed rate estimates. */
export const SMOOTHING_PRIOR = 25;

/** Light ranker keeps this many candidates for the heavy ranker. */
export const LIGHT_RANK_KEEP = 120;

/** Hard cap so one author cannot own the page. */
export const MAX_PER_AUTHOR = 2;

function smoothed(numerator: number, denominator: number, prior: number): number {
  const safeNumerator = Math.max(0, numerator);
  const safeDenominator = Math.max(0, denominator);
  return (safeNumerator + SMOOTHING_PRIOR * prior) / (safeDenominator + SMOOTHING_PRIOR);
}

export interface EngagementEstimates {
  favorite: number;
  reply: number;
  retweet: number;
  goodClick: number;
  completion: number;
}

/**
 * Stand-in for the heavy ranker's predictions: every label becomes a rate over
 * reads, smoothed towards a prior so a single like on one read cannot look like
 * a 100% favourite rate.
 */
export function estimateEngagement(counters: EngagementCounters): EngagementEstimates {
  const reads = Math.max(counters.readCount, 0);
  const ratingAverage = counters.ratingCount > 0 ? counters.ratingSum / counters.ratingCount : 0;

  return {
    favorite: smoothed(counters.likeCount, reads, 0.03),
    reply: smoothed(counters.commentCount, reads, 0.01),
    retweet: smoothed(counters.shareCount, reads, 0.02),
    goodClick: smoothed(counters.readCount, counters.readCount + 150, 0.5),
    // Rating confidence stands in for "finished the chapter" playback.
    completion: smoothed(ratingAverage, 5, 0.4),
  };
}

export function recencyFactor(publishedAtMs: number, nowMs: number): number {
  const ageHours = Math.max(0, (nowMs - publishedAtMs) / 3_600_000);
  return Math.pow(0.5, ageHours / RECENCY_HALF_LIFE_HOURS);
}

export function authorDiversityDiscount(position: number): number {
  const { decay, floor } = AUTHOR_DIVERSITY;
  return (1 - floor) * Math.pow(decay, position) + floor;
}

/** Cheap pre-filter score: log-scaled popularity plus affinity. No rate math. */
export function lightRankScore(
  candidate: RankCandidate,
  viewer: RankViewer | null,
): number {
  const popularity =
    Math.log1p(candidate.readCount) +
    2 * Math.log1p(candidate.likeCount) +
    2 * Math.log1p(candidate.commentCount) +
    1.5 * Math.log1p(candidate.shareCount);

  if (!viewer) return popularity;

  const followsAuthor = viewer.followedAuthorIds.includes(candidate.authorId);
  const sameLanguage = candidate.language === viewer.language;
  const affinity = Math.max(
    0,
    ...candidateCategories(candidate).map((slug) => viewer.categoryAffinity[slug] ?? 0),
  );
  return (
    popularity +
    (followsAuthor ? 3 : 0) +
    (matchesFollowedCategory(candidate, viewer) ? 3 : 0) +
    (sameLanguage ? 1.5 : 0) +
    affinity
  );
}

export function heavyRankScore(
  candidate: RankCandidate,
  viewer: RankViewer | null,
  source: RankingSource,
  nowMs: number,
): number {
  const estimates = estimateEngagement(candidate);
  let score =
    HEAVY_RANKER_WEIGHTS.favorite * estimates.favorite +
    HEAVY_RANKER_WEIGHTS.reply * estimates.reply +
    HEAVY_RANKER_WEIGHTS.retweet * estimates.retweet +
    HEAVY_RANKER_WEIGHTS.goodClick * estimates.goodClick +
    HEAVY_RANKER_WEIGHTS.completion * estimates.completion;

  if (viewer) {
    // A follow edge is the strongest affinity signal X has (real-graph/UTEG), so
    // it counts as full affinity even before the viewer has read that author.
    const affinity = Math.max(
      viewer.authorAffinity[candidate.authorId] ?? 0,
      source === 'IN_NETWORK' ? 1 : 0,
    );
    score += AFFINITY_WEIGHTS.author * affinity;
    score += AFFINITY_WEIGHTS.language * (candidate.language === viewer.language ? 1 : 0);
    const shelfAffinity = Math.max(
      0,
      ...candidateCategories(candidate).map((slug) => viewer.categoryAffinity[slug] ?? 0),
    );
    score += AFFINITY_WEIGHTS.category * shelfAffinity;
    if (matchesFollowedCategory(candidate, viewer)) {
      score += AFFINITY_WEIGHTS.followedCategory;
    }
    if (viewer.readStoryIds.includes(candidate.id)) {
      score += HEAVY_RANKER_WEIGHTS.negativeFeedback * 0.3;
    }
  }

  score *= recencyFactor(candidate.publishedAtMs, nowMs);
  if (source === 'OUT_OF_NETWORK') score *= OON_SCALE;
  return score;
}

/**
 * Full pipeline: light rank, heavy rank, out-of-network scaling, author
 * diversity discount, then the author cap.
 */
export function rankForYou(
  candidates: readonly RankCandidate[],
  viewer: RankViewer | null,
  options: { limit: number; nowMs?: number } = { limit: 24 },
): RankedStory[] {
  const nowMs = options.nowMs ?? Date.now();
  const followed = new Set(viewer?.followedAuthorIds ?? []);
  const sourceOf = (candidate: RankCandidate): RankingSource =>
    followed.has(candidate.authorId) ? 'IN_NETWORK' : 'OUT_OF_NETWORK';

  const lightRanked = candidates
    .map((candidate) => ({ candidate, lightScore: lightRankScore(candidate, viewer) }))
    .sort((a, b) => b.lightScore - a.lightScore)
    .slice(0, LIGHT_RANK_KEEP);

  const scored = lightRanked.map(({ candidate, lightScore }) => {
    const source = sourceOf(candidate);
    return {
      candidate,
      source,
      lightScore,
      baseScore: heavyRankScore(candidate, viewer, source, nowMs),
      score: 0,
    };
  });

  scored.sort((a, b) => b.baseScore - a.baseScore);

  const seenPerAuthor = new Map<string, number>();
  for (const row of scored) {
    const position = seenPerAuthor.get(row.candidate.authorId) ?? 0;
    seenPerAuthor.set(row.candidate.authorId, position + 1);
    row.score = row.baseScore * authorDiversityDiscount(position);
  }

  scored.sort((a, b) => b.score - a.score);

  // A thin catalogue cannot afford the cap, otherwise a single-author platform
  // would show two stories and stop.
  const distinctAuthors = new Set(scored.map((row) => row.candidate.authorId)).size;
  const perAuthorCap = distinctAuthors < 3 ? options.limit : MAX_PER_AUTHOR;

  const perAuthor = new Map<string, number>();
  const page: RankedStory[] = [];
  for (const row of scored) {
    const used = perAuthor.get(row.candidate.authorId) ?? 0;
    if (used >= perAuthorCap) continue;
    perAuthor.set(row.candidate.authorId, used + 1);
    page.push(row);
    if (page.length >= options.limit) break;
  }

  return page;
}

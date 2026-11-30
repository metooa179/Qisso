import type { Prisma } from '@prisma/client';
import { DEFAULT_RECOMMENDATION_RULES, RECOMMENDATION_LIMITS, RECOMMENDATION_RAILS, STORY_READABLE_STATUS, type RecommendationFeedView, type RecommendationInsights, type RecommendationRailId, type RecommendationRailInsight, type RecommendationRailView, type RecommendationReason, type RecommendationRuleValues, type RecommendationRuleView, type RecommendedStory } from '@qisso/shared';
import { prisma } from '../../lib/db.js';
import { toStorySummary } from '../../lib/serialize.js';
import { storyInclude } from '../stories/service.js';
import { writerBadgesFor } from '../writer-studio/writerBadge.js';

const RULE_ID = 'default';
const DAY_MS = 24 * 60 * 60 * 1000;
/** Recency half-life for the popularity tie-break, matching the feed ranker. */
const RECENCY_HALF_LIFE_DAYS = 14;

type StoryRow = Prisma.StoryGetPayload<{ include: typeof storyInclude }>;

function csv(value: string): string[] {
  return value
    .split(',')
    .map((row) => row.trim())
    .filter(Boolean);
}

function cleanRails(ids: readonly string[]): RecommendationRailId[] {
  const known = new Set<string>(RECOMMENDATION_RAILS);
  return [...new Set(ids.filter((id): id is RecommendationRailId => known.has(id)))];
}

/* ------------------------------------------------------------------ rules */

export async function loadRules(): Promise<RecommendationRuleView> {
  const row = await prisma.recommendationRule.findUnique({
    where: { id: RULE_ID },
    include: { updatedBy: { select: { displayName: true } } },
  });
  if (!row) {
    return {
      ...DEFAULT_RECOMMENDATION_RULES,
      enabledRails: [...RECOMMENDATION_RAILS],
      updatedAt: null,
      updatedByName: null,
    };
  }
  const enabled = cleanRails(csv(row.enabledRails));
  return {
    historyWeight: row.historyWeight,
    categoryWeight: row.categoryWeight,
    languageWeight: row.languageWeight,
    trendingWeight: row.trendingWeight,
    newWriterBoost: row.newWriterBoost,
    newWriterDays: row.newWriterDays,
    explorationPercent: row.explorationPercent,
    maxPerAuthor: row.maxPerAuthor,
    diversityPercent: row.diversityPercent,
    trendingWindowDays: row.trendingWindowDays,
    // An empty CSV would silently kill every rail, so it reads as "all on".
    enabledRails: enabled.length > 0 ? enabled : [...RECOMMENDATION_RAILS],
    updatedAt: row.updatedAt.toISOString(),
    updatedByName: row.updatedBy?.displayName ?? null,
  };
}

export async function saveRules(
  input: Partial<RecommendationRuleValues> & { enabledRails?: RecommendationRailId[] },
  actorId: string,
): Promise<RecommendationRuleView> {
  const current = await loadRules();
  const values = { ...DEFAULT_RECOMMENDATION_RULES } as RecommendationRuleValues;
  for (const key of Object.keys(DEFAULT_RECOMMENDATION_RULES) as Array<
    keyof RecommendationRuleValues
  >) {
    values[key] = input[key] ?? current[key];
  }
  const enabledRails = input.enabledRails ?? current.enabledRails;
  const data = { ...values, enabledRails: enabledRails.join(','), updatedById: actorId };

  await prisma.recommendationRule.upsert({
    where: { id: RULE_ID },
    create: { id: RULE_ID, ...data },
    update: data,
  });
  return loadRules();
}

/* ---------------------------------------------------------------- signals */

interface ViewerSignals {
  /** Explicit language picks, or the account's content language when none. */
  languages: string[];
  followedCategories: string[];
  followedAuthorIds: string[];
  readStoryIds: string[];
  categoryAffinity: Record<string, number>;
  authorAffinity: Record<string, number>;
  /** Shelves from reading history, strongest first. */
  historyShelves: string[];
}

function shareOf(counts: Map<string, number>): Record<string, number> {
  const total = [...counts.values()].reduce((sum, value) => sum + value, 0);
  const out: Record<string, number> = {};
  for (const [key, value] of counts) out[key] = total > 0 ? value / total : 0;
  return out;
}

/**
 * The taste bundle PRD §29 names: reading history, favourite shelves and
 * preferred languages. Follows ride along because a followed writer is the
 * strongest signal a reader can give without reading anything.
 */
export async function loadSignals(userId: string): Promise<ViewerSignals> {
  const [user, prefs, categoryFollows, follows, progress] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { contentLocale: true } }),
    prisma.homePreference.findUnique({ where: { userId } }),
    prisma.categoryFollow.findMany({ where: { userId }, select: { slug: true } }),
    prisma.follow.findMany({
      where: { followerId: userId, status: 'ACCEPTED' },
      select: { followingId: true },
    }),
    prisma.readProgress.findMany({
      where: { userId },
      orderBy: { updatedAt: 'desc' },
      take: RECOMMENDATION_LIMITS.historyWindow,
      select: {
        storyId: true,
        story: {
          select: {
            category: true,
            authorId: true,
            categories: { select: { slug: true } },
          },
        },
      },
    }),
  ]);

  const categoryCounts = new Map<string, number>();
  const authorCounts = new Map<string, number>();
  for (const row of progress) {
    const shelves = row.story.categories.map((link) => link.slug);
    for (const slug of shelves.length > 0 ? shelves : [row.story.category]) {
      categoryCounts.set(slug, (categoryCounts.get(slug) ?? 0) + 1);
    }
    authorCounts.set(row.story.authorId, (authorCounts.get(row.story.authorId) ?? 0) + 1);
  }

  const preferred = csv(prefs?.languages ?? '');
  const languages = preferred.length > 0 ? preferred : [user?.contentLocale ?? 'hi'];

  return {
    languages,
    followedCategories: [...new Set(categoryFollows.map((row) => row.slug))],
    followedAuthorIds: follows.map((row) => row.followingId),
    readStoryIds: progress.map((row) => row.storyId),
    categoryAffinity: shareOf(categoryCounts),
    authorAffinity: shareOf(authorCounts),
    historyShelves: [...categoryCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([slug]) => slug),
  };
}

async function blockedAuthorIds(userId: string | null): Promise<string[]> {
  if (!userId) return [];
  const rows = await prisma.block.findMany({
    where: { OR: [{ blockerId: userId }, { blockedId: userId }] },
    select: { blockerId: true, blockedId: true },
  });
  return rows.map((row) => (row.blockerId === userId ? row.blockedId : row.blockerId));
}

/**
 * Two pools, not one: the most read stories *and* the newest ones. A single
 * popularity pool would keep every new writer out of the shelf for months,
 * which is exactly the discovery PRD §29 asks for.
 */
async function loadCandidates(
  viewerId: string | null,
  signals: ViewerSignals | null,
): Promise<StoryRow[]> {
  const blocked = await blockedAuthorIds(viewerId);
  const hidden = [...blocked, ...(viewerId ? [viewerId] : [])];
  const followed = (signals?.followedAuthorIds ?? []).filter((id) => id !== viewerId);

  const author: Prisma.UserWhereInput =
    followed.length > 0
      ? { OR: [{ profileVisibility: 'PUBLIC' }, { id: { in: followed } }] }
      : { profileVisibility: 'PUBLIC' };

  const where: Prisma.StoryWhereInput = {
    status: { in: [...STORY_READABLE_STATUS] },
    author,
    ...(hidden.length > 0 ? { authorId: { notIn: hidden } } : {}),
  };

  const half = Math.ceil(RECOMMENDATION_LIMITS.candidates / 2);
  const [popular, recent] = await Promise.all([
    prisma.story.findMany({
      where,
      include: storyInclude,
      orderBy: [{ readCount: 'desc' }, { id: 'desc' }],
      take: half,
    }),
    prisma.story.findMany({
      where,
      include: storyInclude,
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      take: half,
    }),
  ]);

  const byId = new Map<string, StoryRow>();
  for (const story of [...popular, ...recent]) if (!byId.has(story.id)) byId.set(story.id, story);
  return [...byId.values()];
}

/** Reads inside the admin's window are what "trending" means here. */
async function loadTrending(
  storyIds: string[],
  windowDays: number,
): Promise<Map<string, number>> {
  if (storyIds.length === 0) return new Map();
  const since = new Date(Date.now() - windowDays * DAY_MS);
  const rows = await prisma.readingHistory.groupBy({
    by: ['storyId'],
    where: { storyId: { in: storyIds }, readAt: { gte: since } },
    _count: { _all: true },
  });
  return new Map(rows.map((row) => [row.storyId, row._count._all]));
}

/**
 * A writer is new while their *first* publication is younger than the window,
 * so a second story does not reset the clock and a prolific new writer cannot
 * camp the shelf forever.
 */
async function loadNewWriters(windowDays: number): Promise<Set<string>> {
  const since = new Date(Date.now() - windowDays * DAY_MS);
  const rows = await prisma.story.groupBy({
    by: ['authorId'],
    where: { status: { in: [...STORY_READABLE_STATUS] } },
    _min: { publishedAt: true },
  });
  return new Set(
    rows
      .filter((row) => row._min.publishedAt !== null && row._min.publishedAt >= since)
      .map((row) => row.authorId),
  );
}

/* ---------------------------------------------------------------- scoring */

interface ScoreContext {
  rules: RecommendationRuleView;
  signals: ViewerSignals | null;
  trending: Map<string, number>;
  trendingMax: number;
  newWriters: Set<string>;
  maxReads: number;
}

interface ScoredStory {
  story: StoryRow;
  score: number;
  reason: RecommendationReason;
  newWriter: boolean;
}

function shelvesOf(story: StoryRow): string[] {
  const shelves = story.categories.map((link) => link.slug);
  return shelves.length > 0 ? shelves : [story.category];
}

/** The rail fixes its own reason; only "for you" reports the winning signal. */
function railReason(rail: RecommendationRailId): RecommendationReason | null {
  switch (rail) {
    case 'fromHistory':
      return 'HISTORY';
    case 'favoriteCategories':
      return 'CATEGORY';
    case 'preferredLanguages':
      return 'LANGUAGE';
    case 'trending':
      return 'TRENDING';
    case 'newWriters':
      return 'NEW_WRITER';
    default:
      return null;
  }
}

function scoreStory(story: StoryRow, ctx: ScoreContext, rail: RecommendationRailId): ScoredStory {
  const { rules, signals } = ctx;
  const shelves = shelvesOf(story);
  const history = signals ? Math.max(0, ...shelves.map((slug) => signals.categoryAffinity[slug] ?? 0)) : 0;
  const followed =
    signals && shelves.some((slug) => signals.followedCategories.includes(slug)) ? 1 : 0;
  const language = signals && signals.languages.includes(story.language) ? 1 : 0;
  const newWriter = ctx.newWriters.has(story.authorId);
  const popularity =
    ctx.maxReads > 0 ? Math.log1p(story.readCount) / Math.log1p(ctx.maxReads) : 0;
  // Without any recorded reads yet the popularity curve is the honest stand-in.
  const trend =
    ctx.trendingMax > 0
      ? (ctx.trending.get(story.id) ?? 0) / ctx.trendingMax
      : popularity;
  const ageDays = Math.max(
    0,
    (Date.now() - (story.publishedAt ?? story.createdAt).getTime()) / DAY_MS,
  );
  const recency = Math.pow(0.5, ageDays / RECENCY_HALF_LIFE_DAYS);

  const signalsByReason: Array<[RecommendationReason, number]> = [
    ['HISTORY', rules.historyWeight * history],
    ['CATEGORY', rules.categoryWeight * followed],
    ['LANGUAGE', rules.languageWeight * language],
    ['TRENDING', rules.trendingWeight * trend],
    ['NEW_WRITER', rules.newWriterBoost * (newWriter ? 1 : 0)],
    ['POPULAR', 5 * popularity + 5 * recency],
  ];
  const total = signalsByReason.reduce((sum, [, value]) => sum + value, 0);
  const dominant = signalsByReason.reduce((best, row) => (row[1] > best[1] ? row : best))[0];

  return { story, score: total, reason: railReason(rail) ?? dominant, newWriter };
}

function railAccepts(rail: RecommendationRailId, story: StoryRow, ctx: ScoreContext): boolean {
  const signals = ctx.signals;
  switch (rail) {
    case 'fromHistory': {
      // The two strongest shelves are the taste; a third one is noise.
      const taste = signals?.historyShelves.slice(0, 2) ?? [];
      return taste.length > 0 && shelvesOf(story).some((slug) => taste.includes(slug));
    }
    case 'favoriteCategories':
      return Boolean(
        signals && shelvesOf(story).some((slug) => signals.followedCategories.includes(slug)),
      );
    case 'preferredLanguages':
      return Boolean(signals && signals.languages.includes(story.language));
    case 'newWriters':
      return ctx.newWriters.has(story.authorId);
    case 'trending':
      // Before any read is recorded there is nothing to trend on, so the rail
      // falls back to the popularity order rather than going blank.
      return ctx.trendingMax > 0 ? (ctx.trending.get(story.id) ?? 0) > 0 : true;
    default:
      return true;
  }
}

/**
 * Author cap, shelf diversity and the exploration quota, in that order. The
 * quota reserves evenly spaced slots for low-exposure work, so new writers are
 * mixed through the rail instead of being parked at the bottom of it.
 */
function composeRail(
  rows: ScoredStory[],
  options: { limit: number; maxPerAuthor: number; explorationPercent: number; medianReads: number; diversityPercent: number },
): ScoredStory[] {
  const sorted = [...rows].sort((a, b) => b.score - a.score || a.story.id.localeCompare(b.story.id));
  const distinctAuthors = new Set(sorted.map((row) => row.story.authorId)).size;
  // A catalogue with one or two writers cannot afford the cap: it would show
  // two stories and stop.
  const authorCap = distinctAuthors <= 2 ? options.limit : options.maxPerAuthor;
  const shelfCap = Math.max(
    2,
    Math.ceil((options.limit * (100 - options.diversityPercent)) / 100),
  );

  const fresh = sorted.filter(
    (row) => row.story.readCount <= options.medianReads || row.newWriter,
  );
  const freshIds = new Set(fresh.map((row) => row.story.id));
  const rest = sorted.filter((row) => !freshIds.has(row.story.id));

  const reserved = Math.min(
    Math.floor((options.limit * options.explorationPercent) / 100),
    fresh.length,
  );
  const reservedSlots = new Set<number>();
  for (let i = 0; i < reserved; i += 1) {
    reservedSlots.add(Math.min(options.limit - 1, Math.floor(((i + 0.5) * options.limit) / reserved)));
  }

  const perAuthor = new Map<string, number>();
  const perShelf = new Map<string, number>();
  const picked: ScoredStory[] = [];

  const takeFrom = (pool: ScoredStory[], strictShelf: boolean): ScoredStory | null => {
    for (let index = 0; index < pool.length; index += 1) {
      const row = pool[index];
      if (!row) continue;
      if ((perAuthor.get(row.story.authorId) ?? 0) >= authorCap) continue;
      if (strictShelf) {
        const shelves = shelvesOf(row.story);
        if (shelves.every((slug) => (perShelf.get(slug) ?? 0) >= shelfCap)) continue;
      }
      pool.splice(index, 1);
      perAuthor.set(row.story.authorId, (perAuthor.get(row.story.authorId) ?? 0) + 1);
      for (const slug of shelvesOf(row.story)) {
        perShelf.set(slug, (perShelf.get(slug) ?? 0) + 1);
      }
      return row;
    }
    return null;
  };

  const pick = (wantsFresh: boolean): ScoredStory | null => {
    const first = wantsFresh ? fresh : rest;
    const second = wantsFresh ? rest : fresh;
    // Shelf diversity is a preference: drop it rather than leave a slot empty.
    return takeFrom(first, true) ?? takeFrom(second, true) ?? takeFrom(first, false) ?? takeFrom(second, false);
  };

  for (let slot = 0; slot < options.limit; slot += 1) {
    const row = pick(reservedSlots.has(slot));
    if (!row) break;
    picked.push(row);
  }

  const top = picked[0]?.score ?? 0;
  return picked.map((row) => ({
    ...row,
    score: top > 0 ? Math.round((row.score / top) * 100) : 0,
  }));
}

/* ------------------------------------------------------------------- feed */

async function recordImpressions(
  userId: string,
  rails: RecommendationRailView[],
): Promise<void> {
  const rows = rails.flatMap((rail) =>
    rail.items.map((item) => ({
      userId,
      storyId: item.story.id,
      authorId: item.story.author.id,
      rail: rail.id,
      reason: item.reason,
      newWriter: item.newWriter,
    })),
  );
  if (rows.length === 0) return;
  await prisma.recommendationImpression.createMany({ data: rows });
}

export async function recommendations(params: {
  userId: string | null;
  limit: number;
  /** CSV of rail ids; empty asks for every rail the admin left on. */
  rails?: string;
}): Promise<RecommendationFeedView> {
  const rules = await loadRules();
  const disabledRails = RECOMMENDATION_RAILS.filter((id) => !rules.enabledRails.includes(id));
  const asked = params.rails ? cleanRails(csv(params.rails)) : [...rules.enabledRails];
  const wanted = asked.filter((id) => rules.enabledRails.includes(id));

  const signals = params.userId ? await loadSignals(params.userId) : null;
  const pool = await loadCandidates(params.userId, signals);
  // A recommendation is what to read next: the shelf the reader is already on
  // lives in "continue reading", so those stories are dropped here.
  const readIds = new Set(signals?.readStoryIds ?? []);
  const stories = pool.filter((story) => !readIds.has(story.id));
  const generatedAt = new Date().toISOString();

  if (stories.length === 0) {
    return { personalised: false, rails: [], disabledRails, generatedAt };
  }

  const [trending, newWriters] = await Promise.all([
    // Reads are counted over the whole pool, not just what this reader has left:
    // otherwise the story everyone is reading drops out of "trending" for the
    // one reader who already read it, and the window loses its meaning.
    loadTrending(
      pool.map((story) => story.id),
      rules.trendingWindowDays,
    ),
    loadNewWriters(rules.newWriterDays),
  ]);
  const reads = stories.map((story) => story.readCount).sort((a, b) => a - b);
  const ctx: ScoreContext = {
    rules,
    signals,
    trending,
    trendingMax: Math.max(0, ...trending.values()),
    newWriters,
    maxReads: reads[reads.length - 1] ?? 0,
  };
  const medianReads = (reads.length > 0 ? reads[Math.floor(reads.length / 2)] : 0) ?? 0;

  const rails: RecommendationRailView[] = [];
  for (const id of wanted) {
    // These three only exist when a reader has a taste profile to match.
    if (!signals && (id === 'fromHistory' || id === 'favoriteCategories' || id === 'preferredLanguages')) {
      continue;
    }
    const pool = stories
      .filter((story) => railAccepts(id, story, ctx))
      .map((story) => scoreStory(story, ctx, id));
    if (pool.length === 0) continue;

    const composed = composeRail(pool, {
      limit: params.limit,
      maxPerAuthor: rules.maxPerAuthor,
      explorationPercent: rules.explorationPercent,
      medianReads,
      diversityPercent: rules.diversityPercent,
    });
    if (composed.length === 0) continue;

    const badges = await writerBadgesFor(composed.map((row) => row.story.authorId));
    rails.push({
      id,
      items: composed.map((row) => ({
        // Prisma hands back plain strings where the shared types want the
        // catalogues, exactly as the home rails do.
        story: toStorySummary({
          ...row.story,
          authorWriterBadge: badges.get(row.story.authorId) ?? false,
        }) as unknown as RecommendedStory['story'],
        reason: row.reason,
        score: row.score,
        newWriter: row.newWriter,
      })),
    });
  }

  if (params.userId) await recordImpressions(params.userId, rails);

  const personalised = Boolean(
    signals &&
      (signals.readStoryIds.length > 0 ||
        signals.followedCategories.length > 0 ||
        signals.followedAuthorIds.length > 0),
  );
  return { personalised, rails, disabledRails, generatedAt };
}

/* --------------------------------------------------------------- insights */

/**
 * The fairness report (PRD §29). It answers two questions the rules alone
 * cannot: did new writers actually get shown, and did the rails spread across
 * authors instead of repeating the same handful.
 */
export async function recommendationInsights(days = 7): Promise<RecommendationInsights> {
  const since = new Date(Date.now() - days * DAY_MS);
  const rows = await prisma.recommendationImpression.findMany({
    where: { createdAt: { gte: since } },
    select: { rail: true, userId: true, authorId: true, storyId: true, newWriter: true },
    take: 50_000,
  });

  const perRail = new Map<
    RecommendationRailId,
    { impressions: number; readers: Set<string>; authors: Set<string>; newWriter: number }
  >();
  for (const row of rows) {
    const rail = (RECOMMENDATION_RAILS as readonly string[]).includes(row.rail)
      ? (row.rail as RecommendationRailId)
      : null;
    if (!rail) continue;
    const entry =
      perRail.get(rail) ?? { impressions: 0, readers: new Set<string>(), authors: new Set<string>(), newWriter: 0 };
    entry.impressions += 1;
    entry.readers.add(row.userId);
    entry.authors.add(row.authorId);
    if (row.newWriter) entry.newWriter += 1;
    perRail.set(rail, entry);
  }

  const rails: RecommendationRailInsight[] = RECOMMENDATION_RAILS.flatMap((id) => {
    const entry = perRail.get(id);
    if (!entry) return [];
    return [
      {
        rail: id,
        impressions: entry.impressions,
        readers: entry.readers.size,
        authors: entry.authors.size,
        newWriterShare: entry.impressions > 0 ? entry.newWriter / entry.impressions : 0,
      },
    ];
  });

  const readers = new Set(rows.map((row) => row.userId)).size;
  const authors = new Set(rows.map((row) => row.authorId)).size;
  const stories = new Set(rows.map((row) => row.storyId)).size;
  return {
    days,
    impressions: rows.length,
    readers,
    authors,
    newWriterShare: rows.length > 0 ? rows.filter((row) => row.newWriter).length / rows.length : 0,
    diversity: stories > 0 ? authors / stories : 0,
    rails,
  };
}

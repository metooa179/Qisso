import { describe, expect, it } from 'vitest';
import {
  AFFINITY_WEIGHTS,
  AUTHOR_DIVERSITY,
  HEAVY_RANKER_WEIGHTS,
  OON_SCALE,
  authorDiversityDiscount,
  estimateEngagement,
  heavyRankScore,
  lightRankScore,
  rankForYou,
  recencyFactor,
  type RankCandidate,
  type RankViewer,
} from '@qisso/shared';

const NOW = Date.UTC(2026, 0, 15);

function story(overrides: Partial<RankCandidate> = {}): RankCandidate {
  return {
    id: 'story',
    authorId: 'author',
    language: 'hi',
    category: 'drama',
    readCount: 100,
    likeCount: 10,
    commentCount: 2,
    shareCount: 1,
    ratingSum: 40,
    ratingCount: 10,
    chapterCount: 5,
    publishedAtMs: NOW - 24 * 3_600_000,
    ...overrides,
  };
}

const viewer: RankViewer = {
  language: 'hi',
  followedAuthorIds: ['followed'],
  readStoryIds: ['read-already'],
  authorAffinity: { followed: 0.5 },
  categoryAffinity: { drama: 0.5 },
};

describe('X pipeline constants', () => {
  it('keeps the open-source post-processing factors', () => {
    expect(OON_SCALE).toBe(0.75);
    expect(AUTHOR_DIVERSITY).toEqual({ decay: 0.5, floor: 0.25 });
  });

  it('weights a reply above a favourite, and negative feedback below zero', () => {
    expect(HEAVY_RANKER_WEIGHTS.reply).toBeGreaterThan(HEAVY_RANKER_WEIGHTS.favorite);
    expect(HEAVY_RANKER_WEIGHTS.retweet).toBeGreaterThan(HEAVY_RANKER_WEIGHTS.favorite);
    expect(HEAVY_RANKER_WEIGHTS.negativeFeedback).toBeLessThan(0);
    expect(HEAVY_RANKER_WEIGHTS.completion).toBeLessThan(HEAVY_RANKER_WEIGHTS.goodClick);
  });

  it('decays author weight exponentially down to the floor', () => {
    expect(authorDiversityDiscount(0)).toBeCloseTo(1);
    expect(authorDiversityDiscount(1)).toBeCloseTo(0.625);
    expect(authorDiversityDiscount(2)).toBeCloseTo(0.4375);
    expect(authorDiversityDiscount(20)).toBeCloseTo(AUTHOR_DIVERSITY.floor, 5);
  });

  it('halves the recency factor every half-life', () => {
    const halfLifeMs = 14 * 24 * 3_600_000;
    expect(recencyFactor(NOW, NOW)).toBeCloseTo(1);
    expect(recencyFactor(NOW - halfLifeMs, NOW)).toBeCloseTo(0.5);
  });
});

describe('engagement estimates', () => {
  it('smooths a single like on one read instead of reporting 100%', () => {
    const estimates = estimateEngagement(
      story({ readCount: 1, likeCount: 1, commentCount: 0, shareCount: 0 }),
    );
    expect(estimates.favorite).toBeLessThan(0.2);
    expect(estimates.favorite).toBeGreaterThan(0.02);
  });

  it('never divides by zero on an unread story', () => {
    const estimates = estimateEngagement(
      story({
        readCount: 0,
        likeCount: 0,
        commentCount: 0,
        shareCount: 0,
        ratingCount: 0,
        ratingSum: 0,
      }),
    );
    for (const value of Object.values(estimates)) {
      expect(Number.isFinite(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
  });
});

describe('heavy ranker', () => {
  it('scales out-of-network candidates by 0.75', () => {
    // No viewer, so the affinity terms are identical and only the scaling differs.
    const candidate = story();
    const inNetwork = heavyRankScore(candidate, null, 'IN_NETWORK', NOW);
    const outOfNetwork = heavyRankScore(candidate, null, 'OUT_OF_NETWORK', NOW);
    expect(outOfNetwork).toBeCloseTo(inNetwork * OON_SCALE, 10);
  });

  it('penalises stories the viewer already read', () => {
    const fresh = heavyRankScore(story({ id: 'fresh' }), viewer, 'OUT_OF_NETWORK', NOW);
    const read = heavyRankScore(story({ id: 'read-already' }), viewer, 'OUT_OF_NETWORK', NOW);
    expect(read).toBeLessThan(fresh);
  });

  it('boosts the viewer language and category', () => {
    const candidate = story({ language: 'hi', category: 'drama' });
    const matching = heavyRankScore(candidate, viewer, 'OUT_OF_NETWORK', NOW);
    const offLanguage = heavyRankScore(
      story({ language: 'ta', category: 'horror' }),
      viewer,
      'OUT_OF_NETWORK',
      NOW,
    );
    const expected =
      (AFFINITY_WEIGHTS.language +
        AFFINITY_WEIGHTS.category * (viewer.categoryAffinity.drama ?? 0)) *
      recencyFactor(candidate.publishedAtMs, NOW) *
      OON_SCALE;
    expect(matching - offLanguage).toBeCloseTo(expected, 10);
  });

  it('prefers a story with comments over one with only likes', () => {
    const discussed = heavyRankScore(
      story({ likeCount: 5, commentCount: 20 }),
      null,
      'IN_NETWORK',
      NOW,
    );
    const liked = heavyRankScore(
      story({ likeCount: 40, commentCount: 0 }),
      null,
      'IN_NETWORK',
      NOW,
    );
    expect(discussed).toBeGreaterThan(liked);
  });

  it('fades older stories', () => {
    const fresh = heavyRankScore(story({ publishedAtMs: NOW }), null, 'IN_NETWORK', NOW);
    const stale = heavyRankScore(
      story({ publishedAtMs: NOW - 90 * 24 * 3_600_000 }),
      null,
      'IN_NETWORK',
      NOW,
    );
    expect(stale).toBeLessThan(fresh);
  });
});

describe('pipeline', () => {
  it('puts a followed author above a more popular stranger', () => {
    const ranked = rankForYou(
      [
        story({ id: 'stranger', authorId: 'stranger', readCount: 900, likeCount: 90 }),
        story({ id: 'followed-story', authorId: 'followed', readCount: 90, likeCount: 9 }),
      ],
      viewer,
      { limit: 5, nowMs: NOW },
    );
    expect(ranked[0]?.candidate.id).toBe('followed-story');
    expect(ranked[0]?.source).toBe('IN_NETWORK');
    expect(ranked[1]?.source).toBe('OUT_OF_NETWORK');
  });

  it('caps one author at two slots on a broad catalogue', () => {
    const candidates = [
      ...Array.from({ length: 6 }, (_, index) =>
        story({ id: `p${index}`, authorId: 'prolific', readCount: 500 - index }),
      ),
      story({ id: 'x', authorId: 'other-one', readCount: 100 }),
      story({ id: 'y', authorId: 'other-two', readCount: 90 }),
    ];
    const ranked = rankForYou(candidates, null, { limit: 10, nowMs: NOW });
    expect(ranked.filter((row) => row.candidate.authorId === 'prolific')).toHaveLength(2);
    expect(ranked).toHaveLength(4);
  });

  it('applies the diversity discount after the raw score sort', () => {
    const ranked = rankForYou(
      [
        story({ id: 'a1', authorId: 'a', readCount: 800, likeCount: 80 }),
        story({ id: 'a2', authorId: 'a', readCount: 700, likeCount: 70 }),
        story({ id: 'b1', authorId: 'b', readCount: 300, likeCount: 30 }),
      ],
      null,
      { limit: 3, nowMs: NOW },
    );
    const second = ranked.find((row) => row.candidate.id === 'a2');
    expect(second?.score).toBeCloseTo((second?.baseScore ?? 0) * authorDiversityDiscount(1), 10);
  });

  it('drops the cap when the catalogue has fewer than three authors', () => {
    const candidates = Array.from({ length: 4 }, (_, index) =>
      story({ id: `solo${index}`, authorId: 'solo', readCount: 100 - index }),
    );
    const ranked = rankForYou(candidates, null, { limit: 4, nowMs: NOW });
    expect(ranked).toHaveLength(4);
  });

  it('returns an empty page for an empty pool', () => {
    expect(rankForYou([], viewer, { limit: 10, nowMs: NOW })).toEqual([]);
  });

  it('light rank keeps the popular tail out of the heavy ranker', () => {
    const heavy = story({ id: 'heavy', readCount: 5000, likeCount: 500 });
    const light = story({
      id: 'light',
      readCount: 1,
      likeCount: 0,
      commentCount: 0,
      shareCount: 0,
    });
    expect(lightRankScore(heavy, null)).toBeGreaterThan(lightRankScore(light, null));
  });
});

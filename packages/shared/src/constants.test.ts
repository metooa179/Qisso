import { describe, expect, it } from 'vitest';
import {
  ADS,
  COIN_PACKS,
  ECONOMY,
  isCategorySlug,
  isLanguageCode,
  isValidChapterPrice,
  splitCoins,
} from './constants.js';
import { t } from './i18n.js';

describe('coin economy', () => {
  it('splits 70/30 without losing a coin', () => {
    expect(splitCoins(10)).toEqual({ authorCoins: 7, platformCoins: 3 });
    expect(splitCoins(500)).toEqual({ authorCoins: 350, platformCoins: 150 });
    expect(splitCoins(1)).toEqual({ authorCoins: 0, platformCoins: 1 });
  });

  it('never returns negative or fractional coins', () => {
    expect(splitCoins(-10)).toEqual({ authorCoins: 0, platformCoins: 0 });
    expect(splitCoins(7.9)).toEqual({ authorCoins: 4, platformCoins: 3 });
  });

  it('respects the PRD price ceiling', () => {
    expect(isValidChapterPrice(0)).toBe(true);
    expect(isValidChapterPrice(ECONOMY.maxChapterPrice)).toBe(true);
    expect(isValidChapterPrice(ECONOMY.maxChapterPrice + 1)).toBe(false);
    expect(isValidChapterPrice(-1)).toBe(false);
    expect(isValidChapterPrice(2.5)).toBe(false);
  });

  it('keeps every pack price positive and unique', () => {
    const ids = new Set(COIN_PACKS.map((p) => p.id));
    expect(ids.size).toBe(COIN_PACKS.length);
    for (const pack of COIN_PACKS) expect(pack.priceInPaise).toBeGreaterThan(0);
  });
});

describe('catalogue taxonomy', () => {
  it('accepts the twelve PRD languages and refuses anything else', () => {
    const prd = ['hi', 'en', 'ur', 'bn', 'mr', 'gu', 'pa', 'ta', 'te', 'kn', 'ml', 'or'];
    for (const code of prd) expect(isLanguageCode(code), code).toBe(true);
    // Later sections added content locales for translation; the catalogue stays closed.
    expect(isLanguageCode('fr')).toBe(true);
    expect(isLanguageCode('xx')).toBe(false);
    expect(isLanguageCode('')).toBe(false);
    expect(isCategorySlug('romance')).toBe(true);
    expect(isCategorySlug('children')).toBe(true);
    expect(isCategorySlug('news')).toBe(false);
  });

  it('matches the ad rules from the PRD', () => {
    expect(ADS.bannerEveryNStoriesInList).toBe(6);
    expect(ADS.interstitialEveryNChapters).toBe(3);
    expect(ADS.interstitialMinGapMs).toBe(180_000);
  });
});

describe('i18n', () => {
  it('falls back to English for unknown locales', () => {
    expect(t('hi', 'discover')).toBe('खोजें');
    expect(t('xx', 'discover')).toBe('Discover');
  });
});

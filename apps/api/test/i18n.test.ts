import { describe, expect, it } from 'vitest';
import { AD_PLACEMENTS, STRINGS, t } from '@qisso/shared';

const hi = Object.keys(STRINGS.hi);
const en = Object.keys(STRINGS.en);

describe('i18n', () => {
  it('keeps Hindi and English on the same key set', () => {
    expect(hi.filter((key) => !en.includes(key))).toEqual([]);
    expect(en.filter((key) => !hi.includes(key))).toEqual([]);
  });

  it('has no empty strings', () => {
    for (const locale of ['hi', 'en'] as const) {
      for (const [key, value] of Object.entries(STRINGS[locale])) {
        expect(value.trim(), `${locale}.${key}`).not.toBe('');
      }
    }
  });

  it('falls back to English for a key a regional locale does not carry', () => {
    expect(t('ta', 'terms')).toBe(STRINGS.en.terms);
    expect(t('hi', 'terms')).toBe(STRINGS.hi.terms);
  });
});

describe('ad placements', () => {
  it('lists every placement the apps mount', () => {
    expect([...AD_PLACEMENTS]).toEqual([
      'list-banner',
      'story-sidebar',
      'chapter-end',
      'interstitial',
      'feed-inline',
      'bot-inline',
      'rewarded',
    ]);
  });
});

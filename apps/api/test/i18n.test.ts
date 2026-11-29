import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AD_PLACEMENTS, STRINGS, t } from '@qisso/shared';

const DEVANAGARI = /[\u0900-\u097F]/;

/** Legal copy is a Hindi document; the date and when tables key their text by locale. */
const HINDI_BY_DESIGN = ['pages/Legal.tsx', 'lib/format.ts', 'lib/time.ts'];

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return entry === 'node_modules' ? [] : sources(path);
    return /\.tsx?$/.test(entry) ? [path] : [];
  });
}

const hi = Object.keys(STRINGS.hi);
const en = Object.keys(STRINGS.en);

describe('i18n', () => {
  it('keeps Hindi and English on the same key set', () => {
    expect(hi.filter((key) => !en.includes(key))).toEqual([]);
    expect(en.filter((key) => !hi.includes(key))).toEqual([]);
  });

  it('keeps the English table in Latin script', () => {
    const devanagari = Object.entries(STRINGS.en).filter(([, value]) =>
      /[\u0900-\u097F]/.test(value),
    );
    expect(devanagari).toEqual([]);
  });

  it('resolves every key in every locale', () => {
    const locales = Object.keys(STRINGS);
    const unresolved = locales.flatMap((locale) =>
      en
        .filter((key) => t(locale, key as keyof typeof STRINGS.en).trim() === '')
        .map((key) => `${locale}.${key}`),
    );
    expect(unresolved).toEqual([]);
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

  it('uses the singular entry when a count is one', () => {
    expect(t('en', 'partsCount', { count: 1 })).toBe('1 part');
    expect(t('en', 'partsCount', { count: 2 })).toBe('2 parts');
    expect(t('en', 'followers', { count: 1 })).toBe('Follower');
    expect(t('hi', 'acrossStoriesHint', { count: 1 })).toBe('1 कहानी पर');
    expect(t('hi', 'storiesReadCount', { count: 1 })).toBe('1 कहानी पढ़ी');
    expect(t('en', 'wTxCount', { count: 1 })).toBe('1 transaction');
    expect(t('en', 'partsCount')).toBe('{count} parts');
  });
});

describe('screen copy', () => {
  it('leaves no Hindi literals in the web and mobile screens', () => {
    const root = join(__dirname, '..', '..', '..');
    const offenders = [
      ...sources(join(root, 'apps', 'web', 'src')),
      ...sources(join(root, 'apps', 'mobile', 'app')),
      ...sources(join(root, 'apps', 'mobile', 'src')),
    ]
      .filter((path) => !HINDI_BY_DESIGN.some((allowed) => path.endsWith(allowed)))
      .flatMap((path) =>
        readFileSync(path, 'utf8')
          .split('\n')
          .map((line, index) => ({ line: line.trim(), number: index + 1 }))
          .filter(({ line }) => DEVANAGARI.test(line) && !line.startsWith('//') && !line.startsWith('*'))
          .map(({ number }) => `${path.split('apps/')[1]}:${number}`),
      );
    expect(offenders).toEqual([]);
  });
});

describe('ad placements', () => {
  it('lists every placement the apps mount', () => {
    expect([...AD_PLACEMENTS]).toEqual([
      'home-feed',
      'explore',
      'category',
      'story-details',
      'chapter-end',
      'rewarded',
      'app-open',
    ]);
  });
});

import { useSyncExternalStore } from 'react';
import {
  CATEGORIES,
  ECONOMY,
  LANGUAGES,
  findGiftSticker,
  type Locale,
  type StringKey,
} from '@qisso/shared';

let labelLocale: Locale = 'en';

const labelListeners = new Set<() => void>();

/** Category names are the one label set that does not go through `t()`. */
export function setLabelLocale(locale: Locale) {
  if (locale === labelLocale) return;
  labelLocale = locale;
  for (const notify of labelListeners) notify();
}

/** Subscribes a component to locale changes for the label sets outside `t()`. */
export function useLabelLocale(): Locale {
  return useSyncExternalStore(
    (notify) => {
      labelListeners.add(notify);
      return () => {
        labelListeners.delete(notify);
      };
    },
    () => labelLocale,
  );
}

/** Modules without React context (fetch and checkout errors) read the locale from here. */
export function uiLocale(): Locale {
  return labelLocale;
}

/** Shelves the admin added or renamed, so a new slug reads properly everywhere. */
const serverCategories = new Map<string, { label: string; english: string }>();

export function registerCategoryLabels(
  categories: Array<{ slug: string; label: string; english: string }>,
) {
  for (const category of categories) {
    serverCategories.set(category.slug, { label: category.label, english: category.english });
  }
}

/** Labels the server added to the catalogue, so admin-added codes read properly. */
const serverLabels = new Map<string, string>();

export function registerLanguageLabels(languages: Array<{ code: string; label: string }>) {
  for (const language of languages) serverLabels.set(language.code, language.label);
}

export function languageLabel(code: string): string {
  return (
    serverLabels.get(code) ?? LANGUAGES.find((l) => l.code === code)?.label ?? code
  );
}

export function categoryLabel(slug: string): string {
  const category = serverCategories.get(slug) ?? CATEGORIES.find((c) => c.slug === slug);
  if (!category) return slug;
  return labelLocale === 'hi' ? category.label : category.english;
}

/** Support stickers carry a Hindi label and an English one, like categories. */
export function stickerLabel(id: string | null, fallback?: string | null): string {
  const sticker = id ? findGiftSticker(id) : undefined;
  if (!sticker) return fallback ?? '';
  return labelLocale === 'hi' ? sticker.label : sticker.english;
}

/** Ad placements, shared by the dashboard and the admin ads tab. */
export const PLACEMENT_LABEL: Record<string, StringKey> = {
  'home-feed': 'placementHomeFeed',
  explore: 'placementExplore',
  category: 'placementCategory',
  'story-details': 'placementStoryDetails',
  'chapter-end': 'placementChapterEnd',
  rewarded: 'placementRewarded',
  'app-open': 'placementAppOpen',
};

export function rupees(paise: number): string {
  return `₹${(paise / 100).toFixed(0)}`;
}

/** Coin balances and earnings in rupees, priced by `ECONOMY.coinValueInPaise`. */
export function coinRupees(coins: number): string {
  return rupees(coins * ECONOMY.coinValueInPaise);
}

const RELATIVE_DATE = {
  hi: {
    today: 'आज',
    yesterday: 'कल',
    days: (n: number) => `${n} दिन पहले`,
    months: (n: number) => `${n} महीने पहले`,
    years: (n: number) => `${n} साल पहले`,
  },
  en: {
    today: 'Today',
    yesterday: 'Yesterday',
    days: (n: number) => `${n} days ago`,
    months: (n: number) => `${n} months ago`,
    years: (n: number) => `${n} years ago`,
  },
};

export function relativeDate(iso: string | null): string {
  if (!iso) return '';
  const words = labelLocale === 'hi' ? RELATIVE_DATE.hi : RELATIVE_DATE.en;
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (days <= 0) return words.today;
  if (days === 1) return words.yesterday;
  if (days < 30) return words.days(days);
  const months = Math.floor(days / 30);
  if (months < 12) return words.months(months);
  return words.years(Math.floor(months / 12));
}

export function compactNumber(value: number): string {
  if (value < 1000) return String(value);
  if (value < 100_000) return `${(value / 1000).toFixed(1)}K`;
  return `${(value / 100_000).toFixed(1)}L`;
}

export function initials(name: string): string {
  return name.trim().slice(0, 2);
}

/** Deterministic cover gradient so a story without artwork still looks composed. */
export function coverGradient(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) % 360;
  // Dark duotones drawn from the brand palette: teal, coral, gold and graphite.
  const palettes = [
    ['#08353d', '#14b8d0'],
    ['#4a1f21', '#ff5f63'],
    ['#43310d', '#f5b301'],
    ['#16181c', '#4b525c'],
    ['#071f24', '#38cfe4'],
  ];
  const pair = palettes[hash % palettes.length]!;
  return `linear-gradient(140deg, ${pair[0]} 0%, ${pair[1]} 100%)`;
}

/** Countdown as hh:mm:ss — the free-unlock timer never runs past a day. */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return [hours, minutes, seconds].map((part) => String(part).padStart(2, '0')).join(':');
}

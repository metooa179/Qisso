import { CATEGORIES, LANGUAGES, type Locale } from '@katha/shared';

let labelLocale: Locale = 'hi';

/** Category names are the one label set that does not go through `t()`. */
export function setLabelLocale(locale: Locale) {
  labelLocale = locale;
}

export function languageLabel(code: string): string {
  return LANGUAGES.find((l) => l.code === code)?.label ?? code;
}

export function categoryLabel(slug: string): string {
  const category = CATEGORIES.find((c) => c.slug === slug);
  if (!category) return slug;
  return labelLocale === 'hi' ? category.label : category.english;
}

export function rupees(paise: number): string {
  return `₹${(paise / 100).toFixed(0)}`;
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
  const palettes = [
    ['#8f4015', '#d2711f'],
    ['#4a6940', '#7a9a6a'],
    ['#3a2e21', '#8d7455'],
    ['#602d16', '#e08c3a'],
    ['#271f17', '#6b563d'],
  ];
  const pair = palettes[hash % palettes.length]!;
  return `linear-gradient(140deg, ${pair[0]} 0%, ${pair[1]} 100%)`;
}

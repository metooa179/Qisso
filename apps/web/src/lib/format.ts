import { CATEGORIES, LANGUAGES } from '@katha/shared';

export function languageLabel(code: string): string {
  return LANGUAGES.find((l) => l.code === code)?.label ?? code;
}

export function categoryLabel(slug: string): string {
  return CATEGORIES.find((c) => c.slug === slug)?.label ?? slug;
}

export function rupees(paise: number): string {
  return `₹${(paise / 100).toFixed(0)}`;
}

export function relativeDate(iso: string | null): string {
  if (!iso) return '';
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (days <= 0) return 'आज';
  if (days === 1) return 'कल';
  if (days < 30) return `${days} दिन पहले`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months} महीने पहले`;
  return `${Math.floor(months / 12)} साल पहले`;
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

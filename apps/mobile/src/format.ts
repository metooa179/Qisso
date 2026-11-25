import { CATEGORIES, LANGUAGES } from '@qisso/shared';

export function languageLabel(code: string): string {
  return LANGUAGES.find((language) => language.code === code)?.label ?? code;
}

export function categoryLabel(slug: string): string {
  return CATEGORIES.find((category) => category.slug === slug)?.label ?? slug;
}

export function compactNumber(value: number): string {
  if (value >= 100000) return `${(value / 100000).toFixed(1)}L`;
  if (value >= 1000) return `${(value / 1000).toFixed(1)}k`;
  return String(value);
}

export function relativeDate(iso: string | null): string {
  if (!iso) return 'अभी';
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  if (days <= 0) return 'आज';
  if (days === 1) return 'कल';
  if (days < 30) return `${days} दिन पहले`;
  return new Date(iso).toLocaleDateString('hi-IN');
}

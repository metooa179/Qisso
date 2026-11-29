import { CATEGORIES, ECONOMY, LANGUAGES, t, type Locale } from '@qisso/shared';

let labelLocale: Locale = 'en';

/** Category and date labels are the few strings that do not go through `t()`. */
export function setLabelLocale(locale: Locale) {
  labelLocale = locale;
}

/** Modules without React context (fetch errors, offline notices) read the locale here. */
export function uiLocale(): Locale {
  return labelLocale;
}

/** Coins are minted at ₹1 each, priced by `ECONOMY.coinValueInPaise`. */
export function coinRupees(coins: number): string {
  return `₹${((coins * ECONOMY.coinValueInPaise) / 100).toFixed(0)}`;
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
  return serverLabels.get(code) ?? LANGUAGES.find((language) => language.code === code)?.label ?? code;
}

export function categoryLabel(slug: string): string {
  const category = serverCategories.get(slug) ?? CATEGORIES.find((entry) => entry.slug === slug);
  if (!category) return slug;
  return labelLocale === 'hi' ? category.label : category.english;
}

/** Dates follow the UI language, not the device. */
export function dateLocale(): string {
  return labelLocale === 'hi' ? 'hi-IN' : 'en-IN';
}

export function compactNumber(value: number): string {
  if (value >= 100000) return `${(value / 100000).toFixed(1)}L`;
  if (value >= 1000) return `${(value / 1000).toFixed(1)}k`;
  return String(value);
}

export function relativeDate(iso: string | null): string {
  if (!iso) return t(labelLocale, 'justNow');
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  if (days <= 0) return t(labelLocale, 'today');
  if (days === 1) return t(labelLocale, 'yesterday');
  if (days < 30) return t(labelLocale, 'daysAgo', { n: days });
  return new Date(iso).toLocaleDateString(labelLocale === 'hi' ? 'hi-IN' : 'en-IN');
}

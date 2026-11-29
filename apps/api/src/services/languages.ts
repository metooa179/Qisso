import {
  CONTENT_LANGUAGE_CODES,
  LANGUAGES,
  SYSTEM_LANGUAGES,
  type LanguageView,
} from '@qisso/shared';
import { prisma } from '../lib/db.js';
import { badRequest } from '../lib/errors.js';

const CONTENT = new Set<string>(CONTENT_LANGUAGE_CODES);
const SYSTEM = new Set<string>(SYSTEM_LANGUAGES.map((language) => language.code));

let seeded = false;

/**
 * Writes the shipped catalogue into the table once. Rows the admin has since
 * renamed or switched off are left alone: the constants are a starting point,
 * not an override.
 */
export async function ensureLanguages(): Promise<void> {
  if (seeded) return;
  const existing = await prisma.language.findMany({ select: { code: true } });
  const known = new Set(existing.map((row) => row.code));
  seeded = true;
  const missing = LANGUAGES.filter((language) => !known.has(language.code));
  if (missing.length === 0) return;

  await prisma.language.createMany({
    data: missing.map((language) => ({
      code: language.code,
      label: language.label,
      english: language.english,
      rtl: language.rtl,
      content: CONTENT.has(language.code),
      sortOrder: LANGUAGES.findIndex((entry) => entry.code === language.code) + 1,
    })),
  });
}

export function languageView(row: {
  code: string;
  label: string;
  english: string;
  rtl: boolean;
  content: boolean;
  enabled: boolean;
}): LanguageView {
  return {
    code: row.code,
    label: row.label,
    english: row.english,
    rtl: row.rtl,
    content: row.content,
    enabled: row.enabled,
  };
}

/** Enabled rows in display order; what every picker and filter offers. */
export async function enabledLanguages(): Promise<LanguageView[]> {
  await ensureLanguages();
  const rows = await prisma.language.findMany({
    where: { enabled: true },
    orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
  });
  return rows.map(languageView);
}

/** The writing catalogue: enabled rows a writer may file a story under. */
export async function contentLanguages(): Promise<LanguageView[]> {
  const rows = await enabledLanguages();
  return rows.filter((row) => row.content);
}

/** Interface languages stay Hindi and English until those strings exist. */
export function systemLanguages(): LanguageView[] {
  return LANGUAGES.filter((language) => SYSTEM.has(language.code)).map((language) => ({
    code: language.code,
    label: language.label,
    english: language.english,
    rtl: language.rtl,
    content: true,
    enabled: true,
  }));
}

/**
 * Guards every write that names a language. A code the catalogue does not know,
 * or one the admin switched off, is a 400 rather than a story nobody can find.
 */
export async function assertContentLanguage(code: string): Promise<void> {
  await ensureLanguages();
  const row = await prisma.language.findUnique({ where: { code } });
  if (!row || !row.enabled || !row.content) {
    throw badRequest('unknown_language', `"${code}" is not an available language`);
  }
}

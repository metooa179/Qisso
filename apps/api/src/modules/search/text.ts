/**
 * Query text handling for search (PRD §28).
 *
 * Everything here is pure: the same input always produces the same terms, which
 * is what makes ranking reproducible and the tests readable.
 */

/** Lowercase, collapse runs of whitespace, drop a leading `#` from a tag query. */
export function normalizeQuery(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^#/, '');
}

/** Words the ranker scores separately. Single characters are noise in both scripts. */
export function queryTokens(normalized: string): string[] {
  return normalized
    .split(' ')
    .map((token) => token.replace(/^[^\p{L}\p{N}\p{M}]+|[^\p{L}\p{N}\p{M}]+$/gu, ''))
    .filter((token) => token.length > 0);
}

/**
 * Devanagari inflections change the last vowel sign, so "दीया", "दीये" and
 * "दीयों" share the stem "दीय". Searching that stem as well is what lets a
 * reader find "दीये की रात" by typing "दीया" without a full stemmer.
 */
export function stemVariants(tokens: string[]): string[] {
  const stems: string[] = [];
  for (const token of tokens) {
    const stem = token.replace(/[\u0900-\u0903\u093A-\u094F\u0951-\u0957\u0962\u0963]+$/u, '');
    // Two letters are too short to stand alone: "भी" would become "भ".
    if (stem.length >= 3 && stem !== token && !stems.includes(stem)) stems.push(stem);
  }
  return stems;
}

/** A synonym row stores its expansions as typed, comma separated. */
export function parseExpansion(raw: string): string[] {
  return raw
    .split(',')
    .map((part) => normalizeQuery(part))
    .filter(Boolean);
}

/**
 * Add synonym expansions to the tokens the ranker will try.
 *
 * `via` remembers which typed token produced an expansion so the result list can
 * say "found via कहानी" instead of pretending the reader typed it.
 */
export function expandTerms(
  tokens: string[],
  synonyms: Map<string, string[]>,
  cap: number,
): { terms: string[]; via: Map<string, string> } {
  const terms = [...tokens];
  const via = new Map<string, string>();
  for (const token of tokens) {
    for (const expansion of synonyms.get(token) ?? []) {
      if (terms.length >= tokens.length + cap) return { terms, via };
      if (terms.includes(expansion)) continue;
      terms.push(expansion);
      via.set(expansion, token);
    }
  }
  return { terms, via };
}

/**
 * How strongly `needle` appears in `haystack`, from 1 (the whole field) to 0.
 * A word-boundary hit outranks a mid-word one so "रात" does not drown in "भरात".
 */
export function matchStrength(haystack: string, needle: string): number {
  if (!haystack || !needle) return 0;
  const hay = haystack.toLowerCase();
  if (hay === needle) return 1;
  if (hay.startsWith(needle)) return 0.8;
  const words = hay.split(/[^\p{L}\p{N}\p{M}]+/u).filter(Boolean);
  if (words.includes(needle)) return 0.7;
  if (words.some((word) => word.startsWith(needle))) return 0.6;
  if (hay.includes(needle)) return 0.4;
  return 0;
}

/** The best strength any token reaches in a field, plus which token it was. */
export function bestMatch(
  field: string | null | undefined,
  terms: string[],
): { strength: number; term: string | null } {
  let strength = 0;
  let term: string | null = null;
  for (const candidate of terms) {
    const value = matchStrength(field ?? '', candidate);
    if (value > strength) {
      strength = value;
      term = candidate;
    }
  }
  return { strength, term };
}

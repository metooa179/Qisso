import { useEffect, useState } from 'react';
import {
  CONTENT_LANGUAGES,
  SYSTEM_LANGUAGES,
  type LanguageCatalogueView,
  type LanguageView,
} from '@qisso/shared';
import { api } from './api';
import { registerLanguageLabels } from './format';

/** The shipped catalogue, used until the server answers and if the call fails. */
const FALLBACK: LanguageCatalogueView = {
  system: SYSTEM_LANGUAGES.map((language) => ({
    code: language.code,
    label: language.label,
    english: language.english,
    rtl: false,
    content: true,
    enabled: true,
  })),
  content: CONTENT_LANGUAGES.map((language) => ({
    code: language.code,
    label: language.label,
    english: language.english,
    rtl: language.rtl,
    content: true,
    enabled: true,
  })),
};

let cached: LanguageCatalogueView | null = null;
let inflight: Promise<LanguageCatalogueView> | null = null;

/** One fetch per page load; an admin-added language shows up without a release. */
export async function loadLanguages(): Promise<LanguageCatalogueView> {
  if (cached) return cached;
  if (!inflight) {
    inflight = api
      .languages()
      .then((catalogue) => {
        cached = catalogue;
        registerLanguageLabels(catalogue.content);
        return catalogue;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

export function useLanguages(): LanguageCatalogueView {
  const [catalogue, setCatalogue] = useState<LanguageCatalogueView>(cached ?? FALLBACK);

  useEffect(() => {
    if (cached) return;
    let alive = true;
    void loadLanguages()
      .then((next) => {
        if (alive) setCatalogue(next);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  return catalogue;
}

export function useContentLanguages(): LanguageView[] {
  return useLanguages().content;
}

/** Drops the cache so an admin edit is visible without a reload. */
export function refreshLanguages(): void {
  cached = null;
}

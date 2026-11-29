import { useEffect, useState } from 'react';
import {
  CATEGORIES,
  CATEGORY_GROUPS,
  type CategoryCatalogueView,
  type CategoryView,
} from '@qisso/shared';
import { api } from './api';
import { registerCategoryLabels } from './format';

/** The shipped catalogue, used until the server answers and if the call fails. */
const FALLBACK: CategoryCatalogueView = {
  all: CATEGORIES.map((category, index) => ({
    slug: category.slug,
    label: category.label,
    english: category.english,
    group: category.group,
    sortOrder: index + 1,
    active: true,
    storyCount: 0,
  })),
  groups: CATEGORY_GROUPS.map((group) => ({
    slug: group.slug,
    label: group.label,
    english: group.english,
    categories: CATEGORIES.filter((category) => category.group === group.slug).map(
      (category, index): CategoryView => ({
        slug: category.slug,
        label: category.label,
        english: category.english,
        group: category.group,
        sortOrder: index + 1,
        active: true,
        storyCount: 0,
      }),
    ),
  })),
};

let cached: CategoryCatalogueView | null = null;
let inflight: Promise<CategoryCatalogueView> | null = null;

/** One fetch per app launch; an admin-added shelf shows up without a release. */
export async function loadCategories(): Promise<CategoryCatalogueView> {
  if (cached) return cached;
  if (!inflight) {
    inflight = api
      .categories()
      .then((catalogue) => {
        cached = catalogue;
        registerCategoryLabels(catalogue.all);
        return catalogue;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

export function useCategories(): CategoryCatalogueView {
  const [catalogue, setCatalogue] = useState(cached ?? FALLBACK);

  useEffect(() => {
    if (cached) return;
    let alive = true;
    void loadCategories()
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

/** The shelves a writer or reader may pick from, in catalogue order. */
export function useShelves(): CategoryView[] {
  return useCategories().all;
}

/** Drops the cache so an admin edit is visible without a reload. */
export function refreshCategories(): void {
  cached = null;
}

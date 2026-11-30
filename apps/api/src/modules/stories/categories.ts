import { STORY_READABLE_STATUS, CATEGORIES, CATEGORY_GROUPS, type CategoryCatalogueView, type CategoryGroupView, type CategoryView } from '@qisso/shared';
import { REFERENCE_TTL_SECONDS, cacheRemember, referenceKeys } from '../../lib/cache.js';
import { prisma } from '../../lib/db.js';
import { badRequest } from '../../lib/errors.js';

let seeded = false;

/**
 * Writes the shipped catalogue into the table once. Rows the admin has since
 * renamed or switched off are left alone: the constants are a starting point,
 * not an override, or every deploy would undo the panel.
 */
export async function ensureCategories(): Promise<void> {
  if (seeded) return;
  const existing = await prisma.category.findMany({ select: { slug: true } });
  const known = new Set(existing.map((row) => row.slug));
  seeded = true;
  const missing = CATEGORIES.filter((category) => !known.has(category.slug));
  if (missing.length === 0) return;

  await prisma.category.createMany({
    data: missing.map((category) => ({
      slug: category.slug,
      label: category.label,
      english: category.english,
      group: category.group,
      sortOrder: CATEGORIES.findIndex((entry) => entry.slug === category.slug) + 1,
    })),
  });
}

type CategoryRow = {
  slug: string;
  label: string;
  english: string;
  group: string;
  sortOrder: number;
  active: boolean;
};

function toView(row: CategoryRow, storyCount: number): CategoryView {
  return {
    slug: row.slug,
    label: row.label,
    english: row.english,
    group: row.group,
    sortOrder: row.sortOrder,
    active: row.active,
    storyCount,
  };
}

/**
 * The catalogue as the client draws it: groups in PRD order, shelves in their
 * own order, each carrying how many published stories sit on it. Inactive
 * shelves are dropped unless an admin asked for them.
 */
export async function categoryCatalogue(options: { includeInactive?: boolean } = {}) {
  // The reader-facing catalogue is the same for everyone; staff see inactive rows
  // too, so only the public shape is cached.
  if (!options.includeInactive) {
    return cacheRemember(referenceKeys.categories, REFERENCE_TTL_SECONDS, () =>
      buildCatalogue(options),
    );
  }
  return buildCatalogue(options);
}

async function buildCatalogue(options: { includeInactive?: boolean } = {}) {
  await ensureCategories();
  const rows = await prisma.category.findMany({
    where: options.includeInactive ? {} : { active: true },
    orderBy: [{ sortOrder: 'asc' }, { slug: 'asc' }],
  });

  const counts = await prisma.storyCategory.groupBy({
    by: ['slug'],
    _count: { slug: true },
    where: { story: { status: { in: [...STORY_READABLE_STATUS] } } },
  });
  const bySlug = new Map(counts.map((row) => [row.slug, row._count.slug]));

  const all = rows.map((row) => toView(row, bySlug.get(row.slug) ?? 0));
  const knownGroups = new Set<string>(CATEGORY_GROUPS.map((group) => group.slug));
  const groups: CategoryGroupView[] = CATEGORY_GROUPS.map((group) => ({
    slug: group.slug,
    label: group.label,
    english: group.english,
    categories: all.filter((category) => category.group === group.slug),
  }));
  // A shelf filed under a group the release does not know (an old slug kept
  // alive by an admin) still has to appear somewhere, or it becomes invisible.
  const orphans = all.filter((category) => !knownGroups.has(category.group));
  if (orphans.length > 0) {
    groups.push({ slug: 'other', label: 'अन्य', english: 'Other', categories: orphans });
  }

  return { groups, all } satisfies CategoryCatalogueView;
}

/**
 * Guards every write that files a story under a shelf. A slug the catalogue does
 * not know, or one the admin switched off, is a 400 rather than a story that
 * disappears from browse.
 */
export async function assertCategories(slugs: string[]): Promise<void> {
  await ensureCategories();
  const rows = await prisma.category.findMany({
    where: { slug: { in: slugs } },
    select: { slug: true, active: true },
  });
  const bySlug = new Map(rows.map((row) => [row.slug, row.active]));
  for (const slug of slugs) {
    const active = bySlug.get(slug);
    if (active === undefined) {
      throw badRequest('unknown_category', `"${slug}" is not in the shelf catalogue`);
    }
    if (!active) {
      throw badRequest('category_disabled', `"${slug}" is switched off; pick another shelf`);
    }
  }
}

/** Drops the in-process seed flag, so a test can rebuild the table. */
export function resetCategoryCache(): void {
  seeded = false;
}

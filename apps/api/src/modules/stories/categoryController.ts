import type { FastifyInstance } from 'fastify';
import { STORY_READABLE_STATUS, adminCategoryCreateSchema, adminCategoryUpdateSchema, canAdmin, type CategoryView } from '@qisso/shared';
import { prisma } from '../../lib/db.js';
import { audit, requireCapability } from '../../lib/admin.js';
import { parse } from '../../lib/http.js';
import { conflict, notFound } from '../../lib/errors.js';
import { cacheForget, referenceKeys } from '../../lib/cache.js';
import { categoryCatalogue, ensureCategories } from './categories.js';

function view(
  row: {
    slug: string;
    label: string;
    english: string;
    group: string;
    sortOrder: number;
    active: boolean;
  },
  storyCount: number,
): CategoryView {
  return { ...row, storyCount };
}

async function storyCountFor(slug: string): Promise<number> {
  return prisma.storyCategory.count({
    where: { slug, story: { status: { in: [...STORY_READABLE_STATUS] } } },
  });
}

/**
 * The shelf catalogue and the reader's subscriptions to it. The catalogue lives
 * in the database, so an admin adds or renames a shelf without a release; the
 * constants in @qisso/shared are only the seed.
 */
export async function categoryRoutes(app: FastifyInstance): Promise<void> {
  app.get('/categories', async (req) => {
    const { all } = req.query as { all?: string };
    const wantsAll = all === '1' || all === 'true';
    if (!wantsAll) return categoryCatalogue();
    // Inactive shelves are staff-only: a reader cannot file or filter by one.
    const auth = await app.authenticate(req).catch(() => null);
    return categoryCatalogue({ includeInactive: Boolean(auth && canAdmin(auth.role, 'CONTENT')) });
  });

  app.post('/admin/categories', async (req) => {
    await app.authenticate(req);
    const input = parse(adminCategoryCreateSchema, req.body);
    const actor = await requireCapability(app, req, 'CONTENT');
    await ensureCategories();

    const existing = await prisma.category.findUnique({ where: { slug: input.slug } });
    if (existing) throw conflict('category_exists', `"${input.slug}" already exists`);

    const highest = await prisma.category.aggregate({ _max: { sortOrder: true } });
    const created = await prisma.category.create({
      data: { ...input, sortOrder: input.sortOrder ?? (highest._max.sortOrder ?? 0) + 1 },
    });
    await audit(actor.id, 'category.create', 'category', created.slug, {
      label: created.label,
      group: created.group,
    });
    await cacheForget(referenceKeys.categories);
    return view(created, 0);
  });

  app.patch('/admin/categories/:slug', async (req) => {
    await app.authenticate(req);
    const { slug } = req.params as { slug: string };
    const input = parse(adminCategoryUpdateSchema, req.body);
    const actor = await requireCapability(app, req, 'CONTENT');
    await ensureCategories();

    const row = await prisma.category.findUnique({ where: { slug } });
    if (!row) throw notFound('No such shelf');

    const updated = await prisma.category.update({ where: { slug }, data: input });
    await audit(actor.id, 'category.update', 'category', slug, input);
    await cacheForget(referenceKeys.categories);
    return view(updated, await storyCountFor(slug));
  });

  app.get('/categories/following', async (req) => {
    const auth = await app.authenticate(req);
    const rows = await prisma.categoryFollow.findMany({
      where: { userId: auth.id },
      orderBy: { createdAt: 'asc' },
      select: { slug: true },
    });
    return { slugs: rows.map((row) => row.slug) };
  });

  /** Toggle, like the author follow edge, so a double tap cannot create duplicates. */
  app.post('/categories/:slug/follow', async (req) => {
    const auth = await app.authenticate(req);
    const { slug } = req.params as { slug: string };
    await ensureCategories();
    const shelf = await prisma.category.findUnique({ where: { slug } });
    if (!shelf || !shelf.active) throw notFound('Category not found');

    const existing = await prisma.categoryFollow.findUnique({
      where: { userId_slug: { userId: auth.id, slug } },
    });
    if (existing) {
      await prisma.categoryFollow.delete({ where: { id: existing.id } });
    } else {
      await prisma.categoryFollow.create({ data: { userId: auth.id, slug } });
    }

    const followedCount = await prisma.categoryFollow.count({ where: { userId: auth.id } });
    return { following: !existing, followedCount };
  });
}

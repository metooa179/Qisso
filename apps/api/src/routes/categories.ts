import type { FastifyInstance } from 'fastify';
import { CATEGORY_SLUGS } from '@qisso/shared';
import { prisma } from '../lib/db.js';
import { notFound } from '../lib/errors.js';

const KNOWN_SLUGS = new Set<string>(CATEGORY_SLUGS);

/** Shelf subscriptions: the reader's own list of shelves for the ranked feed. */
export async function categoryRoutes(app: FastifyInstance): Promise<void> {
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
    if (!KNOWN_SLUGS.has(slug)) throw notFound('Category not found');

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

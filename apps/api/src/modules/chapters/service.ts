import type { FastifyInstance, FastifyRequest } from 'fastify';
import { hasRole } from '@qisso/shared';
import { prisma } from '../../lib/db.js';
import { forbidden, notFound } from '../../lib/errors.js';

export async function requireOwnedChapter(app: FastifyInstance, req: FastifyRequest, id: string) {
  const auth = await app.authenticate(req);
  const chapter = await prisma.chapter.findUnique({
    where: { id },
    include: { story: { select: { id: true, slug: true, title: true, authorId: true } } },
  });
  if (!chapter) throw notFound('Chapter not found');
  if (chapter.story.authorId !== auth.id && !hasRole(auth.role, ['ADMIN'])) throw forbidden();
  return chapter;
}

/** Status changes carry their own dates: scheduling needs one, publishing clears it. */

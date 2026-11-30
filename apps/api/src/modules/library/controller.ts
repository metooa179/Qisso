import type { FastifyInstance } from 'fastify';
import { READING_LIST_LIMITS, readingListItemSchema, readingListSchema, readingListUpdateSchema, type ReadingListSummary } from '@qisso/shared';
import { prisma } from '../../lib/db.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { parse } from '../../lib/http.js';
import { libraryViews, listItemViews } from './service.js';
import { toStorySummary } from '../../lib/serialize.js';
import { storyInclude } from '../stories/service.js';

type ListRow = {
  id: string;
  name: string;
  description: string | null;
  updatedAt: Date;
  items: { story: { coverUrl: string | null } }[];
  _count: { items: number };
};

/** One shape for the card everywhere: counts, not the whole shelf. */
function toSummary(row: ListRow): ReadingListSummary {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    itemCount: row._count.items,
    covers: row.items
      .map((item) => item.story.coverUrl)
      .filter((url): url is string => Boolean(url)),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const summaryInclude = {
  items: {
    take: 4,
    orderBy: { addedAt: 'desc' as const },
    select: { story: { select: { coverUrl: true } } },
  },
  _count: { select: { items: true } },
};

/** Lists are private; a foreign id answers 404 rather than confirming it exists. */
async function ownList(userId: string, id: string) {
  const list = await prisma.readingList.findFirst({ where: { id, userId } });
  if (!list) throw notFound('List not found');
  return list;
}

export async function readingListRoutes(app: FastifyInstance): Promise<void> {
  app.get('/me/lists', async (req) => {
    const auth = await app.authenticate(req);
    const rows = await prisma.readingList.findMany({
      where: { userId: auth.id },
      include: summaryInclude,
      orderBy: { updatedAt: 'desc' },
    });
    return rows.map(toSummary);
  });

  app.post('/me/lists', async (req, reply) => {
    const auth = await app.authenticate(req);
    const input = parse(readingListSchema, req.body);

    const count = await prisma.readingList.count({ where: { userId: auth.id } });
    if (count >= READING_LIST_LIMITS.lists) {
      throw conflict('list_limit', `You can keep ${READING_LIST_LIMITS.lists} lists`);
    }

    const row = await prisma.readingList.create({
      data: {
        userId: auth.id,
        name: input.name,
        description: input.description?.trim() ? input.description.trim() : null,
      },
      include: summaryInclude,
    });
    reply.code(201);
    return toSummary(row);
  });

  app.patch('/me/lists/:id', async (req) => {
    const auth = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const input = parse(readingListUpdateSchema, req.body);
    await ownList(auth.id, id);

    const row = await prisma.readingList.update({
      where: { id },
      data: {
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(input.description === undefined
          ? {}
          : { description: input.description?.trim() ? input.description.trim() : null }),
      },
      include: summaryInclude,
    });
    return toSummary(row);
  });

  app.delete('/me/lists/:id', async (req) => {
    const auth = await app.authenticate(req);
    const { id } = req.params as { id: string };
    await ownList(auth.id, id);
    await prisma.readingList.delete({ where: { id } });
    return { deleted: true };
  });

  app.get('/me/lists/:id', async (req) => {
    const auth = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const list = await prisma.readingList.findFirst({
      where: { id, userId: auth.id },
      include: {
        items: {
          orderBy: { addedAt: 'desc' },
          include: { story: { include: storyInclude } },
        },
      },
    });
    if (!list) throw notFound('List not found');

    const items = await listItemViews(
      auth.id,
      list.items.map((item) => ({
        storyId: item.storyId,
        addedAt: item.addedAt,
        story: item.story,
      })),
    );
    return {
      list: {
        id: list.id,
        name: list.name,
        description: list.description,
        itemCount: items.length,
        covers: list.items
          .map((item) => item.story.coverUrl)
          .filter((url): url is string => Boolean(url)),
        updatedAt: list.updatedAt.toISOString(),
      },
      items,
    };
  });

  /** Adding a story twice is not an error: the shelf keeps one copy. */
  app.post('/me/lists/:id/items', async (req) => {
    const auth = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const input = parse(readingListItemSchema, req.body);
    await ownList(auth.id, id);

    const story = await prisma.story.findUnique({
      where: { id: input.storyId },
      select: { id: true, status: true },
    });
    if (!story || story.status === 'DRAFT') throw notFound('Story not found');

    const existing = await prisma.readingListItem.findUnique({
      where: { listId_storyId: { listId: id, storyId: story.id } },
    });
    if (!existing) {
      const count = await prisma.readingListItem.count({ where: { listId: id } });
      if (count >= READING_LIST_LIMITS.items) {
        throw badRequest('list_full', `A list holds up to ${READING_LIST_LIMITS.items} stories`);
      }
      await prisma.readingListItem.create({ data: { listId: id, storyId: story.id } });
      await prisma.readingList.update({ where: { id }, data: { updatedAt: new Date() } });
    }

    const itemCount = await prisma.readingListItem.count({ where: { listId: id } });
    return { added: !existing, itemCount };
  });

  app.delete('/me/lists/:id/items/:storyId', async (req) => {
    const auth = await app.authenticate(req);
    const { id, storyId } = req.params as { id: string; storyId: string };
    await ownList(auth.id, id);

    const result = await prisma.readingListItem.deleteMany({ where: { listId: id, storyId } });
    if (result.count > 0) {
      await prisma.readingList.update({ where: { id }, data: { updatedAt: new Date() } });
    }
    const itemCount = await prisma.readingListItem.count({ where: { listId: id } });
    return { removed: result.count > 0, itemCount };
  });

  app.get('/me/library', async (req) => {
    const auth = await app.authenticate(req);
    return libraryViews(auth.id);
  });

  /**
   * Off the continue-reading shelf only. The history row and the save stay, so a
   * reader who removes a story by mistake can still find it in both places.
   */
  app.delete('/me/library/:storyId', async (req) => {
    const auth = await app.authenticate(req);
    const { storyId } = req.params as { storyId: string };
    const existing = await prisma.readProgress.findUnique({
      where: { userId_storyId: { userId: auth.id, storyId } },
    });
    if (!existing) return { removed: false };
    await prisma.readProgress.delete({ where: { id: existing.id } });
    return { removed: true };
  });

  app.get('/me/unlocks', async (req) => {
    const auth = await app.authenticate(req);
    const rows = await prisma.unlock.findMany({
      where: { userId: auth.id },
      include: {
        chapter: {
          select: { id: true, index: true, title: true, story: { include: storyInclude } },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return rows.map((row) => ({
      chapterId: row.chapterId,
      chapterIndex: row.chapter.index,
      chapterTitle: row.chapter.title,
      coinsSpent: row.coinsSpent,
      unlockedAt: row.createdAt.toISOString(),
      story: toStorySummary(row.chapter.story),
    }));
  });
}

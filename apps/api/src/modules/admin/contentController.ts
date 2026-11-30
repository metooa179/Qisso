import type { FastifyInstance } from 'fastify';
import { isStoryReadable, adminBroadcastSchema, adminBulkStorySchema, adminChapterPatchSchema, adminStoryPublishSchema, adminStorySponsorSchema } from '@qisso/shared';
import { audit, requireCapability } from '../../lib/admin.js';
import { prisma } from '../../lib/db.js';
import { notFound } from '../../lib/errors.js';
import { parse } from '../../lib/http.js';
import { announceToUsers } from '../notifications/service.js';

interface SegmentFilter {
  where: Record<string, unknown>;
}

/** Segments are parsed, never interpolated: an unknown value is rejected before any query. */
function segmentFilter(segment: string): SegmentFilter | null {
  if (segment === 'all' || segment === '') return { where: { deletedAt: null, banned: false } };
  if (segment === 'writers') return { where: { deletedAt: null, banned: false, role: 'WRITER' } };
  if (segment === 'readers') return { where: { deletedAt: null, banned: false, role: 'READER' } };
  if (segment.startsWith('language:')) {
    const locale = segment.slice('language:'.length);
    if (!/^[a-z]{2}$/.test(locale)) return null;
    return { where: { deletedAt: null, banned: false, locale } };
  }
  if (segment.startsWith('tier:')) {
    const tier = segment.slice('tier:'.length);
    if (!['SILVER', 'GOLD', 'DIAMOND'].includes(tier)) return null;
    return {
      where: {
        deletedAt: null,
        banned: false,
        membership: { is: { tier, status: 'ACTIVE', expiresAt: { gt: new Date() } } },
      },
    };
  }
  return null;
}

export async function adminContentRoutes(app: FastifyInstance): Promise<void> {
  /** Chapter-level control, because one bad chapter should not unpublish a whole story. */
  app.patch('/admin/chapters/:id', async (req) => {
    const auth = await requireCapability(app, req, 'CONTENT');
    const { id } = req.params as { id: string };
    const input = parse(adminChapterPatchSchema, req.body);
    const chapter = await prisma.chapter.findUnique({ where: { id } });
    if (!chapter) throw notFound('Chapter not found');

    const updated = await prisma.chapter.update({
      where: { id },
      data: {
        status: input.status,
        publishedAt: input.status === 'PUBLISHED' ? (chapter.publishedAt ?? new Date()) : null,
      },
    });
    await audit(auth.id, input.status === 'PUBLISHED' ? 'CHAPTER_PUBLISHED' : 'CHAPTER_UNPUBLISHED', 'CHAPTER', id, {
      storyId: chapter.storyId,
      index: chapter.index,
    });
    return { id: updated.id, status: updated.status };
  });

  /** Bulk moderation: fifty take-downs in one call instead of fifty round trips. */
  app.post('/admin/stories/bulk', async (req) => {
    const auth = await requireCapability(app, req, 'CONTENT');
    const input = parse(adminBulkStorySchema, req.body);
    const stories = await prisma.story.findMany({
      where: { id: { in: input.ids } },
      select: { id: true, status: true },
    });
    if (stories.length === 0) throw notFound('No matching stories');

    const ids = stories.map((story) => story.id);
    const result = await prisma.story.updateMany({ where: { id: { in: ids } }, data: { status: input.status } });
    // The first readable state stamps the release date; later re-states keep the original.
    if (isStoryReadable(input.status)) {
      await prisma.story.updateMany({
        where: { id: { in: ids }, publishedAt: null },
        data: { publishedAt: new Date() },
      });
    }
    await audit(auth.id, 'STORIES_BULK_STATUS', 'STORY', input.ids.join(','), {
      status: input.status,
      count: result.count,
    });
    return { updated: result.count, ids: stories.map((story) => story.id), status: input.status };
  });

  /** Schedules a release or pins the story to the curated shelf. */
  app.patch('/admin/stories/:id/schedule', async (req) => {
    const auth = await requireCapability(app, req, 'CONTENT');
    const { id } = req.params as { id: string };
    const input = parse(adminStoryPublishSchema, req.body);
    const story = await prisma.story.findUnique({ where: { id } });
    if (!story) throw notFound('Story not found');

    const updated = await prisma.story.update({
      where: { id },
      data: {
        ...(input.publishAt === undefined
          ? {}
          : { publishAt: input.publishAt ? new Date(input.publishAt) : null }),
        ...(input.featuredRank === undefined ? {} : { featuredRank: input.featuredRank }),
      },
    });
    await audit(auth.id, 'STORY_SCHEDULED', 'STORY', id, {
      publishAt: updated.publishAt?.toISOString() ?? null,
      featuredRank: updated.featuredRank,
    });
    return {
      id: updated.id,
      publishAt: updated.publishAt?.toISOString() ?? null,
      featuredRank: updated.featuredRank,
    };
  });

  /**
   * Marks a placement as paid. The label rides with the story into every rail,
   * so the reader always knows what they are looking at.
   */
  app.post('/admin/stories/:id/sponsor', async (req) => {
    const auth = await requireCapability(app, req, 'CONTENT');
    const { id } = req.params as { id: string };
    const input = parse(adminStorySponsorSchema, req.body);
    const story = await prisma.story.findUnique({ where: { id }, select: { id: true } });
    if (!story) throw notFound('Story not found');

    const updated = await prisma.story.update({
      where: { id },
      data: {
        sponsored: input.sponsored,
        sponsorName: input.sponsored ? (input.sponsorName ?? null) : null,
      },
    });
    await audit(auth.id, 'STORY_SPONSORSHIP', 'STORY', id, {
      sponsored: updated.sponsored,
      sponsorName: updated.sponsorName,
    });
    return { id: updated.id, sponsored: updated.sponsored, sponsorName: updated.sponsorName };
  });

  /** How many people a segment reaches before anything is sent. */
  app.get('/admin/broadcast/preview', async (req) => {
    await requireCapability(app, req, 'CONTENT');
    const query = req.query as { segment?: string };
    const filter = segmentFilter(query.segment ?? 'all');
    if (!filter) throw notFound('Unknown segment');
    const recipients = await prisma.user.count({ where: filter.where });
    return { segment: query.segment ?? 'all', recipients };
  });

  /** Announcement to a segment: one inbox row per recipient, one push per device. */
  app.post('/admin/broadcast', async (req) => {
    const auth = await requireCapability(app, req, 'CONTENT');
    const input = parse(adminBroadcastSchema, req.body);
    const filter = segmentFilter(input.segment);
    if (!filter) throw notFound('Unknown segment');

    const recipients = await prisma.user.findMany({
      where: filter.where,
      select: { id: true },
    });
    if (recipients.length === 0) {
      const empty = await prisma.broadcast.create({
        data: {
          actorId: auth.id,
          title: input.title,
          body: input.body,
          href: input.href ?? null,
          segment: input.segment,
          recipients: 0,
          pushed: 0,
        },
      });
      return { id: empty.id, recipients: 0, pushed: 0 };
    }

    const ids = recipients.map((row) => row.id);
    const sent = await announceToUsers(ids, {
      title: input.title,
      body: input.body,
      href: input.href ?? null,
    });

    const broadcast = await prisma.broadcast.create({
      data: {
        actorId: auth.id,
        title: input.title,
        body: input.body,
        href: input.href ?? null,
        segment: input.segment,
        recipients: sent.delivered,
        pushed: sent.pushed,
      },
    });
    await audit(auth.id, 'BROADCAST_SENT', 'BROADCAST', broadcast.id, {
      segment: input.segment,
      recipients: sent.delivered,
      pushed: sent.pushed,
    });
    return { id: broadcast.id, recipients: sent.delivered, pushed: sent.pushed };
  });

  app.get('/admin/broadcasts', async (req) => {
    await requireCapability(app, req, 'CONTENT');
    const rows = await prisma.broadcast.findMany({ orderBy: { createdAt: 'desc' }, take: 30 });
    const actorIds = [...new Set(rows.map((row) => row.actorId))];
    const actors = await prisma.user.findMany({
      where: { id: { in: actorIds } },
      select: { id: true, displayName: true },
    });
    const actorById = new Map(actors.map((actor) => [actor.id, actor]));

    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      body: row.body,
      href: row.href,
      segment: row.segment,
      recipients: row.recipients,
      pushed: row.pushed,
      createdAt: row.createdAt.toISOString(),
      actor: actorById.get(row.actorId) ?? null,
    }));
  });
}

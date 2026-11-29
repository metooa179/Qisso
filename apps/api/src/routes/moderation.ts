import type { FastifyInstance } from 'fastify';
import { STORY_READABLE_STATUS, adminModerationSchema, reportSchema } from '@qisso/shared';
import { audit, requireCapability } from '../lib/admin.js';
import { prisma } from '../lib/db.js';
import { badRequest, notFound } from '../lib/errors.js';
import { parse } from '../lib/http.js';

const EXCERPT_LENGTH = 160;

function excerpt(text: string | null | undefined): string | null {
  if (!text) return null;
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > EXCERPT_LENGTH ? `${flat.slice(0, EXCERPT_LENGTH)}…` : flat;
}

/**
 * Shows what was reported, not just its id. A moderator who has to open another
 * screen for every report stops reading them.
 */
async function previewTarget(targetType: string, targetId: string) {
  if (targetType === 'STORY') {
    const story = await prisma.story.findUnique({
      where: { id: targetId },
      select: { title: true, slug: true, description: true },
    });
    if (!story) return { kind: 'MISSING' as const, title: 'Story deleted', excerpt: null, href: null };
    return {
      kind: 'STORY' as const,
      title: story.title,
      excerpt: excerpt(story.description),
      href: `/story/${story.slug}`,
    };
  }
  if (targetType === 'CHAPTER') {
    const chapter = await prisma.chapter.findUnique({
      where: { id: targetId },
      select: { title: true, body: true, story: { select: { slug: true } } },
    });
    if (!chapter) return { kind: 'MISSING' as const, title: 'Chapter deleted', excerpt: null, href: null };
    return {
      kind: 'CHAPTER' as const,
      title: chapter.title,
      excerpt: excerpt(chapter.body),
      href: `/story/${chapter.story.slug}`,
    };
  }
  if (targetType === 'COMMENT') {
    const comment = await prisma.comment.findUnique({
      where: { id: targetId },
      select: { body: true, user: { select: { displayName: true } }, story: { select: { slug: true } } },
    });
    if (!comment) return { kind: 'MISSING' as const, title: 'Comment deleted', excerpt: null, href: null };
    return {
      kind: 'COMMENT' as const,
      title: comment.user.displayName,
      excerpt: excerpt(comment.body),
      href: `/story/${comment.story.slug}`,
    };
  }
  if (targetType === 'USER') {
    const user = await prisma.user.findUnique({
      where: { id: targetId },
      select: { displayName: true, email: true, banned: true },
    });
    if (!user) return { kind: 'MISSING' as const, title: 'Account deleted', excerpt: null, href: null };
    return {
      kind: 'USER' as const,
      title: `${user.displayName}${user.banned ? ' (suspended)' : ''}`,
      excerpt: user.email,
      href: null,
    };
  }
  return { kind: 'MISSING' as const, title: 'Unknown target', excerpt: null, href: null };
}

export async function moderationRoutes(app: FastifyInstance): Promise<void> {
  app.post('/reports', async (req, reply) => {
    const auth = await app.authenticate(req);
    const input = parse(reportSchema, req.body);

    const report = await prisma.report.create({
      data: {
        reporterId: auth.id,
        targetType: input.targetType,
        targetId: input.targetId,
        reason: input.reason,
        details: input.details ?? null,
      },
    });

    reply.code(201);
    return { id: report.id, status: report.status };
  });

  app.get('/admin/reports', async (req) => {
    await requireCapability(app, req, 'MODERATION');
    const status = (req.query as { status?: string }).status ?? 'OPEN';
    const rows = await prisma.report.findMany({
      where: { status },
      // Oldest first: the grievance clock runs from the report, not the review.
      orderBy: { createdAt: 'asc' },
      take: 100,
      include: { reporter: { select: { id: true, displayName: true } } },
    });
    return Promise.all(
      rows.map(async (row) => ({
        id: row.id,
        targetType: row.targetType,
        targetId: row.targetId,
        reason: row.reason,
        details: row.details,
        status: row.status,
        adminNote: row.adminNote,
        createdAt: row.createdAt.toISOString(),
        reporter: row.reporter,
        targetPreview: await previewTarget(row.targetType, row.targetId),
      })),
    );
  });

  app.patch('/admin/reports/:id', async (req) => {
    const auth = await requireCapability(app, req, 'MODERATION');
    const { id } = req.params as { id: string };
    const input = parse(adminModerationSchema, req.body);

    const report = await prisma.report.findUnique({ where: { id } });
    if (!report) throw notFound('Report not found');

    if (input.action === 'HIDE_TARGET') {
      await hideTarget(report.targetType, report.targetId);
    }
    if (input.action === 'BAN_AUTHOR') {
      await banTargetAuthor(report.targetType, report.targetId, auth.id, input.note);
    }
    await audit(auth.id, `REPORT_${input.action}`, report.targetType, report.targetId, {
      reportId: report.id,
      reason: report.reason,
      note: input.note ?? null,
    });

    const updated = await prisma.report.update({
      where: { id },
      data: {
        status: input.action === 'DISMISS' ? 'DISMISSED' : 'ACTIONED',
        adminNote: input.note ?? null,
        resolvedAt: new Date(),
      },
    });
    return { id: updated.id, status: updated.status };
  });

  app.get('/admin/stats', async (req) => {
    await requireCapability(app, req, 'SUPPORT');
    const [users, writers, stories, chapters, unlocks, coinsSpent, openReports] = await Promise.all([
      prisma.user.count(),
      prisma.user.count({ where: { role: 'WRITER' } }),
      prisma.story.count({ where: { status: { in: [...STORY_READABLE_STATUS] } } }),
      prisma.chapter.count({ where: { status: 'PUBLISHED' } }),
      prisma.unlock.count(),
      prisma.authorEarning.aggregate({ _sum: { grossCoins: true } }),
      prisma.report.count({ where: { status: 'OPEN' } }),
    ]);

    return {
      users,
      writers,
      publishedStories: stories,
      publishedChapters: chapters,
      unlocks,
      coinsSpentOnUnlocks: coinsSpent._sum.grossCoins ?? 0,
      openReports,
    };
  });
}

async function hideTarget(targetType: string, targetId: string): Promise<void> {
  if (targetType === 'STORY') {
    // A hidden story goes to REMOVED: invisible to readers, still auditable for staff.
    await prisma.story.update({ where: { id: targetId }, data: { status: 'REMOVED' } });
    return;
  }
  if (targetType === 'CHAPTER') {
    await prisma.chapter.update({ where: { id: targetId }, data: { status: 'DRAFT' } });
    return;
  }
  if (targetType === 'COMMENT') {
    await prisma.comment.update({ where: { id: targetId }, data: { deletedAt: new Date() } });
    return;
  }
  throw badRequest('unsupported_target', 'Cannot hide this kind of content');
}

async function banTargetAuthor(
  targetType: string,
  targetId: string,
  actorId: string,
  note?: string,
): Promise<void> {
  const ban = (userId: string) =>
    prisma.user.update({
      where: { id: userId },
      data: { banned: true, banReason: note ?? 'Suspended from the moderation queue', bannedBy: actorId },
    });

  if (targetType === 'USER') {
    await ban(targetId);
    return;
  }
  if (targetType === 'STORY') {
    const story = await prisma.story.findUnique({ where: { id: targetId } });
    if (!story) throw notFound('Story not found');
    await ban(story.authorId);
    return;
  }
  if (targetType === 'COMMENT') {
    const comment = await prisma.comment.findUnique({ where: { id: targetId } });
    if (!comment) throw notFound('Comment not found');
    await ban(comment.userId);
    return;
  }
  throw badRequest('unsupported_target', 'Cannot ban an author for this target');
}

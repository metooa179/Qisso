import type { FastifyInstance } from 'fastify';
import { adminModerationSchema, reportSchema } from '@qisso/shared';
import { prisma } from '../lib/db.js';
import { badRequest, notFound } from '../lib/errors.js';
import { parse } from '../lib/http.js';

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
    await app.requireRole(req, ['ADMIN']);
    const status = (req.query as { status?: string }).status ?? 'OPEN';
    const rows = await prisma.report.findMany({
      where: { status },
      orderBy: { createdAt: 'asc' },
      take: 100,
      include: { reporter: { select: { id: true, displayName: true } } },
    });
    return rows.map((row) => ({
      id: row.id,
      targetType: row.targetType,
      targetId: row.targetId,
      reason: row.reason,
      details: row.details,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      reporter: row.reporter,
    }));
  });

  app.patch('/admin/reports/:id', async (req) => {
    await app.requireRole(req, ['ADMIN']);
    const { id } = req.params as { id: string };
    const input = parse(adminModerationSchema, req.body);

    const report = await prisma.report.findUnique({ where: { id } });
    if (!report) throw notFound('Report not found');

    if (input.action === 'HIDE_TARGET') {
      await hideTarget(report.targetType, report.targetId);
    }
    if (input.action === 'BAN_AUTHOR') {
      await banTargetAuthor(report.targetType, report.targetId);
    }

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
    await app.requireRole(req, ['ADMIN']);
    const [users, writers, stories, chapters, unlocks, coinsSpent, openReports] = await Promise.all([
      prisma.user.count(),
      prisma.user.count({ where: { role: 'WRITER' } }),
      prisma.story.count({ where: { status: 'PUBLISHED' } }),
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
    await prisma.story.update({ where: { id: targetId }, data: { status: 'ARCHIVED' } });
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

async function banTargetAuthor(targetType: string, targetId: string): Promise<void> {
  if (targetType === 'USER') {
    await prisma.user.update({ where: { id: targetId }, data: { banned: true } });
    return;
  }
  if (targetType === 'STORY') {
    const story = await prisma.story.findUnique({ where: { id: targetId } });
    if (!story) throw notFound('Story not found');
    await prisma.user.update({ where: { id: story.authorId }, data: { banned: true } });
    return;
  }
  throw badRequest('unsupported_target', 'Cannot ban an author for this target');
}

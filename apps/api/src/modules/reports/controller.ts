import type { FastifyInstance } from 'fastify';
import {
  adminModerationSchema,
  adminReportActionSchema,
  copyrightNoticeSchema,
  counterNoticeSchema,
  myReportsQuerySchema,
  reportQueueQuerySchema,
  reportSchema,
} from '@qisso/shared';
import { audit, requireCapability } from '../../lib/admin.js';
import { prisma } from '../../lib/db.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { parse } from '../../lib/http.js';


import {
  applyReportAction,
  createReport,
  fileCopyrightNotice,
  fileCounterNotice,
  myReports,
  reinstateTarget,
  reportDetail,
  reportQueue,
  reportSummary,
  tellAuthorOfTakedown,
  type ReportActionInput,
} from './service.js';


import { suspendGroup } from '../moderation/service.js';

async function hideTarget(
  targetType: string,
  targetId: string,
  note?: string,
): Promise<string | null> {
  if (targetType === 'STORY') {
    // A hidden story goes to REMOVED: invisible to readers, still auditable for staff.
    const story = await prisma.story.findUnique({
      where: { id: targetId },
      select: { status: true },
    });
    await prisma.story.update({ where: { id: targetId }, data: { status: 'REMOVED' } });
    return story?.status ?? null;
  }
  if (targetType === 'CHAPTER') {
    const chapter = await prisma.chapter.findUnique({
      where: { id: targetId },
      select: { status: true },
    });
    await prisma.chapter.update({ where: { id: targetId }, data: { status: 'DRAFT' } });
    return chapter?.status ?? null;
  }
  if (targetType === 'COMMENT') {
    await prisma.comment.update({ where: { id: targetId }, data: { deletedAt: new Date() } });
    return null;
  }
  if (targetType === 'POST') {
    await prisma.post.update({ where: { id: targetId }, data: { deletedAt: new Date() } });
    return null;
  }
  if (targetType === 'MESSAGE') {
    await prisma.chatMessage.update({ where: { id: targetId }, data: { deletedAt: new Date() } });
    return null;
  }
  if (targetType === 'GROUP') {
    // A group is not hidden but frozen: history stays readable, posting stops.
    await suspendGroup(targetId, null, note?.trim() || 'Suspended from the moderation queue');
    return null;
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
  if (targetType === 'CHAPTER') {
    const chapter = await prisma.chapter.findUnique({
      where: { id: targetId },
      select: { story: { select: { authorId: true } } },
    });
    if (!chapter) throw notFound('Chapter not found');
    await ban(chapter.story.authorId);
    return;
  }
  if (targetType === 'COMMENT') {
    const comment = await prisma.comment.findUnique({ where: { id: targetId } });
    if (!comment) throw notFound('Comment not found');
    await ban(comment.userId);
    return;
  }
  if (targetType === 'POST') {
    const post = await prisma.post.findUnique({ where: { id: targetId } });
    if (!post) throw notFound('Post not found');
    await ban(post.authorId);
    return;
  }
  if (targetType === 'MESSAGE') {
    const message = await prisma.chatMessage.findUnique({ where: { id: targetId } });
    if (!message) throw notFound('Message not found');
    await ban(message.userId);
    return;
  }
  if (targetType === 'GROUP') {
    const owner = await prisma.chatMember.findFirst({
      where: { roomId: targetId, role: 'OWNER' },
      select: { userId: true },
    });
    if (!owner) throw notFound('Group owner not found');
    await ban(owner.userId);
    return;
  }
  throw badRequest('unsupported_target', 'Cannot ban an author for this target');
}

export async function reportRoutes(app: FastifyInstance): Promise<void> {
  app.post('/reports', async (req, reply) => {
    const auth = await app.authenticate(req);
    const input = parse(reportSchema, req.body);
    const report = await createReport({ reporterId: auth.id, ...input });
    reply.code(201);
    return report;
  });

  /**
   * PRD §45: a copyright notice from a rights holder who has no account. The
   * rate limit is per IP because there is no user to attribute it to.
   */
  app.post(
    '/copyright/notices',
    { config: { rateLimit: { max: 10, timeWindow: '1 hour' } } },
    async (req, reply) => {
      const input = parse(copyrightNoticeSchema, req.body);
      const notice = await fileCopyrightNotice(input);
      reply.code(notice.duplicate ? 200 : 201);
      return notice;
    },
  );

  /** The author answers a claim. Nothing is restored by this alone. */
  app.post('/reports/:id/counter-notice', async (req) => {
    const auth = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const input = parse(counterNoticeSchema, req.body);
    return fileCounterNotice(id, auth.id, input.statement);
  });

  /** The reporter's own trail: a status they can check, not a one-way form. */
  app.get('/me/reports', async (req) => {
    const auth = await app.authenticate(req);
    const query = parse(myReportsQuerySchema, req.query ?? {});
    return myReports(auth.id, query);
  });

  app.get('/admin/reports', async (req) => {
    await requireCapability(app, req, 'MODERATION');
    const query = parse(reportQueueQuerySchema, req.query ?? {});
    // The queue defaults to what still needs a decision.
    return reportQueue({ ...query, status: query.status ?? 'OPEN' });
  });

  app.get('/admin/reports/summary', async (req) => {
    await requireCapability(app, req, 'MODERATION');
    return reportSummary();
  });

  app.get('/admin/reports/:id', async (req) => {
    await requireCapability(app, req, 'MODERATION');
    const { id } = req.params as { id: string };
    return reportDetail(id);
  });

  app.patch('/admin/reports/:id', async (req) => {
    const auth = await requireCapability(app, req, 'MODERATION');
    const { id } = req.params as { id: string };

    // The older panel sent DISMISS / HIDE_TARGET / BAN_AUTHOR. Those are the same
    // three decisions under older names, so they keep working for a shipped client.
    const legacy = adminModerationSchema.safeParse(req.body);
    const input = legacy.success
      ? {
          action:
            legacy.data.action === 'DISMISS'
              ? ('REJECT' as const)
              : ('RESOLVE' as const),
          note: legacy.data.note,
          hideTarget: legacy.data.action === 'HIDE_TARGET',
          banAuthor: legacy.data.action === 'BAN_AUTHOR',
        }
      : parse(adminReportActionSchema, req.body);

    const report = await prisma.report.findUnique({ where: { id } });
    if (!report) throw notFound('Report not found');

    if ((input.action as string) === 'REINSTATE') {
      const result = await reinstateTarget(id);
      await audit(auth.id, 'REPORT_REINSTATE', report.targetType, report.targetId, {
        reportId: report.id,
        note: input.note ?? null,
      });
      return result;
    }

    const updated = await applyReportAction(auth.id, id, input as ReportActionInput);

    if (input.action !== 'CLAIM') {
      if (input.hideTarget) {
        const previous = await hideTarget(report.targetType, report.targetId, input.note);
        if (previous) {
          await prisma.report.update({ where: { id }, data: { restoreState: previous } });
        }
        await tellAuthorOfTakedown(report.id, report.targetType, report.targetId);
      }
      if (input.banAuthor) {
        await banTargetAuthor(report.targetType, report.targetId, auth.id, input.note);
      }
      await audit(auth.id, `REPORT_${input.action}`, report.targetType, report.targetId, {
        reportId: report.id,
        reason: report.reason,
        hideTarget: input.hideTarget ?? false,
        banAuthor: input.banAuthor ?? false,
        note: input.note ?? null,
      });
    }

    return updated;
  });

  /** Groups are user-run, so staff get a list of the ones that may need a look. */
}

import type { FastifyInstance } from 'fastify';
import {
  STORY_READABLE_STATUS,
  adminGroupActionSchema,
  adminModerationSchema,
  reportSchema,
} from '@qisso/shared';
import { audit, requireCapability } from '../lib/admin.js';
import { prisma } from '../lib/db.js';
import { badRequest, notFound } from '../lib/errors.js';
import { parse } from '../lib/http.js';
import { realtime } from '../lib/realtime.js';
import { notify } from '../services/notify.js';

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
  if (targetType === 'GROUP') {
    const group = await prisma.chatRoom.findUnique({
      where: { id: targetId },
      select: { name: true, description: true, memberCount: true, status: true },
    });
    if (!group) return { kind: 'MISSING' as const, title: 'Group deleted', excerpt: null, href: null };
    return {
      kind: 'GROUP' as const,
      title: `${group.name}${group.status === 'SUSPENDED' ? ' (suspended)' : ''}`,
      excerpt: excerpt(group.description) ?? `${group.memberCount} members`,
      href: `/chat/${targetId}`,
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


type AdminGroupSource = {
  id: string;
  name: string;
  avatarUrl: string | null;
  description: string | null;
  memberCount: number;
  status: string;
  suspendedReason: string | null;
  createdAt: Date;
  members: Array<{ user: { id: string; displayName: string } }>;
};

async function adminGroupRow(row: AdminGroupSource) {
  const [messageCount, openReports] = await Promise.all([
    prisma.chatMessage.count({ where: { roomId: row.id, deletedAt: null } }),
    prisma.report.count({ where: { targetType: 'GROUP', targetId: row.id, status: 'OPEN' } }),
  ]);
  const owner = row.members[0]?.user ?? null;
  return {
    id: row.id,
    name: row.name,
    avatarUrl: row.avatarUrl,
    description: row.description,
    memberCount: row.memberCount,
    messageCount,
    status: (row.status === 'SUSPENDED' ? 'SUSPENDED' : 'ACTIVE') as 'ACTIVE' | 'SUSPENDED',
    suspendedReason: row.suspendedReason,
    createdAt: row.createdAt.toISOString(),
    owner: owner ? { id: owner.id, displayName: owner.displayName } : null,
    openReports,
  };
}

/**
 * Suspending freezes a group without deleting it: members keep the history, the
 * owner gets told why, and nothing new can be posted while staff look at it.
 */
async function suspendGroup(
  groupId: string,
  actorId: string | null,
  reason: string,
): Promise<void> {
  const group = await prisma.chatRoom.update({
    where: { id: groupId },
    data: {
      status: 'SUSPENDED',
      suspendedReason: reason,
      suspendedAt: new Date(),
      suspendedBy: actorId,
    },
  });
  const members = await prisma.chatMember.findMany({
    where: { roomId: groupId },
    select: { userId: true, role: true },
  });
  realtime.broadcast(
    members.map((member) => member.userId),
    { type: 'group.suspended', roomId: groupId, reason },
  );
  const owner = members.find((member) => member.role === 'OWNER');
  if (owner) {
    void notify({
      userId: owner.userId,
      type: 'SYSTEM',
      titleKey: 'notifGroupSuspended',
      params: { group: group.name },
      href: `/chat/${groupId}`,
    });
  }
}

async function reinstateGroup(groupId: string): Promise<void> {
  await prisma.chatRoom.update({
    where: { id: groupId },
    data: { status: 'ACTIVE', suspendedReason: null, suspendedAt: null, suspendedBy: null },
  });
  const members = await prisma.chatMember.findMany({
    where: { roomId: groupId },
    select: { userId: true },
  });
  realtime.broadcast(
    members.map((member) => member.userId),
    { type: 'group.reinstated', roomId: groupId },
  );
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
      await hideTarget(report.targetType, report.targetId, input.note);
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


  /** Groups are user-run, so staff get a list of the ones that may need a look. */
  app.get('/admin/groups', async (req) => {
    await requireCapability(app, req, 'MODERATION');
    const status = (req.query as { status?: string }).status ?? 'ACTIVE';
    const rows = await prisma.chatRoom.findMany({
      where: { kind: 'GROUP', ...(status === 'ALL' ? {} : { status }) },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        members: {
          where: { role: 'OWNER' },
          select: { user: { select: { id: true, displayName: true } } },
        },
      },
    });
    return Promise.all(rows.map(adminGroupRow));
  });

  app.post('/admin/groups/:id/action', async (req) => {
    const auth = await requireCapability(app, req, 'MODERATION');
    const { id } = req.params as { id: string };
    const input = parse(adminGroupActionSchema, req.body);

    const group = await prisma.chatRoom.findUnique({ where: { id } });
    if (!group || group.kind !== 'GROUP') throw notFound('Group not found');

    if (input.action === 'SUSPEND') {
      if (group.status === 'SUSPENDED') throw badRequest('already_suspended', 'This group is already suspended');
      await suspendGroup(group.id, auth.id, input.note ?? 'Rules violation');
    } else {
      if (group.status !== 'SUSPENDED') throw badRequest('not_suspended', 'This group is not suspended');
      await reinstateGroup(group.id);
    }

    await audit(auth.id, `GROUP_${input.action}`, 'GROUP', group.id, {
      note: input.note ?? null,
      before: group.status,
    });

    const updated = await prisma.chatRoom.findUniqueOrThrow({
      where: { id },
      include: {
        members: {
          where: { role: 'OWNER' },
          select: { user: { select: { id: true, displayName: true } } },
        },
      },
    });
    return adminGroupRow(updated);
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

async function hideTarget(targetType: string, targetId: string, note?: string): Promise<void> {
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
  if (targetType === 'GROUP') {
    // A group is not hidden but frozen: history stays readable, posting stops.
    await suspendGroup(targetId, null, note?.trim() || 'Suspended from the moderation queue');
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

import { REPORT_LIMITS, REPORT_REASONS_BY_TARGET, REPORT_STATUSES, type ReportReason, type ReportStatus, type ReportTarget } from '@qisso/shared';
import { broadcastToStaff } from '../../lib/admin.js';
import { prisma } from '../../lib/db.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { notify } from '../notifications/service.js';

const EXCERPT_LENGTH = 160;

function excerpt(text: string | null | undefined): string | null {
  if (!text) return null;
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > EXCERPT_LENGTH ? `${flat.slice(0, EXCERPT_LENGTH)}…` : flat;
}

/**
 * Resolving a report needs two things the row does not carry: whether the thing
 * still exists, and who owns it. Both come from here so the queue, the detail
 * screen and the reporter's own list all describe a target the same way.
 */
export interface ResolvedTarget {
  exists: boolean;
  authorId: string | null;
  preview: {
    kind: ReportTarget | 'MISSING';
    title: string;
    excerpt: string | null;
    href: string | null;
    author: { id: string; displayName: string } | null;
  };
}

const missing = (label: string): ResolvedTarget => ({
  exists: false,
  authorId: null,
  preview: { kind: 'MISSING', title: label, excerpt: null, href: null, author: null },
});

export async function resolveTarget(targetType: string, targetId: string): Promise<ResolvedTarget> {
  if (targetType === 'STORY') {
    const story = await prisma.story.findUnique({
      where: { id: targetId },
      select: {
        title: true,
        slug: true,
        description: true,
        authorId: true,
        author: { select: { displayName: true } },
      },
    });
    if (!story) return missing('Story deleted');
    return {
      exists: true,
      authorId: story.authorId,
      preview: {
        kind: 'STORY',
        title: story.title,
        excerpt: excerpt(story.description),
        href: `/story/${story.slug}`,
        author: { id: story.authorId, displayName: story.author.displayName },
      },
    };
  }

  if (targetType === 'CHAPTER') {
    const chapter = await prisma.chapter.findUnique({
      where: { id: targetId },
      select: {
        title: true,
        body: true,
        story: { select: { slug: true, authorId: true, author: { select: { displayName: true } } } },
      },
    });
    if (!chapter) return missing('Chapter deleted');
    return {
      exists: true,
      authorId: chapter.story.authorId,
      preview: {
        kind: 'CHAPTER',
        title: chapter.title,
        excerpt: excerpt(chapter.body),
        href: `/story/${chapter.story.slug}`,
        author: { id: chapter.story.authorId, displayName: chapter.story.author.displayName },
      },
    };
  }

  if (targetType === 'COMMENT') {
    const comment = await prisma.comment.findUnique({
      where: { id: targetId },
      select: {
        body: true,
        userId: true,
        user: { select: { displayName: true } },
        story: { select: { slug: true } },
      },
    });
    if (!comment) return missing('Comment deleted');
    return {
      exists: true,
      authorId: comment.userId,
      preview: {
        kind: 'COMMENT',
        title: comment.user.displayName,
        excerpt: excerpt(comment.body),
        href: `/story/${comment.story.slug}`,
        author: { id: comment.userId, displayName: comment.user.displayName },
      },
    };
  }

  if (targetType === 'POST') {
    const post = await prisma.post.findUnique({
      where: { id: targetId },
      select: {
        body: true,
        deletedAt: true,
        authorId: true,
        author: { select: { displayName: true } },
      },
    });
    if (!post || post.deletedAt) return missing('Post deleted');
    return {
      exists: true,
      authorId: post.authorId,
      preview: {
        kind: 'POST',
        title: post.author.displayName,
        excerpt: excerpt(post.body),
        href: `/feed`,
        author: { id: post.authorId, displayName: post.author.displayName },
      },
    };
  }

  if (targetType === 'MESSAGE') {
    const message = await prisma.chatMessage.findUnique({
      where: { id: targetId },
      select: {
        body: true,
        deletedAt: true,
        roomId: true,
        userId: true,
        user: { select: { displayName: true } },
      },
    });
    if (!message || message.deletedAt) return missing('Message deleted');
    return {
      exists: true,
      authorId: message.userId,
      preview: {
        kind: 'MESSAGE',
        title: message.user.displayName,
        excerpt: excerpt(message.body),
        href: `/chat/${message.roomId}`,
        author: { id: message.userId, displayName: message.user.displayName },
      },
    };
  }

  if (targetType === 'GROUP') {
    const group = await prisma.chatRoom.findUnique({
      where: { id: targetId },
      select: {
        name: true,
        description: true,
        memberCount: true,
        status: true,
        members: { where: { role: 'OWNER' }, select: { userId: true }, take: 1 },
      },
    });
    if (!group) return missing('Group deleted');
    const ownerId = group.members[0]?.userId ?? null;
    return {
      exists: true,
      authorId: ownerId,
      preview: {
        kind: 'GROUP',
        title: `${group.name}${group.status === 'SUSPENDED' ? ' (suspended)' : ''}`,
        excerpt: excerpt(group.description) ?? `${group.memberCount} members`,
        href: `/chat/${targetId}`,
        author: null,
      },
    };
  }

  if (targetType === 'USER') {
    const user = await prisma.user.findUnique({
      where: { id: targetId },
      select: { displayName: true, banned: true },
    });
    if (!user) return missing('Account deleted');
    return {
      exists: true,
      authorId: targetId,
      preview: {
        kind: 'USER',
        title: `${user.displayName}${user.banned ? ' (suspended)' : ''}`,
        excerpt: null,
        href: `/author/${targetId}`,
        author: { id: targetId, displayName: user.displayName },
      },
    };
  }

  return missing('Unknown target');
}

export interface CreateReportInput {
  reporterId: string;
  targetType: ReportTarget;
  targetId: string;
  reason: ReportReason;
  details?: string;
}

/**
 * Filing a report. Every rejection here is one a reader can understand: the wrong
 * category for the surface, their own content, a duplicate, or a burst.
 */
export async function createReport(input: CreateReportInput) {
  const allowed = REPORT_REASONS_BY_TARGET[input.targetType];
  if (!allowed.includes(input.reason)) {
    throw badRequest(
      'report_reason_mismatch',
      `${input.reason} is not a valid reason for a ${input.targetType.toLowerCase()}`,
    );
  }

  const target = await resolveTarget(input.targetType, input.targetId);
  if (!target.exists) throw notFound('The reported content no longer exists');
  if (target.authorId === input.reporterId) {
    throw badRequest('report_self', 'You cannot report your own content');
  }

  const existing = await prisma.report.findFirst({
    where: {
      reporterId: input.reporterId,
      targetType: input.targetType,
      targetId: input.targetId,
      status: { in: ['OPEN', 'IN_REVIEW'] },
    },
    select: { id: true, status: true },
  });
  if (existing) {
    throw conflict('already_reported', 'You already reported this; it is still being reviewed');
  }

  const [openCount, lastHour] = await Promise.all([
    prisma.report.count({
      where: { reporterId: input.reporterId, status: { in: ['OPEN', 'IN_REVIEW'] } },
    }),
    prisma.report.count({
      where: {
        reporterId: input.reporterId,
        createdAt: { gt: new Date(Date.now() - 60 * 60 * 1000) },
      },
    }),
  ]);
  if (openCount >= REPORT_LIMITS.openReportsPerUser || lastHour >= REPORT_LIMITS.reportsPerHour) {
    throw conflict(
      'report_limit',
      'You have too many reports waiting. Our team reviews the open ones first.',
    );
  }

  const report = await prisma.report.create({
    data: {
      reporterId: input.reporterId,
      targetType: input.targetType,
      targetId: input.targetId,
      reason: input.reason,
      details: input.details ?? null,
    },
    select: { id: true, status: true },
  });

  // The moderation queue is open in a browser tab all day; a new report should
  // appear there without anyone pressing refresh.
  await broadcastToStaff(
    {
      type: 'admin.report',
      report: { ...report, targetType: input.targetType, reason: input.reason },
    },
    'MODERATION',
  );
  return report;
}

/** One queue row, with the target described and its total report count. */
export async function reportRow(row: {
  id: string;
  targetType: string;
  targetId: string;
  reason: string;
  details: string | null;
  status: string;
  adminNote: string | null;
  createdAt: Date;
  resolvedAt: Date | null;
  reporter: { id: string; displayName: string } | null;
  claimantName?: string | null;
  claimantEmail?: string | null;
  claimantStatement?: string | null;
  counterNotice?: string | null;
  counterNoticeAt?: Date | null;
  restoreState?: string | null;
}) {
  const [target, targetReportCount] = await Promise.all([
    resolveTarget(row.targetType, row.targetId),
    prisma.report.count({ where: { targetType: row.targetType, targetId: row.targetId } }),
  ]);

  return {
    id: row.id,
    targetType: row.targetType as ReportTarget,
    targetId: row.targetId,
    reason: row.reason as ReportReason,
    details: row.details,
    status: row.status as ReportStatus,
    adminNote: row.adminNote,
    createdAt: row.createdAt.toISOString(),
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    reporter: row.reporter,
    claimant:
      row.claimantName && row.claimantEmail && row.claimantStatement
        ? {
            name: row.claimantName,
            email: row.claimantEmail,
            statement: row.claimantStatement,
          }
        : null,
    counterNotice:
      row.counterNotice && row.counterNoticeAt
        ? { statement: row.counterNotice, at: row.counterNoticeAt.toISOString() }
        : null,
    canReinstate: Boolean(row.restoreState),
    targetPreview: target.preview,
    targetReportCount,
  };
}

const reporterSelect = { select: { id: true, displayName: true } } as const;

export async function reportQueue(filter: {
  status?: ReportStatus;
  targetType?: ReportTarget;
  reason?: ReportReason;
  limit: number;
}) {
  const rows = await prisma.report.findMany({
    where: {
      ...(filter.status ? { status: filter.status } : {}),
      ...(filter.targetType ? { targetType: filter.targetType } : {}),
      ...(filter.reason ? { reason: filter.reason } : {}),
    },
    // Oldest first: the grievance clock runs from the report, not the review.
    orderBy: { createdAt: 'asc' },
    take: filter.limit,
    include: { reporter: reporterSelect },
  });
  return Promise.all(rows.map(reportRow));
}

/** One report, its target, its reviewer and every sibling report on the same target. */
export async function reportDetail(id: string) {
  const row = await prisma.report.findUnique({
    where: { id },
    include: {
      reporter: reporterSelect,
      reviewer: reporterSelect,
    },
  });
  if (!row) throw notFound('Report not found');

  const siblings = await prisma.report.findMany({
    where: { targetType: row.targetType, targetId: row.targetId, id: { not: row.id } },
    orderBy: { createdAt: 'desc' },
    take: 20,
    include: { reporter: reporterSelect },
  });

  return {
    ...(await reportRow(row)),
    reviewedBy: row.reviewer ?? null,
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    history: siblings.map((sibling) => ({
      id: sibling.id,
      reason: sibling.reason as ReportReason,
      status: sibling.status as ReportStatus,
      details: sibling.details,
      createdAt: sibling.createdAt.toISOString(),
      reporter: sibling.reporter,
    })),
  };
}

export async function reportSummary() {
  const [byStatus, byReason, oldest] = await Promise.all([
    prisma.report.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.report.groupBy({
      by: ['reason'],
      _count: { _all: true },
      where: { status: { in: ['OPEN', 'IN_REVIEW'] } },
    }),
    prisma.report.findFirst({
      where: { status: { in: ['OPEN', 'IN_REVIEW'] } },
      orderBy: { createdAt: 'asc' },
      select: { createdAt: true },
    }),
  ]);

  const counts = Object.fromEntries(REPORT_STATUSES.map((status) => [status, 0])) as Record<
    ReportStatus,
    number
  >;
  for (const group of byStatus) {
    if (group.status in counts) counts[group.status as ReportStatus] = group._count._all;
  }

  return {
    counts,
    byReason: byReason
      .map((group) => ({ reason: group.reason as ReportReason, count: group._count._all }))
      .sort((a, b) => b.count - a.count),
    oldestOpenHours: oldest
      ? Math.max(0, Math.round((Date.now() - oldest.createdAt.getTime()) / 3_600_000))
      : null,
  };
}

/** The reporter's own trail: status and outcome, without the moderator's notes. */
export async function myReports(
  reporterId: string,
  filter: { status?: ReportStatus; limit: number },
) {
  const rows = await prisma.report.findMany({
    where: { reporterId, ...(filter.status ? { status: filter.status } : {}) },
    orderBy: { createdAt: 'desc' },
    take: filter.limit,
  });

  return Promise.all(
    rows.map(async (row) => {
      const target = await resolveTarget(row.targetType, row.targetId);
      return {
        id: row.id,
        targetType: row.targetType as ReportTarget,
        targetId: row.targetId,
        reason: row.reason as ReportReason,
        details: row.details,
        status: row.status as ReportStatus,
        createdAt: row.createdAt.toISOString(),
        resolvedAt: row.resolvedAt?.toISOString() ?? null,
        targetPreview: target.preview,
      };
    }),
  );
}

/**
 * The outcome reaches the reporter. Without this, "report sent" is the last thing
 * a reader ever hears and the queue looks like a void.
 */
async function tellReporter(
  reporterId: string,
  reportId: string,
  reason: ReportReason,
  status: ReportStatus,
): Promise<void> {
  if (status !== 'RESOLVED' && status !== 'REJECTED') return;
  await notify({
    userId: reporterId,
    type: 'SYSTEM',
    titleKey: status === 'RESOLVED' ? 'notifReportResolved' : 'notifReportRejected',
    bodyKey: 'notifReportBody',
    bodyParams: { id: reportId.slice(-6), reason },
    href: '/settings/reports',
  });
}

export interface ReportActionInput {
  action: 'CLAIM' | 'RESOLVE' | 'REJECT';
  note?: string;
  hideTarget?: boolean;
  banAuthor?: boolean;
}

/**
 * Claiming is not closing: a claimed report leaves the shared pile but keeps its
 * place in the queue, so two reviewers stop reading the same item twice.
 */
export async function applyReportAction(
  actorId: string,
  reportId: string,
  input: ReportActionInput,
) {
  const report = await prisma.report.findUnique({ where: { id: reportId } });
  if (!report) throw notFound('Report not found');

  if (input.action === 'CLAIM') {
    const updated = await prisma.report.update({
      where: { id: reportId },
      data: { status: 'IN_REVIEW', reviewedBy: actorId },
      select: { id: true, status: true },
    });
    return updated;
  }

  const status: ReportStatus = input.action === 'RESOLVE' ? 'RESOLVED' : 'REJECTED';
  const now = new Date();

  const updated = await prisma.report.update({
    where: { id: reportId },
    data: {
      status,
      adminNote: input.note ?? report.adminNote,
      reviewedBy: actorId,
      reviewedAt: now,
      resolvedAt: now,
    },
    select: { id: true, status: true },
  });

  if (report.reporterId) {
    await tellReporter(report.reporterId, report.id, report.reason as ReportReason, status);
  }
  return updated;
}

/* ---------------------------------------------------------------- copyright §45 */

export interface CopyrightNoticeInput {
  targetType: 'STORY' | 'CHAPTER';
  targetId: string;
  claimantName: string;
  claimantEmail: string;
  claimantStatement: string;
  evidenceUrl?: string | null;
}

/**
 * PRD §45. A rights holder does not need an account to report a stolen work: the
 * notice carries their own name and email, and lands in the same queue a reader's
 * report does, so one reviewer sees every claim about a story.
 *
 * The notice is recorded but nothing is removed here. A person decides, because a
 * false claim against a writer is as damaging as the infringement itself.
 */
export async function fileCopyrightNotice(input: CopyrightNoticeInput) {
  const target = await resolveTarget(input.targetType, input.targetId);
  if (!target.exists) throw notFound('That story or chapter does not exist');

  const duplicate = await prisma.report.findFirst({
    where: {
      targetType: input.targetType,
      targetId: input.targetId,
      reason: 'COPYRIGHT',
      claimantEmail: input.claimantEmail,
      status: { in: ['OPEN', 'IN_REVIEW'] },
    },
    select: { id: true, status: true, createdAt: true },
  });
  if (duplicate) {
    return {
      id: duplicate.id,
      status: duplicate.status as ReportStatus,
      duplicate: true,
      receivedAt: duplicate.createdAt.toISOString(),
    };
  }

  const details = input.evidenceUrl
    ? `${input.claimantStatement}\n\nEvidence: ${input.evidenceUrl}`
    : input.claimantStatement;

  const report = await prisma.report.create({
    data: {
      targetType: input.targetType,
      targetId: input.targetId,
      reason: 'COPYRIGHT',
      details,
      claimantName: input.claimantName,
      claimantEmail: input.claimantEmail,
      claimantStatement: input.claimantStatement,
    },
    select: { id: true, status: true, createdAt: true },
  });

  await broadcastToStaff({ type: 'report.copyright', reportId: report.id }, 'MODERATION');
  return {
    id: report.id,
    status: report.status as ReportStatus,
    duplicate: false,
    receivedAt: report.createdAt.toISOString(),
  };
}

/**
 * The author's answer. It does not put the work back — it gives the reviewer the
 * other side before a final decision, which is what a counter-notice is for.
 */
export async function fileCounterNotice(reportId: string, authorId: string, statement: string) {
  const report = await prisma.report.findUnique({ where: { id: reportId } });
  if (!report || report.reason !== 'COPYRIGHT') throw notFound('Copyright notice not found');

  const target = await resolveTarget(report.targetType, report.targetId);
  if (target.authorId !== authorId) throw forbidden('Only the author of this work can answer');

  if (report.counterNotice) {
    throw conflict('counter_notice_exists', 'A counter-notice is already on file for this report');
  }

  const updated = await prisma.report.update({
    where: { id: reportId },
    data: {
      counterNotice: statement,
      counterNoticeAt: new Date(),
      status: 'IN_REVIEW',
      reviewedBy: null,
    },
    select: { id: true, status: true, counterNoticeAt: true },
  });

  await broadcastToStaff({ type: 'report.counter_notice', reportId }, 'MODERATION');
  return {
    id: updated.id,
    status: updated.status as ReportStatus,
    counterNoticeAt: updated.counterNoticeAt?.toISOString() ?? null,
  };
}

/**
 * Puts a taken-down work back. The status the target had before the takedown is
 * recorded on the report, so a wrong claim restores what was actually there
 * instead of guessing "published".
 */
export async function reinstateTarget(reportId: string): Promise<{ restored: boolean }> {
  const report = await prisma.report.findUnique({ where: { id: reportId } });
  if (!report) throw notFound('Report not found');
  if (!report.restoreState) {
    throw badRequest('nothing_to_restore', 'This report did not take anything down');
  }

  if (report.targetType === 'STORY') {
    await prisma.story.update({
      where: { id: report.targetId },
      data: { status: report.restoreState },
    });
  } else if (report.targetType === 'CHAPTER') {
    await prisma.chapter.update({
      where: { id: report.targetId },
      data: { status: report.restoreState },
    });
  } else {
    throw badRequest('unsupported_target', 'Only stories and chapters can be reinstated');
  }

  await prisma.report.update({
    where: { id: reportId },
    data: { restoreState: null },
    select: { id: true },
  });
  return { restored: true };
}

/** The author is told when their work comes down, so they can answer the claim. */
export async function tellAuthorOfTakedown(
  reportId: string,
  targetType: string,
  targetId: string,
): Promise<void> {
  const target = await resolveTarget(targetType, targetId);
  if (!target.authorId) return;
  await notify({
    userId: target.authorId,
    type: 'SYSTEM',
    titleKey: 'notifCopyrightTakedown',
    bodyKey: 'notifCopyrightTakedownBody',
    bodyParams: { id: reportId.slice(-6) },
    href: '/settings/reports',
  });
}

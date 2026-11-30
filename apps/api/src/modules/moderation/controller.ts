import type { FastifyInstance } from 'fastify';
import { STORY_READABLE_STATUS, adminGroupActionSchema } from '@qisso/shared';
import { audit, requireCapability } from '../../lib/admin.js';
import { prisma } from '../../lib/db.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { parse } from '../../lib/http.js';

import { reinstateGroup, suspendGroup } from './service.js';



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

export async function moderationRoutes(app: FastifyInstance): Promise<void> {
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

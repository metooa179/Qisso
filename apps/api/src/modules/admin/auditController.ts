import type { FastifyInstance } from 'fastify';

import { requireCapability } from '../../lib/admin.js';
import { prisma } from '../../lib/db.js';






const DEFAULT_LIMIT = 50;

function limit(value: string | undefined): number {

  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_LIMIT;
  return Math.min(200, Math.trunc(parsed));
}

/**
 * The support half of the panel: who did what (audit), everything about one
 * account, wallet corrections, the writer leaderboard, and the comment/chat
 * queues that reports point at.
 */

export async function adminAuditRoutes(app: FastifyInstance): Promise<void> {
  app.get('/admin/audit', async (req) => {
    await requireCapability(app, req, 'AUDIT');
    const query = req.query as { action?: string; targetType?: string; actorId?: string; limit?: string };
    const rows = await prisma.auditLog.findMany({
      where: {
        ...(query.action ? { action: query.action } : {}),
        ...(query.targetType ? { targetType: query.targetType } : {}),
        ...(query.actorId ? { actorId: query.actorId } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: limit(query.limit),
    });

    const actorIds = [...new Set(rows.map((row) => row.actorId))];
    const actors = await prisma.user.findMany({
      where: { id: { in: actorIds } },
      select: { id: true, displayName: true, role: true },
    });
    const actorById = new Map(actors.map((actor) => [actor.id, actor]));

    return rows.map((row) => ({
      id: row.id,
      action: row.action,
      targetType: row.targetType,
      targetId: row.targetId,
      metadata: row.metadata,
      createdAt: row.createdAt.toISOString(),
      actor: actorById.get(row.actorId) ?? null,
    }));
  });
}

import type { FastifyInstance } from 'fastify';
import { requireCapability } from '../../lib/admin.js';
import { prisma } from '../../lib/db.js';

const DEFAULT_LIMIT = 50;

function limitOf(value: string | undefined): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_LIMIT;
  return Math.min(200, Math.trunc(parsed));
}

/**
 * Delivery logs (PRD §42). The question this answers is "the notification never
 * arrived — whose fault was it?", so every attempt is kept with the provider's own
 * status code rather than a boolean.
 */
export async function adminPushRoutes(app: FastifyInstance): Promise<void> {
  app.get('/admin/push/deliveries', async (req) => {
    await requireCapability(app, req, 'SYSTEM');
    const query = req.query as { status?: string; provider?: string; userId?: string; limit?: string };

    const where = {
      ...(query.status ? { status: query.status.toUpperCase() } : {}),
      ...(query.provider ? { provider: query.provider.toUpperCase() } : {}),
      ...(query.userId ? { userId: query.userId } : {}),
    };

    const [rows, byStatus, byProvider] = await Promise.all([
      prisma.pushDelivery.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: limitOf(query.limit),
      }),
      prisma.pushDelivery.groupBy({ by: ['status'], _count: { _all: true } }),
      prisma.pushDelivery.groupBy({ by: ['provider'], _count: { _all: true } }),
    ]);

    const summary: Record<string, number> = {};
    for (const row of byStatus) summary[row.status] = row._count._all;
    for (const row of byProvider) summary[`provider:${row.provider}`] = row._count._all;

    return {
      deliveries: rows.map((row) => ({
        id: row.id,
        userId: row.userId,
        provider: row.provider,
        platform: row.platform,
        status: row.status as 'SENT' | 'FAILED' | 'PRUNED' | 'SKIPPED',
        statusCode: row.statusCode,
        error: row.error,
        category: row.category,
        notificationId: row.notificationId,
        createdAt: row.createdAt.toISOString(),
      })),
      summary,
    };
  });

  /** Which rails are live, and how many devices each one holds. */
  app.get('/admin/push/overview', async (req) => {
    await requireCapability(app, req, 'SYSTEM');
    const [byPlatform, byProvider, total] = await Promise.all([
      prisma.pushToken.groupBy({ by: ['platform'], _count: { _all: true } }),
      prisma.pushDelivery.groupBy({ by: ['provider', 'status'], _count: { _all: true } }),
      prisma.pushToken.count(),
    ]);

    return {
      devices: total,
      byPlatform: Object.fromEntries(byPlatform.map((row) => [row.platform, row._count._all])),
      recent: byProvider.map((row) => ({
        provider: row.provider,
        status: row.status,
        count: row._count._all,
      })),
    };
  });
}

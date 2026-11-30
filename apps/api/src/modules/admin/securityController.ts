import type { FastifyInstance } from 'fastify';
import { requireCapability } from '../../lib/admin.js';
import { prisma } from '../../lib/db.js';
import { SECURITY_EVENT_KINDS, type SecurityEventKind } from '../../lib/securityEvents.js';

const DEFAULT_LIMIT = 50;
const KINDS = new Set<string>(SECURITY_EVENT_KINDS);
const SEVERITIES = new Set(['INFO', 'WARN', 'CRITICAL']);

/** An unknown filter is ignored rather than refused: this is a read-only view. */
function kindOf(value: string | undefined): SecurityEventKind | undefined {
  const upper = value?.toUpperCase();
  return upper && KINDS.has(upper) ? (upper as SecurityEventKind) : undefined;
}

function limitOf(value: string | undefined): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_LIMIT;
  return Math.min(200, Math.trunc(parsed));
}

/**
 * PRD §43 security audit log. Reads are limited to SYSTEM because the rows name
 * IPs and accounts — the same reason the audit tab is not open to moderators.
 */
export async function adminSecurityRoutes(app: FastifyInstance): Promise<void> {
  app.get('/admin/security/events', async (req) => {
    await requireCapability(app, req, 'SYSTEM');
    const query = req.query as { kind?: string; severity?: string; userId?: string; limit?: string };

    const kind = kindOf(query.kind);
    const severity =
      query.severity && SEVERITIES.has(query.severity.toUpperCase())
        ? query.severity.toUpperCase()
        : undefined;

    const where = {
      ...(kind ? { kind } : {}),
      ...(severity ? { severity } : {}),
      ...(query.userId ? { userId: query.userId } : {}),
    };

    const [rows, grouped, criticalOpen] = await Promise.all([
      prisma.securityEvent.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: limitOf(query.limit),
      }),
      prisma.securityEvent.groupBy({
        by: ['kind'],
        where: { createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) } },
        _count: { _all: true },
      }),
      prisma.securityEvent.count({
        where: { severity: 'CRITICAL', createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) } },
      }),
    ]);

    return {
      events: rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        severity: row.severity as 'INFO' | 'WARN' | 'CRITICAL',
        userId: row.userId,
        ip: row.ip,
        userAgent: row.userAgent,
        metadata: row.metadata ? (JSON.parse(row.metadata) as Record<string, unknown>) : null,
        createdAt: row.createdAt.toISOString(),
      })),
      lastDay: Object.fromEntries(grouped.map((row) => [row.kind, row._count._all])),
      criticalOpen,
    };
  });
}

import type { FastifyInstance } from 'fastify';
import { adminUserActivityQuerySchema, adminUserBanSchema, adminUserSuspendSchema } from '@qisso/shared';
import { prisma } from '../../lib/db.js';
import { audit, requireCapability } from '../../lib/admin.js';
import { adminUserRow } from './adminUserRow.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { parse } from '../../lib/http.js';

const DAY = 24 * 60 * 60 * 1000;

/** A block on the account also ends every live session; a banned reader must not keep reading. */
async function revokeSessions(userId: string): Promise<void> {
  await prisma.authSession.deleteMany({ where: { userId } });
}

/**
 * PRD §32 user management. Suspension, ban and unban are separate calls rather
 * than one PATCH so the audit trail says which decision was taken, and so a
 * suspension always carries an end date while a ban never does.
 */
export async function adminUserRoutes(app: FastifyInstance): Promise<void> {
  app.post('/admin/users/:id/suspend', async (req) => {
    const auth = await requireCapability(app, req, 'MODERATION');
    const { id } = req.params as { id: string };
    const input = parse(adminUserSuspendSchema, req.body ?? {});
    const existing = await prisma.user.findUnique({ where: { id } });
    if (!existing) throw notFound('User not found');
    if (existing.id === auth.id) throw badRequest('self_sanction', 'You cannot suspend your own account');

    const until = new Date(Date.now() + input.days * DAY);
    const updated = await prisma.user.update({
      where: { id },
      data: {
        banned: true,
        banReason: input.reason,
        bannedUntil: until,
        bannedBy: auth.id,
      },
      include: { wallet: true },
    });
    await revokeSessions(id);
    await audit(auth.id, 'USER_SUSPENDED', 'USER', id, {
      reason: input.reason,
      until: until.toISOString(),
      days: input.days,
    });
    return adminUserRow(updated, { coins: updated.wallet?.coinBalance ?? 0, viewerRole: auth.role });
  });

  app.post('/admin/users/:id/ban', async (req) => {
    const auth = await requireCapability(app, req, 'MODERATION');
    const { id } = req.params as { id: string };
    const input = parse(adminUserBanSchema, req.body ?? {});
    const existing = await prisma.user.findUnique({ where: { id } });
    if (!existing) throw notFound('User not found');
    if (existing.id === auth.id) throw badRequest('self_sanction', 'You cannot ban your own account');

    const updated = await prisma.user.update({
      where: { id },
      data: { banned: true, banReason: input.reason, bannedUntil: null, bannedBy: auth.id },
      include: { wallet: true },
    });
    await revokeSessions(id);
    await audit(auth.id, 'USER_BANNED', 'USER', id, { reason: input.reason });
    return adminUserRow(updated, { coins: updated.wallet?.coinBalance ?? 0, viewerRole: auth.role });
  });

  app.post('/admin/users/:id/unban', async (req) => {
    const auth = await requireCapability(app, req, 'MODERATION');
    const { id } = req.params as { id: string };
    const existing = await prisma.user.findUnique({ where: { id } });
    if (!existing) throw notFound('User not found');

    const updated = await prisma.user.update({
      where: { id },
      data: { banned: false, banReason: null, bannedUntil: null, bannedBy: null },
      include: { wallet: true },
    });
    await audit(auth.id, 'USER_UNBANNED', 'USER', id, {
      previousReason: existing.banReason ?? null,
      previousUntil: existing.bannedUntil?.toISOString() ?? null,
    });
    return adminUserRow(updated, { coins: updated.wallet?.coinBalance ?? 0, viewerRole: auth.role });
  });

  /** What readers reported about this account, so one screen answers "why is this person banned?". */
  app.get('/admin/users/:id/reports', async (req) => {
    await requireCapability(app, req, 'MODERATION');
    const { id } = req.params as { id: string };
    const target = await prisma.user.findUnique({ where: { id }, select: { id: true } });
    if (!target) throw notFound('User not found');

    const rows = await prisma.report.findMany({
      where: { targetType: 'USER', targetId: id },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    const reporterIds = [...new Set(rows.map((item) => item.reporterId).filter((id): id is string => Boolean(id)))];
    const reporters = await prisma.user.findMany({
      where: { id: { in: reporterIds } },
      select: { id: true, displayName: true },
    });
    const byId = new Map(reporters.map((reporter) => [reporter.id, reporter]));

    return rows.map((report) => ({
      id: report.id,
      targetType: report.targetType,
      targetId: report.targetId,
      reason: report.reason,
      details: report.details ?? null,
      status: report.status,
      adminNote: report.adminNote ?? null,
      createdAt: report.createdAt.toISOString(),
      resolvedAt: report.resolvedAt?.toISOString() ?? null,
      reporter: report.reporterId
        ? (byId.get(report.reporterId) ?? { id: report.reporterId, displayName: '—' })
        : { id: 'anonymous', displayName: report.claimantName ?? 'Rights holder' },
    }));
  });

  /**
   * The account's own trail: what it did and what was done to it, in one list.
   * Both halves come from the same audit table, so the order is the real order.
   */
  app.get('/admin/users/:id/activity', async (req) => {
    await requireCapability(app, req, 'USERS');
    const { id } = req.params as { id: string };
    const query = parse(adminUserActivityQuerySchema, req.query ?? {});
    const target = await prisma.user.findUnique({ where: { id }, select: { id: true } });
    if (!target) throw notFound('User not found');

    const rows = await prisma.auditLog.findMany({
      where: {
        OR: [
          { targetType: 'USER', targetId: id },
          { actorId: id },
        ],
      },
      orderBy: { createdAt: 'desc' },
      take: query.limit,
    });
    const actors = await prisma.user.findMany({
      where: { id: { in: [...new Set(rows.map((item) => item.actorId))] } },
      select: { id: true, displayName: true, role: true },
    });
    const byId = new Map(actors.map((actor) => [actor.id, actor]));

    return rows.map((entry) => ({
      id: entry.id,
      action: entry.action,
      targetType: entry.targetType,
      targetId: entry.targetId,
      metadata: entry.metadata,
      createdAt: entry.createdAt.toISOString(),
      actor: byId.get(entry.actorId) ?? null,
      side: entry.actorId === id ? 'ACTOR' : 'TARGET',
    }));
  });
}

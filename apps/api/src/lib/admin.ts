import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ADMIN_CAPABILITIES, type AdminCapability } from '@qisso/shared';
import { prisma } from './db.js';
import { type AuthUser } from './auth.js';
import { realtime } from './realtime.js';

/**
 * Admin work is split by capability, not by a single ADMIN role: a moderator must
 * not see bank accounts, and finance must not publish stories. ADMIN holds all of them.
 */
export async function requireCapability(
  app: FastifyInstance,
  req: FastifyRequest,
  capability: AdminCapability,
): Promise<AuthUser> {
  const allowed = ADMIN_CAPABILITIES[capability] as readonly string[];
  const user = await app.requireRole(req, allowed as string[]);
  return user;
}

/**
 * PRD §41 real-time admin events: the queue tabs update themselves instead of
 * being refreshed by hand. Only staff sockets receive these, and only staff who
 * hold the capability that owns the queue.
 */
export async function broadcastToStaff(
  event: { type: string; [key: string]: unknown },
  capability: AdminCapability,
): Promise<void> {
  const roles = ADMIN_CAPABILITIES[capability] as readonly string[];
  const staff = await prisma.user.findMany({
    where: { role: { in: [...roles] }, banned: false, deletedAt: null },
    select: { id: true },
  });
  realtime.broadcast(
    staff.map((member) => member.id),
    event,
  );
}

/** Every privileged write leaves a row; the audit tab is the only reader. */
export async function audit(
  actorId: string,
  action: string,
  targetType: string,
  targetId: string,
  metadata?: Record<string, unknown>,
): Promise<void> {
  await prisma.auditLog.create({
    data: {
      actorId,
      action,
      targetType,
      targetId,
      ...(metadata ? { metadata: JSON.stringify(metadata) } : {}),
    },
  });
}

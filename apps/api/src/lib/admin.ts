import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ADMIN_CAPABILITIES, type AdminCapability } from '@qisso/shared';
import { config } from '../config.js';
import { prisma } from './db.js';
import { type AuthUser } from './auth.js';
import { AppError } from './errors.js';
import { realtime } from './realtime.js';
import { recordRequestEvent } from './securityEvents.js';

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
  let user: AuthUser;
  try {
    user = await app.requireRole(req, allowed as string[]);
  } catch (error) {
    // A reader probing an admin route is worth a row: it is how a stolen token or
    // a stale role shows up before anything is changed.
    if (error instanceof AppError && error.status === 403) {
      await recordRequestEvent(req, 'PERMISSION_DENIED', {
        metadata: { capability, url: req.url.split('?')[0] },
      });
    }
    throw error;
  }

  /**
   * PRD §43 "Admin MFA". An account that can approve payouts or read bank details
   * is the one credential worth stealing, so a staff account without a second
   * factor gets a code the client can act on rather than a flat refusal.
   */
  if (config.security.requireAdminMfa && !user.mfaEnabled) {
    await recordRequestEvent(req, 'MFA_ENROLMENT_REQUIRED', {
      userId: user.id,
      metadata: { capability, role: user.role },
    });
    throw new AppError(
      403,
      'mfa_enrolment_required',
      'Two-factor authentication must be enabled before using the admin panel',
    );
  }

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

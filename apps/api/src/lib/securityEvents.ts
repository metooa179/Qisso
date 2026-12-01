import type { FastifyRequest } from 'fastify';
import { prisma } from './db.js';

/**
 * PRD §43 "security audit logs". `AuditLog` answers "who changed this record" and
 * needs an actor; a security event often has none — a failed login, a forged
 * webhook, a scanner hit — so it gets its own table instead of a fake actor row.
 */
export const SECURITY_EVENT_KINDS = [
  'LOGIN_FAILED',
  'LOGIN_BLOCKED',
  'TOTP_FAILED',
  'TOTP_REPLAYED',
  'TOTP_DISABLED',
  'REFRESH_REUSED',
  'WEBHOOK_REJECTED',
  'AD_SSV_REJECTED',
  'ORIGIN_REJECTED',
  'HTTPS_REQUIRED',
  'RATE_LIMITED',
  'PERMISSION_DENIED',
  'MFA_ENROLMENT_REQUIRED',
  'UPLOAD_REJECTED',
  'MALWARE_DETECTED',
  'SECRET_MISSING',
] as const;

export type SecurityEventKind = (typeof SECURITY_EVENT_KINDS)[number];

export type SecuritySeverity = 'INFO' | 'WARN' | 'CRITICAL';

export interface SecurityEventInput {
  kind: SecurityEventKind;
  severity?: SecuritySeverity;
  userId?: string | null;
  ip?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown>;
}

const CRITICAL: ReadonlySet<SecurityEventKind> = new Set([
  'REFRESH_REUSED',
  'MALWARE_DETECTED',
  'WEBHOOK_REJECTED',
  'SECRET_MISSING',
]);

export function severityOf(kind: SecurityEventKind): SecuritySeverity {
  if (CRITICAL.has(kind)) return 'CRITICAL';
  if (kind === 'LOGIN_FAILED' || kind === 'TOTP_FAILED' || kind === 'UPLOAD_REJECTED') return 'INFO';
  return 'WARN';
}

/** Best-effort: a logging failure must never turn a 401 into a 500. */
export async function recordSecurityEvent(input: SecurityEventInput): Promise<void> {
  await prisma.securityEvent
    .create({
      data: {
        kind: input.kind,
        severity: input.severity ?? severityOf(input.kind),
        userId: input.userId ?? null,
        ip: input.ip ?? null,
        userAgent: input.userAgent?.slice(0, 300) ?? null,
        metadata: input.metadata ? JSON.stringify(input.metadata) : null,
      },
    })
    .catch(() => undefined);
}

/** The request-shaped wrapper, so callers do not hand-copy ip and user agent. */
export async function recordRequestEvent(
  req: FastifyRequest,
  kind: SecurityEventKind,
  input: Omit<SecurityEventInput, 'kind' | 'ip' | 'userAgent'> = {},
): Promise<void> {
  await recordSecurityEvent({
    kind,
    userId: input.userId ?? req.currentUser?.id ?? null,
    ip: req.ip,
    userAgent: req.headers['user-agent'] ?? null,
    metadata: input.metadata,
    severity: input.severity,
  });
}

/**
 * A password-spray looks like one failure per address until you count them per IP.
 * The count drives the admin alert, not the login decision: rate limiting already
 * answers the flood, and locking an account on a shared IP would be a gift to an
 * attacker who knows a victim's email.
 */
export async function recentFailureCount(ip: string, kind: SecurityEventKind, minutes = 15): Promise<number> {
  return prisma.securityEvent.count({
    where: { ip, kind, createdAt: { gte: new Date(Date.now() - minutes * 60_000) } },
  });
}

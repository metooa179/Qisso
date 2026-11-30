import type { FastifyRequest } from 'fastify';
import type { AuthSession as AuthSessionRow } from '@prisma/client';
import type { AuthSessionView } from '@qisso/shared';
import { config } from '../../config.js';
import { prisma } from '../../lib/db.js';
import { AppError } from '../../lib/errors.js';
import { hashToken, opaqueToken } from '../../lib/tokens.js';
import { recordSecurityEvent } from '../../lib/securityEvents.js';

/** How long a device may keep refreshing before it must sign in again. */
const REFRESH_TTL_MS = config.refreshTtlDays * 24 * 60 * 60 * 1000;

export interface DeviceInfo {
  deviceId: string;
  deviceName: string | null;
  userAgent: string | null;
  ip: string | null;
}

/**
 * The client sends a stable `x-device-id` it generates once per install. When it
 * does not (curl, an older build), the user agent and address stand in, so two
 * browsers on one machine still count as two devices.
 */
export function deviceFrom(req: FastifyRequest): DeviceInfo {
  const header = (name: string) => {
    const value = req.headers[name];
    return Array.isArray(value) ? value[0] : value;
  };
  const userAgent = header('user-agent')?.slice(0, 200) ?? null;
  const ip = req.ip ?? null;
  const sent = header('x-device-id')?.trim().slice(0, 80);
  return {
    deviceId: sent || hashToken(`${userAgent ?? 'unknown'}|${ip ?? 'unknown'}`).slice(0, 32),
    deviceName: header('x-device-name')?.trim().slice(0, 60) ?? null,
    userAgent,
    ip,
  };
}

export interface StartedSession {
  refreshToken: string;
  session: AuthSessionRow;
  /** True when the account already had another device and this one is new. */
  newDevice: boolean;
}

/**
 * Opens a session for a device that just proved who it is. A device that already
 * holds a live session keeps its row and simply gets a fresh token, so the device
 * list shows phones rather than every sign-in.
 */
export async function startSession(
  userId: string,
  device: DeviceInfo,
): Promise<StartedSession> {
  const token = opaqueToken();
  const expiresAt = new Date(Date.now() + REFRESH_TTL_MS);
  const [existing, priorSessions] = await Promise.all([
    prisma.authSession.findFirst({
      where: { userId, deviceId: device.deviceId, revokedAt: null },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.authSession.count({ where: { userId } }),
  ]);

  const session = existing
    ? await prisma.authSession.update({
        where: { id: existing.id },
        data: {
          tokenHash: hashToken(token),
          previousHash: null,
          deviceName: device.deviceName ?? existing.deviceName,
          userAgent: device.userAgent ?? existing.userAgent,
          ip: device.ip ?? existing.ip,
          lastSeenAt: new Date(),
          expiresAt,
        },
      })
    : await prisma.authSession.create({
        data: {
          userId,
          deviceId: device.deviceId,
          deviceName: device.deviceName,
          userAgent: device.userAgent,
          ip: device.ip,
          tokenHash: hashToken(token),
          expiresAt,
        },
      });

  return { refreshToken: token, session, newDevice: !existing && priorSessions > 0 };
}

export interface RotatedSession {
  refreshToken: string;
  session: AuthSessionRow;
  userId: string;
}

/**
 * Exchanges a refresh token for a new one. The old token dies in the same write,
 * so a copy that arrives after the real client already rotated can only be the
 * leak: presenting it revokes the device session instead of handing out a token.
 */
export async function rotateSession(refreshToken: string): Promise<RotatedSession> {
  const hash = hashToken(refreshToken);
  const session = await prisma.authSession.findUnique({ where: { tokenHash: hash } });

  if (!session) {
    const replayed = await prisma.authSession.findFirst({ where: { previousHash: hash } });
    if (replayed) {
      await prisma.authSession.update({
        where: { id: replayed.id },
        data: { revokedAt: new Date(), revokedReason: 'REUSE' },
      });
      await recordSecurityEvent({
        kind: 'REFRESH_REUSED',
        userId: replayed.userId,
        metadata: { sessionId: replayed.id, reason: 'previous_token_presented' },
      });
      throw new AppError(
        401,
        'refresh_reused',
        'This session was used from another place. Sign in again.',
      );
    }
    throw new AppError(401, 'session_unknown', 'This session has ended. Sign in again.');
  }

  if (session.revokedAt) {
    throw new AppError(401, 'session_revoked', 'This session has ended. Sign in again.');
  }
  if (session.expiresAt.getTime() <= Date.now()) {
    await prisma.authSession.update({
      where: { id: session.id },
      data: { revokedAt: new Date(), revokedReason: 'EXPIRED' },
    });
    throw new AppError(401, 'session_expired', 'This session has expired. Sign in again.');
  }

  const token = opaqueToken();
  const rotated = await prisma.authSession.update({
    where: { id: session.id },
    data: {
      tokenHash: hashToken(token),
      previousHash: session.tokenHash,
      lastSeenAt: new Date(),
    },
  });
  return { refreshToken: token, session: rotated, userId: session.userId };
}

export async function revokeSession(sessionId: string, reason: string): Promise<void> {
  await prisma.authSession.updateMany({
    where: { id: sessionId, revokedAt: null },
    data: { revokedAt: new Date(), revokedReason: reason },
  });
}

export async function revokeSessionByToken(refreshToken: string, reason: string): Promise<void> {
  await prisma.authSession.updateMany({
    where: { tokenHash: hashToken(refreshToken), revokedAt: null },
    data: { revokedAt: new Date(), revokedReason: reason },
  });
}

/** Every device of one account. Used by "log out everywhere", password changes and delete. */
export async function revokeAllSessions(userId: string, reason: string): Promise<void> {
  await prisma.authSession.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date(), revokedReason: reason },
  });
}

export function sessionView(row: AuthSessionRow, currentId?: string | null): AuthSessionView {
  return {
    id: row.id,
    deviceId: row.deviceId,
    deviceName: row.deviceName,
    userAgent: row.userAgent,
    ip: row.ip,
    current: row.id === currentId,
    lastSeenAt: row.lastSeenAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
  };
}

/** Live sessions, newest first. Revoked and expired rows stay for the audit trail. */
export async function listSessions(
  userId: string,
  currentId?: string | null,
): Promise<AuthSessionView[]> {
  const rows = await prisma.authSession.findMany({
    where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { lastSeenAt: 'desc' },
  });
  return rows.map((row) => sessionView(row, currentId));
}

/** The session a request's device holds, for the "this device" marker and sign-out. */
export async function currentSessionId(
  userId: string,
  device: DeviceInfo,
): Promise<string | null> {
  const row = await prisma.authSession.findFirst({
    where: { userId, deviceId: device.deviceId, revokedAt: null },
    orderBy: { lastSeenAt: 'desc' },
    select: { id: true },
  });
  return row?.id ?? null;
}

import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { User } from '@prisma/client';
import { prisma } from './db.js';
import { verifyToken } from './crypto.js';
import { forbidden, unauthorized } from './errors.js';
import { isSuperAdmin } from '@qisso/shared';

export interface AuthUser {
  id: string;
  email: string;
  role: string;
  displayName: string;
  locale: string;
  /** PRD §43: staff without a second factor are refused privileged routes. */
  mfaEnabled: boolean;
}

declare module 'fastify' {
  interface FastifyRequest {
    /** Populated by `app.authenticate`; null for anonymous requests. */
    currentUser: AuthUser | null;
  }
}

/**
 * A temporary suspension lifts itself: `bannedUntil` in the past means the
 * account is usable again, without a job having to flip the flag back.
 */
export function isSuspended(user: { banned: boolean; bannedUntil?: Date | null }): boolean {
  if (!user.banned) return false;
  return !user.bannedUntil || user.bannedUntil.getTime() > Date.now();
}

/** What a token was minted for. A socket ticket is not a bearer token and vice versa. */
export type TokenUse = 'access' | 'realtime';

/**
 * Resolve a raw token to a live account. Shared by the HTTP bearer path and the
 * WebSocket ticket path, so revocation rules can never drift apart.
 *
 * The scope check is what keeps the two apart: a 60-second ticket travels in a
 * query string, so it must not open the REST API, and a full session token must
 * not be pasted into a URL where proxies keep it in their logs.
 */
export async function userFromToken(token: string, use: TokenUse = 'access'): Promise<AuthUser | null> {
  const payload = verifyToken(token);
  if (!payload) return null;
  if (use === 'realtime' ? payload.scope !== 'realtime' : payload.scope !== undefined) return null;

  // A token minted for a session dies with that session, so "sign out this
  // device" is immediate instead of waiting for the JWT to expire. One query
  // fetches both the session and its user.
  let user: User | null;
  if (payload.sid) {
    const session = await prisma.authSession.findUnique({
      where: { id: payload.sid },
      include: { user: true },
    });
    if (!session || session.userId !== payload.sub) return null;
    if (session.revokedAt || session.expiresAt.getTime() <= Date.now()) return null;
    user = session.user;
  } else {
    user = await prisma.user.findUnique({ where: { id: payload.sub } });
  }
  if (!user || isSuspended(user) || user.deletedAt) return null;
  if ((payload.sv ?? 0) !== user.sessionVersion) return null;
  return {
    id: user.id,
    email: user.email,
    role: user.role,
    displayName: user.displayName,
    locale: user.locale,
    mfaEnabled: Boolean(user.totpEnabledAt),
  };
}

/**
 * Why a token that verifies still does not open the door. A suspended reader used
 * to be told "Authentication required", which reads like a bug and gives them
 * nothing to act on; PRD §50 asks for a message a person can understand.
 */
export interface SuspensionNotice {
  reason: string | null;
  until: string | null;
}

export async function suspensionFromToken(token: string): Promise<SuspensionNotice | null> {
  const payload = verifyToken(token);
  if (!payload || payload.scope !== undefined) return null;
  const user = await prisma.user.findUnique({
    where: { id: payload.sub },
    select: { banned: true, bannedUntil: true, banReason: true, sessionVersion: true },
  });
  if (!user || !isSuspended(user)) return null;
  if ((payload.sv ?? 0) !== user.sessionVersion) return null;
  return {
    reason: user.banReason,
    until: user.bannedUntil ? user.bannedUntil.toISOString() : null,
  };
}

export async function loadUserFromRequest(req: FastifyRequest): Promise<AuthUser | null> {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return null;
  return userFromToken(header.slice(7).trim());
}

export function registerAuth(app: FastifyInstance): void {
  app.decorateRequest('currentUser', null);

  app.decorate('authenticate', async (req: FastifyRequest): Promise<AuthUser> => {
    const user = await loadUserFromRequest(req);
    if (!user) {
      const header = req.headers.authorization;
      const notice = header?.startsWith('Bearer ')
        ? await suspensionFromToken(header.slice(7).trim()).catch(() => null)
        : null;
      if (notice) {
        const error = forbidden(
          notice.until
            ? 'This account is suspended until the date shown in your inbox.'
            : 'This account is suspended.',
          'account_suspended',
        );
        Object.assign(error, { payload: notice });
        throw error;
      }
      throw unauthorized();
    }
    req.currentUser = user;
    return user;
  });

  // For surfaces a signed-out visitor may read: same lookup, no 401.
  app.decorate('optionalUser', async (req: FastifyRequest): Promise<AuthUser | null> => {
    const user = await loadUserFromRequest(req);
    if (user) req.currentUser = user;
    return user;
  });

  app.decorate(
    'requireRole',
    async (req: FastifyRequest, roles: string[]): Promise<AuthUser> => {
      const user = await loadUserFromRequest(req);
      if (!user) throw unauthorized();
      // Set before the role check so a denied request is still attributable in the
      // security log; otherwise every 403 would be logged against nobody.
      req.currentUser = user;
      if (!roles.includes(user.role) && !isSuperAdmin(user.role)) throw forbidden();
      return user;
    },
  );
}

declare module 'fastify' {
  interface FastifyInstance {
    authenticate: (req: FastifyRequest) => Promise<AuthUser>;
    optionalUser: (req: FastifyRequest) => Promise<AuthUser | null>;
    requireRole: (req: FastifyRequest, roles: string[]) => Promise<AuthUser>;
  }
}

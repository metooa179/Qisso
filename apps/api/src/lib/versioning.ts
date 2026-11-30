import type { FastifyRequest } from 'fastify';

/**
 * PRD §37.2. The version prefix is stripped before routing (`rewriteUrl`), so by
 * the time any hook runs the URL no longer says which surface the client used.
 * The rewrite marks the request instead, and the response hook reads the mark.
 */
export const API_VERSION = Symbol.for('qisso.apiVersion');

export type VersionedRequest = FastifyRequest & { [API_VERSION]?: number };

/** Current version. A future `/v2` becomes another branch in `stripVersion`. */
export const CURRENT_API_VERSION = 1;

/** PRD §40 spells the versioned surface `/api/v1`; the shorter `/v1` stays as an alias. */
export const CANONICAL_PREFIX = '/api/v1';

const PREFIXES = [CANONICAL_PREFIX, '/v1'] as const;

/**
 * Returns the URL to route on, or null when nothing was stripped.
 * `/api/v1/stories` and `/v1/stories` both route as `/stories`, `/api/v1?x=1` as `/?x=1`.
 */
export function stripVersion(url: string): string | null {
  for (const prefix of PREFIXES) {
    if (url === prefix) return '/';
    if (url.startsWith(`${prefix}/`)) return url.slice(prefix.length);
    if (url.startsWith(`${prefix}?`)) return `/${url.slice(prefix.length + 1)}`;
  }
  return null;
}

/**
 * `rewriteUrl` runs before Fastify builds its request wrapper, so the mark goes on
 * the raw Node request and is read back from `req.raw`.
 */
export function markVersion(req: FastifyRequest['raw'] | FastifyRequest): void {
  const target = ('raw' in req && req.raw ? req.raw : req) as unknown as VersionedRequest;
  target[API_VERSION] = CURRENT_API_VERSION;
}

export function versionOf(req: FastifyRequest): number | undefined {
  return (req.raw as unknown as VersionedRequest)[API_VERSION];
}

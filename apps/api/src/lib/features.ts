import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { prisma } from './db.js';
import { serviceUnavailable } from './errors.js';
import { audit } from './admin.js';
import { userFromToken } from './auth.js';

/**
 * PRD §48. An operator has to be able to switch messaging, calling, ads, Meera and
 * the premium economy off without a deploy — usually because something is on fire
 * — and to hand a new feature to a slice of users before everyone gets it.
 *
 * A missing row means "shipped": the platform ships with these features on, so a
 * fresh database or a new key is not an outage. Only an explicit row can turn
 * something off.
 */
export const FEATURE_KEYS = [
  'messaging',
  'calling',
  'ads',
  'meera',
  'premium',
  'personalizedFeed',
] as const;
export type FeatureKey = (typeof FEATURE_KEYS)[number];

export interface FeatureFlagView {
  key: string;
  enabled: boolean;
  rolloutPercent: number;
  allowUserIds: string[];
  description: string | null;
  updatedAt: string | null;
}

interface FlagRow {
  key: string;
  enabled: boolean;
  rolloutPercent: number;
  allowUserIds: string[];
}

/** Flags change rarely and are read on every request, so one query serves a burst. */
const CACHE_TTL_MS = 10_000;
let cache: { at: number; rows: Map<string, FlagRow> } | null = null;

export function invalidateFlags(): void {
  cache = null;
}

function parseAllowList(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function toRow(row: {
  key: string;
  enabled: boolean;
  rolloutPercent: number;
  allowUserIds: string;
}): FlagRow {
  return {
    key: row.key,
    enabled: row.enabled,
    rolloutPercent: Math.min(100, Math.max(0, row.rolloutPercent)),
    allowUserIds: parseAllowList(row.allowUserIds),
  };
}

async function loadFlags(): Promise<Map<string, FlagRow>> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.rows;
  const rows = await prisma.featureFlag.findMany();
  const map = new Map(rows.map((row) => [row.key, toRow(row)]));
  cache = { at: Date.now(), rows: map };
  return map;
}

/**
 * A stable 0–99 bucket per (user, feature). Hashing the pair rather than the user
 * alone means one feature at 10% is not always the same tenth of the audience,
 * while a given user never flip-flops between requests.
 */
export function bucketOf(userId: string, key: string): number {
  const digest = createHash('sha256').update(`${key}:${userId}`).digest();
  return digest.readUInt32BE(0) % 100;
}

export function decide(flag: FlagRow | undefined, userId: string | null): boolean {
  if (!flag) return true;
  if (userId && flag.allowUserIds.includes(userId)) return true;
  if (!flag.enabled) return false;
  if (flag.rolloutPercent >= 100) return true;
  // An anonymous caller has no bucket, so a partial rollout does not include them.
  if (!userId) return false;
  return bucketOf(userId, flag.key) < flag.rolloutPercent;
}

export async function isFeatureOn(key: FeatureKey | string, userId: string | null): Promise<boolean> {
  const flags = await loadFlags().catch(() => new Map<string, FlagRow>());
  return decide(flags.get(key), userId);
}

/** The shape clients read to hide a button instead of showing one that 503s. */
export async function featureStates(userId: string | null): Promise<Record<FeatureKey, boolean>> {
  const flags = await loadFlags().catch(() => new Map<string, FlagRow>());
  return Object.fromEntries(
    FEATURE_KEYS.map((key) => [key, decide(flags.get(key), userId)]),
  ) as Record<FeatureKey, boolean>;
}

/**
 * Refuses the request when an operator has switched the feature off.
 *
 * Identity is only resolved when it can change the answer — a flag that is fully on
 * needs no token work, and a flag row that does not exist means "shipped". Most
 * requests therefore cost nothing beyond the cached flag map.
 */
export async function requireFeature(
  app: FastifyInstance,
  req: FastifyRequest,
  key: FeatureKey,
): Promise<void> {
  void app;
  const flags = await loadFlags().catch(() => new Map<string, FlagRow>());
  const flag = flags.get(key);
  if (!flag) return;
  if (flag.enabled && flag.rolloutPercent >= 100) return;

  let userId = req.currentUser?.id ?? null;
  if (!userId) {
    const header = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : null;
    if (token) userId = (await userFromToken(token).catch(() => null))?.id ?? null;
  }
  if (decide(flag, userId)) return;
  throw serviceUnavailable('feature_disabled', 'This feature is switched off right now.');
}

export async function listFlags(): Promise<FeatureFlagView[]> {
  const rows = await prisma.featureFlag.findMany({ orderBy: { key: 'asc' } });
  const byKey = new Map(rows.map((row) => [row.key, row]));
  // Known keys always appear, so the panel shows the switches before anyone flips them.
  const keys = [...new Set([...FEATURE_KEYS, ...rows.map((row) => row.key)])].sort();
  return keys.map((key) => {
    const row = byKey.get(key);
    return {
      key,
      enabled: row?.enabled ?? true,
      rolloutPercent: row?.rolloutPercent ?? 100,
      allowUserIds: row ? parseAllowList(row.allowUserIds) : [],
      description: row?.description ?? null,
      updatedAt: row?.updatedAt.toISOString() ?? null,
    };
  });
}

export interface SetFlagInput {
  enabled?: boolean;
  rolloutPercent?: number;
  allowUserIds?: string[];
  description?: string | null;
}

export async function setFlag(
  key: string,
  input: SetFlagInput,
  actorId: string,
): Promise<FeatureFlagView> {
  const data = {
    ...(input.enabled === undefined ? {} : { enabled: input.enabled }),
    ...(input.rolloutPercent === undefined ? {} : { rolloutPercent: input.rolloutPercent }),
    ...(input.allowUserIds === undefined ? {} : { allowUserIds: JSON.stringify(input.allowUserIds) }),
    ...(input.description === undefined ? {} : { description: input.description }),
    updatedBy: actorId,
  };

  const row = await prisma.featureFlag.upsert({
    where: { key },
    create: {
      key,
      enabled: input.enabled ?? true,
      rolloutPercent: input.rolloutPercent ?? 100,
      allowUserIds: JSON.stringify(input.allowUserIds ?? []),
      description: input.description ?? null,
      updatedBy: actorId,
    },
    update: data,
  });
  invalidateFlags();
  await audit(actorId, 'FEATURE_FLAG_UPDATED', 'FeatureFlag', key, {
    enabled: row.enabled,
    rolloutPercent: row.rolloutPercent,
    allowUserIds: parseAllowList(row.allowUserIds),
  });
  return {
    key: row.key,
    enabled: row.enabled,
    rolloutPercent: row.rolloutPercent,
    allowUserIds: parseAllowList(row.allowUserIds),
    description: row.description,
    updatedAt: row.updatedAt.toISOString(),
  };
}

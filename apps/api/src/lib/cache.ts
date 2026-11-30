import type { Redis } from 'ioredis';
import { config } from '../config.js';

/**
 * PRD §37.3. Two drivers behind one interface:
 *
 * - `memory` (default) keeps a Map in the process. Correct for one node, needs no
 *   service, and every test runs on it.
 * - `redis` shares entries between nodes. A Redis that is down must never fail a
 *   request, so every call falls back to the loader — the cache is an optimisation,
 *   never a dependency.
 */

export interface CacheDriver {
  readonly kind: 'memory' | 'redis';
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  del(key: string): Promise<void>;
  close(): Promise<void>;
}

interface Entry {
  value: string;
  expiresAt: number;
}

export function createMemoryCache(): CacheDriver {
  const store = new Map<string, Entry>();
  return {
    kind: 'memory',
    async get(key) {
      const entry = store.get(key);
      if (!entry) return null;
      if (entry.expiresAt <= Date.now()) {
        store.delete(key);
        return null;
      }
      return entry.value;
    },
    async set(key, value, ttlSeconds) {
      store.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
    },
    async del(key) {
      store.delete(key);
    },
    async close() {
      store.clear();
    },
  };
}

export async function createRedisCache(url: string): Promise<CacheDriver> {
  const { default: RedisClient } = await import('ioredis');
  const client: Redis = new RedisClient(url, {
    keyPrefix: config.redis.keyPrefix,
    // Queue while the socket is still connecting; fail fast once it is known bad.
    maxRetriesPerRequest: 1,
    connectTimeout: 3000,
  });
  // An unhandled 'error' event would crash the process on a network blip.
  client.on('error', () => {});

  return {
    kind: 'redis',
    async get(key) {
      return client.get(key);
    },
    async set(key, value, ttlSeconds) {
      await client.set(key, value, 'EX', ttlSeconds);
    },
    async del(key) {
      await client.del(key);
    },
    async close() {
      await client.quit().catch(() => client.disconnect());
    },
  };
}

let driver: CacheDriver | null = null;
let initialising: Promise<CacheDriver> | null = null;

export async function getCache(): Promise<CacheDriver> {
  if (driver) return driver;
  if (initialising) return initialising;

  initialising = (async () => {
    if (!config.redis.url) {
      driver = createMemoryCache();
      return driver;
    }
    try {
      driver = await createRedisCache(config.redis.url);
    } catch {
      // A missing or unreachable Redis degrades to memory rather than blocking boot.
      driver = createMemoryCache();
    }
    return driver;
  })();

  return initialising;
}

/** Tests swap in a fresh driver so one case cannot see another case's entries. */
export function setCacheForTests(next: CacheDriver | null): void {
  driver = next;
  initialising = null;
}

export async function closeCache(): Promise<void> {
  await driver?.close();
  driver = null;
  initialising = null;
}

/**
 * Read-through helper. Any cache failure — serialisation, timeout, Redis down —
 * runs the loader instead, so a broken cache looks like a slow request, not a 500.
 */
export async function cacheRemember<T>(
  key: string,
  ttlSeconds: number,
  loader: () => Promise<T>,
): Promise<T> {
  let cache: CacheDriver;
  try {
    cache = await getCache();
  } catch {
    return loader();
  }

  try {
    const hit = await cache.get(key);
    if (hit !== null) return JSON.parse(hit) as T;
  } catch {
    // fall through to the loader
  }

  const value = await loader();
  try {
    await cache.set(key, JSON.stringify(value), ttlSeconds);
  } catch {
    // a cache write failure must not fail the request
  }
  return value;
}

/**
 * PRD §49 "AI usage limits". A per-subject daily counter is the smallest thing that
 * stops one reader from spending the whole model budget; the cache is where it
 * lives because losing it costs at most one extra day of headroom.
 */
export async function consumeDailyQuota(
  scope: string,
  subject: string,
  limit: number,
): Promise<{ allowed: boolean; used: number; limit: number }> {
  if (limit <= 0) return { allowed: false, used: 0, limit };

  const day = new Date().toISOString().slice(0, 10);
  const key = `quota:${scope}:${day}:${subject}`;
  const secondsLeft = 24 * 60 * 60 - (Date.now() % (24 * 60 * 60 * 1000)) / 1000;

  let cache: CacheDriver;
  try {
    cache = await getCache();
  } catch {
    return { allowed: true, used: 0, limit };
  }

  try {
    const raw = await cache.get(key);
    const used = raw ? Number.parseInt(raw, 10) || 0 : 0;
    if (used >= limit) return { allowed: false, used, limit };
    await cache.set(key, String(used + 1), Math.max(1, Math.ceil(secondsLeft)));
    return { allowed: true, used: used + 1, limit };
  } catch {
    // A broken counter must not take the feature down with it.
    return { allowed: true, used: 0, limit };
  }
}

/** One key, dropped. Used where a write makes a cached read wrong immediately. */
export async function cacheForget(key: string): Promise<void> {
  try {
    const cache = await getCache();
    await cache.del(key);
  } catch {
    // A stale entry expires on its own; a failure here must not fail the write.
  }
}

/**
 * PRD §46. Public reference data — the shelf catalogue, coin packs, plans — changes
 * rarely and is read on almost every screen, so it is served from the cache and
 * dropped by the admin write that changes it.
 */
export const REFERENCE_TTL_SECONDS = 300;

export const referenceKeys = {
  categories: 'ref:categories:v1',
  coinPacks: 'ref:coin-packs:v1',
  membershipPlans: 'ref:membership-plans:v1',
  languages: 'ref:languages:v1',
  homeAnonymous: 'ref:home-anonymous:v1',
} as const;

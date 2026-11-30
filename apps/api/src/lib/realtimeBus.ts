import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import { config } from '../config.js';
import { realtime, type RealtimeEvent } from './realtime.js';

/**
 * PRD §37.3. The socket registry lives in one process, so a user connected to node
 * A never hears about an event raised on node B. With REDIS_URL set, every send is
 * also published; each node delivers what it receives to its own sockets and skips
 * the copy it published itself.
 *
 * Local delivery stays synchronous, so `send()` keeps answering "did this node have
 * a socket?" — the cross-node copy is best effort on top.
 */

interface Envelope {
  origin: string;
  userId: string;
  event: RealtimeEvent;
}

const CHANNEL = 'qisso:realtime';

let publisher: Redis | null = null;
let subscriber: Redis | null = null;
let ready = false;
const origin = randomUUID();

function isEnvelope(value: unknown): value is Envelope {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<Envelope>;
  return typeof candidate.origin === 'string' && typeof candidate.userId === 'string';
}

/** Returns true when the bus is connected and cross-node publishing is active. */
export function realtimeBusActive(): boolean {
  return ready;
}

export async function startRealtimeBus(): Promise<boolean> {
  if (!config.redis.url || ready) return ready;

  try {
    const { default: RedisClient } = await import('ioredis');
    // No key prefix here: channels are not keys, and the cache already namespaces its own.
    const options = { maxRetriesPerRequest: 1, connectTimeout: 3000 };
    publisher = new RedisClient(config.redis.url, options);
    subscriber = new RedisClient(config.redis.url, options);
    publisher.on('error', () => {});
    subscriber.on('error', () => {});

    await subscriber.subscribe(CHANNEL);
    subscriber.on('message', (_channel: string, raw: string) => {
      try {
        const envelope = JSON.parse(raw) as unknown;
        if (!isEnvelope(envelope)) return;
        // Our own publish comes back on the same connection; local sockets already
        // have it, so re-delivering would double every event on a single node.
        if (envelope.origin === origin) return;
        realtime.sendLocal(envelope.userId, envelope.event);
      } catch {
        // A malformed message from another version must not break this node.
      }
    });

    ready = true;
  } catch {
    ready = false;
  }

  return ready;
}

/** Fire-and-forget publish; a Redis blip costs the remote copy, not the request. */
export function publishRealtime(userId: string, event: RealtimeEvent): void {
  if (!ready || !publisher) return;
  const envelope: Envelope = { origin, userId, event };
  publisher.publish(CHANNEL, JSON.stringify(envelope)).catch(() => {});
}

export async function stopRealtimeBus(): Promise<void> {
  ready = false;
  await Promise.allSettled([
    subscriber?.quit().catch(() => subscriber?.disconnect()),
    publisher?.quit().catch(() => publisher?.disconnect()),
  ]);
  subscriber = null;
  publisher = null;
}

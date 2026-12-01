import { verify as verifySignature } from 'node:crypto';
import { config } from '../config.js';

/**
 * AdMob server-side verification (SSV) for rewarded ads.
 *
 * Google calls the configured SSV URL with the reward details and an ECDSA
 * signature over the raw query string. The signature covers everything before
 * `&signature=`, so the bytes must be checked exactly as they arrived — parsing
 * and re-serialising the query would change the order and break the proof.
 */

export interface SsvKey {
  keyId: number;
  pem: string;
}

interface KeyResponse {
  keys: Array<{ keyId: number; pem: string; base64?: string }>;
}

const DEFAULT_KEYS_URL = 'https://gstatic.com/admob/reward/verifier-keys.json';
const KEY_TTL_MS = 12 * 60 * 60 * 1000;

let cache: { keys: SsvKey[]; at: number } | null = null;
let override: SsvKey[] | null = null;

/** Tests sign their own callbacks; a production build may never swap the key set. */
export function setSsvKeysForTests(keys: SsvKey[] | null): void {
  if (config.isProduction) throw new Error('test key override is not allowed in production');
  override = keys;
  cache = null;
}

function keysUrl(): string {
  return config.ads.ssv.keysUrl ?? DEFAULT_KEYS_URL;
}

export async function loadSsvKeys(): Promise<SsvKey[]> {
  if (override) return override;
  if (cache && Date.now() - cache.at < KEY_TTL_MS) return cache.keys;

  const response = await fetch(keysUrl());
  if (!response.ok) throw new Error(`ssv keys: HTTP ${response.status}`);
  const body = (await response.json()) as KeyResponse;
  const keys = (body.keys ?? []).map((key) => ({ keyId: key.keyId, pem: key.pem }));
  if (keys.length === 0) throw new Error('ssv keys: empty key set');
  cache = { keys, at: Date.now() };
  return keys;
}

export interface SsvCallback {
  params: Record<string, string>;
  /** Everything the signature covers, byte for byte. */
  signed: string;
  signature: string;
}

export function parseSsvQuery(rawQuery: string): SsvCallback | null {
  const marker = rawQuery.indexOf('&signature=');
  if (marker < 0) return null;
  const params: Record<string, string> = {};
  for (const [key, value] of new URLSearchParams(rawQuery)) params[key] = value;
  // Read the signature off the raw text: URLSearchParams turns a bare `+` into a
  // space, and base64 signatures do contain `+`.
  const signature = decodeBase64Value(rawQuery.slice(marker + '&signature='.length));
  if (!signature) return null;
  params.signature = signature;
  return { params, signed: rawQuery.slice(0, marker), signature };
}

/** Percent-decode without the form-encoding rule that maps `+` to a space. */
function decodeBase64Value(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function verifySsvQuery(callback: SsvCallback, keys: SsvKey[]): boolean {
  const keyId = Number(callback.params.key_id);
  const key = keys.find((candidate) => candidate.keyId === keyId);
  if (!key) return false;
  try {
    return verifySignature(
      'sha256',
      Buffer.from(callback.signed, 'utf8'),
      { key: key.pem, dsaEncoding: 'der' },
      Buffer.from(callback.signature, 'base64url'),
    );
  } catch {
    return false;
  }
}

/** A callback older than this is a replay of an old screenshot, not a fresh ad. */
export function isFreshTimestamp(value: string | undefined, now = Date.now()): boolean {
  const stamp = Number(value);
  if (!Number.isFinite(stamp) || stamp <= 0) return false;
  return Math.abs(now - stamp) <= 60 * 60 * 1000;
}

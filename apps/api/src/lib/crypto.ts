import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';
import { config } from '../config.js';

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 64;

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const derived = scryptSync(password, salt, KEY_LEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('base64')}$${derived.toString('base64')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, saltB64, hashB64] = parts;
  const salt = Buffer.from(saltB64!, 'base64');
  const expected = Buffer.from(hashB64!, 'base64');
  const derived = scryptSync(password, salt, expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
  });
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

/** Derive a fixed 32-byte key from the configured secret. */
const dataKey = createHash('sha256').update(config.dataKey).digest();

/** Identity of a bank account, so a rail fund account is minted once and reused. */
export function bankAccountFingerprint(ifsc: string, accountNumber: string): string {
  return createHash('sha256').update(`${ifsc.trim().toUpperCase()}|${accountNumber.trim()}`).digest('hex');
}

export interface EncryptedValue {
  ciphertext: string;
  iv: string;
  authTag: string;
}

/** AES-256-GCM. Used for PAN and premium chapter text at rest. */
export function encrypt(plaintext: string): EncryptedValue {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', dataKey, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return {
    ciphertext: ciphertext.toString('base64'),
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
  };
}

export function decrypt(value: EncryptedValue): string {
  const decipher = createDecipheriv('aes-256-gcm', dataKey, Buffer.from(value.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(value.authTag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(value.ciphertext, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

/** Keyed hash so the same PAN always collides, without storing the PAN itself. */
export function hmacHex(value: string, secret = config.panPepper): string {
  return createHmac('sha256', secret).update(value).digest('hex');
}

export function hmacBase64(value: string, secret: string): string {
  return createHmac('sha256', secret).update(value).digest('base64');
}

export function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

interface TokenPayload {
  sub: string;
  role: string;
  /** Session generation; a mismatch with the user row revokes the token. */
  sv?: number;
  /** Narrow tokens (a WebSocket ticket) carry a scope the normal JWT does not. */
  scope?: string;
  /** Session row this token belongs to, so signing out kills it at once. */
  sid?: string;
  iat: number;
  exp: number;
}

const b64url = (input: Buffer | string) =>
  Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const fromB64url = (input: string) =>
  Buffer.from(input.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');

export function signToken(
  userId: string,
  role: string,
  sessionVersion = 0,
  ttlSeconds = config.jwtTtlSeconds,
  scope?: string,
  sessionId?: string,
): string {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = b64url(
    JSON.stringify({
      sub: userId,
      role,
      sv: sessionVersion,
      iat: now,
      exp: now + ttlSeconds,
      ...(scope ? { scope } : {}),
      ...(sessionId ? { sid: sessionId } : {}),
    }),
  );
  const signature = b64url(hmacBase64(`${header}.${payload}`, config.jwtSecret));
  return `${header}.${payload}.${signature}`;
}

export function verifyToken(token: string): TokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts as [string, string, string];
  const expected = b64url(hmacBase64(`${header}.${payload}`, config.jwtSecret));
  if (!safeEqual(signature, expected)) return null;
  try {
    const parsed = JSON.parse(fromB64url(payload)) as TokenPayload;
    if (typeof parsed.sub !== 'string') return null;
    if (typeof parsed.exp !== 'number' || parsed.exp * 1000 <= Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function randomId(bytes = 8): string {
  return randomBytes(bytes).toString('hex');
}

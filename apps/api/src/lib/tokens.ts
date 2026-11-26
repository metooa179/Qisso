import { createHash, randomInt } from 'node:crypto';
import { randomId } from './crypto.js';

/** Mail and OTP rows only ever store the hash, so a leaked table cannot be replayed. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function opaqueToken(): string {
  return randomId(32);
}

export function numericCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

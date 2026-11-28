import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP_SECONDS = 30;
const DIGITS = 6;

export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(input: string): Buffer {
  const clean = input.toUpperCase().replace(/=+$/, '').replace(/\s/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of clean) {
    const index = ALPHABET.indexOf(char);
    if (index === -1) throw new Error('Invalid base32 character');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** A fresh 160-bit secret, the length RFC 4226 recommends for HMAC-SHA1. */
export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

function hotp(secret: Buffer, counter: number): string {
  const buffer = Buffer.alloc(8);
  buffer.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  buffer.writeUInt32BE(counter % 2 ** 32, 4);
  const digest = createHmac('sha1', secret).update(buffer).digest();
  const offset = digest.readUInt8(digest.length - 1) & 0x0f;
  const binary =
    ((digest.readUInt8(offset) & 0x7f) << 24) |
    (digest.readUInt8(offset + 1) << 16) |
    (digest.readUInt8(offset + 2) << 8) |
    digest.readUInt8(offset + 3);
  return String(binary % 10 ** DIGITS).padStart(DIGITS, '0');
}

export function totpCode(secret: string, at = Date.now()): string {
  return hotp(base32Decode(secret), Math.floor(at / 1000 / STEP_SECONDS));
}

/**
 * The step a submitted code belongs to, or null when it matches neither the
 * current step nor one either side. Callers burn the returned step so the same
 * six digits cannot be used twice (see `totpLastStep` on the user).
 */
export function totpMatchedStep(secret: string, code: string, at = Date.now()): number | null {
  const trimmed = code.trim();
  if (!/^[0-9]{6}$/.test(trimmed)) return null;
  const key = base32Decode(secret);
  const step = Math.floor(at / 1000 / STEP_SECONDS);
  const expected = Buffer.from(trimmed);
  for (let drift = -1; drift <= 1; drift += 1) {
    const candidate = Buffer.from(hotp(key, step + drift));
    if (candidate.length === expected.length && timingSafeEqual(candidate, expected)) {
      return step + drift;
    }
  }
  return null;
}

/**
 * Accepts the current step plus one either side, which covers clock drift and the
 * ten seconds a user spends copying the code out of their authenticator.
 */
export function verifyTotp(secret: string, code: string, at = Date.now()): boolean {
  return totpMatchedStep(secret, code, at) !== null;
}

/** The otpauth:// URI an authenticator app scans. */
export function otpauthUrl(secret: string, account: string, issuer = 'Qisso'): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: 'SHA1',
    digits: String(DIGITS),
    period: String(STEP_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

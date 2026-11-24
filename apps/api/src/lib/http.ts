import type { z } from 'zod';
import { AppError, badRequest } from './errors.js';

/** Validate untrusted input and turn zod issues into a single 400. */
export function parse<T extends z.ZodTypeAny>(schema: T, value: unknown): z.infer<T> {
  const result = schema.safeParse(value);
  if (!result.success) {
    const first = result.error.issues[0];
    const path = first?.path.join('.');
    throw badRequest(
      'validation_failed',
      path ? `${path}: ${first?.message}` : (first?.message ?? 'Invalid request'),
    );
  }
  return result.data;
}

export function assert(condition: unknown, error: AppError): asserts condition {
  if (!condition) throw error;
}

/** Encode an opaque offset cursor so clients never build one by hand. */
export function encodeCursor(offset: number): string {
  return Buffer.from(String(offset)).toString('base64url');
}

export function decodeCursor(cursor: string | undefined): number {
  if (!cursor) return 0;
  const raw = Buffer.from(cursor, 'base64url').toString('utf8');
  const offset = Number.parseInt(raw, 10);
  if (!Number.isInteger(offset) || offset < 0) throw badRequest('invalid_cursor', 'Invalid cursor');
  return offset;
}

export function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

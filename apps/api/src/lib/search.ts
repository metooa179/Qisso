import { config } from '../config.js';

/**
 * SQLite matches `contains` case-insensitively, Postgres does not. Asking Prisma
 * for `mode: 'insensitive'` only works on Postgres, so the flag travels with the
 * filter and is dropped on SQLite instead of breaking the query.
 */
export function contains(value: string): { contains: string; mode?: 'insensitive' } {
  return config.isPostgres ? { contains: value, mode: 'insensitive' } : { contains: value };
}

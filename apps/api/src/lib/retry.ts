/**
 * SQLite (and a loaded Postgres) can fail a write with a lock/timeout error that
 * succeeds a moment later. Retrying those keeps a double click from turning into
 * a 500 while still letting a real failure through.
 */
const TRANSIENT_CODES = new Set(['P1008', 'P1017', 'P2024', 'P2028', 'P2034']);

export function isTransientDbError(error: unknown): boolean {
  const code = (error as { code?: string; meta?: { code?: string } } | null)?.code
    ?? (error as { meta?: { code?: string } } | null)?.meta?.code;
  if (code && TRANSIENT_CODES.has(code)) return true;
  const message = error instanceof Error ? error.message : '';
  return /database is locked|SQLITE_BUSY|timed out/i.test(message);
}

export async function withDbRetry<T>(
  run: () => Promise<T>,
  attempts = 3,
  delayMs = 40,
): Promise<T> {
  let last: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      last = error;
      if (!isTransientDbError(error) || attempt === attempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, delayMs * attempt));
    }
  }
  throw last;
}

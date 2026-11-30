import { READER_POLICY, type ChapterContent } from '@qisso/shared';

/**
 * Offline shelf. The reader writes every chapter it may keep into localStorage
 * and falls back to that copy when the network is gone, so a commute through a
 * tunnel does not end the story. What may be kept is the platform's call: the
 * server marks each chapter with `offlineAllowed`.
 */
const PREFIX = 'qisso.offline.chapter';
const INDEX_KEY = 'qisso.offline.index';
const MAX_CHAPTERS = READER_POLICY.offline.maxChapters;
const MAX_AGE_MS = READER_POLICY.offline.maxAgeDays * 24 * 60 * 60 * 1000;

interface CachedChapter {
  storyId: string;
  index: number;
  savedAt: number;
  content: ChapterContent;
}

function key(storyId: string, index: number): string {
  return `${PREFIX}.${storyId}.${index}`;
}

function readIndex(): string[] {
  try {
    const raw = localStorage.getItem(INDEX_KEY);
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

function writeIndex(keys: string[]): void {
  try {
    localStorage.setItem(INDEX_KEY, JSON.stringify(keys));
  } catch {
    /* a full quota only costs the oldest cached chapter */
  }
}

function expired(entry: CachedChapter): boolean {
  return Date.now() - entry.savedAt > MAX_AGE_MS;
}

/** Keeps a chapter for offline reading, when the server allowed it. */
export function cacheChapter(storyId: string, index: number, content: ChapterContent): void {
  if (!content.offlineAllowed || content.locked) return;

  const entry: CachedChapter = { storyId, index, savedAt: Date.now(), content };
  const cacheKey = key(storyId, index);
  try {
    localStorage.setItem(cacheKey, JSON.stringify(entry));
  } catch {
    // Quota is full: drop the oldest entry and retry once.
    const keys = readIndex();
    const oldest = keys[0];
    if (oldest) {
      localStorage.removeItem(oldest);
      try {
        localStorage.setItem(cacheKey, JSON.stringify(entry));
      } catch {
        return;
      }
    }
  }

  const keys = readIndex().filter((existing) => existing !== cacheKey);
  keys.push(cacheKey);
  while (keys.length > MAX_CHAPTERS) {
    const evicted = keys.shift();
    if (evicted) localStorage.removeItem(evicted);
  }
  writeIndex(keys);
}

export function cachedChapter(storyId: string, index: number): CachedChapter | null {
  try {
    const raw = localStorage.getItem(key(storyId, index));
    if (!raw) return null;
    const entry = JSON.parse(raw) as CachedChapter;
    if (expired(entry)) {
      localStorage.removeItem(key(storyId, index));
      return null;
    }
    return entry;
  } catch {
    return null;
  }
}

/** Everything kept on this device, newest first — the offline shelf screen. */
export function offlineShelf(): CachedChapter[] {
  const rows: CachedChapter[] = [];
  for (const cacheKey of readIndex()) {
    try {
      const raw = localStorage.getItem(cacheKey);
      if (!raw) continue;
      const entry = JSON.parse(raw) as CachedChapter;
      if (expired(entry)) {
        localStorage.removeItem(cacheKey);
        continue;
      }
      rows.push(entry);
    } catch {
      /* a corrupt entry is not worth keeping */
    }
  }
  writeIndex(
    rows.map((entry) => key(entry.storyId, entry.index)),
  );
  return rows.sort((a, b) => b.savedAt - a.savedAt);
}

export function clearOffline(): void {
  for (const cacheKey of readIndex()) localStorage.removeItem(cacheKey);
  writeIndex([]);
}

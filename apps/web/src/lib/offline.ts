import type { ChapterContent } from '@qisso/shared';

/**
 * Offline shelf. The reader writes every chapter it opens into localStorage and
 * falls back to that copy when the network is gone, so a commute through a
 * tunnel does not end the story.
 */
const PREFIX = 'qisso.offline.chapter';
const INDEX_KEY = 'qisso.offline.index';
const MAX_CHAPTERS = 30;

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

export function cacheChapter(storyId: string, index: number, content: ChapterContent): void {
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
    return JSON.parse(raw) as CachedChapter;
  } catch {
    return null;
  }
}

export function clearOffline(): void {
  for (const cacheKey of readIndex()) localStorage.removeItem(cacheKey);
  writeIndex([]);
}

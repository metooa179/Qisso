import AsyncStorage from '@react-native-async-storage/async-storage';
import { READER_POLICY, type ChapterContent } from '@qisso/shared';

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

function fresh(entry: CachedChapter): boolean {
  return Date.now() - entry.savedAt <= MAX_AGE_MS;
}

/** The mobile shelf: last-read chapters survive a tunnel or a flight. */
export async function cacheChapter(
  storyId: string,
  index: number,
  content: ChapterContent,
): Promise<void> {
  // A locked or paywalled chapter is never kept on the device.
  if (!content.offlineAllowed || content.locked) return;

  const cacheKey = key(storyId, index);
  const entry: CachedChapter = { storyId, index, savedAt: Date.now(), content };
  try {
    await AsyncStorage.setItem(cacheKey, JSON.stringify(entry));
  } catch {
    return;
  }

  const rawIndex = await AsyncStorage.getItem(INDEX_KEY);
  const keys: string[] = rawIndex ? (JSON.parse(rawIndex) as string[]) : [];
  const next = keys.filter((existing) => existing !== cacheKey);
  next.push(cacheKey);
  while (next.length > MAX_CHAPTERS) {
    const evicted = next.shift();
    if (evicted) await AsyncStorage.removeItem(evicted);
  }
  await AsyncStorage.setItem(INDEX_KEY, JSON.stringify(next));
}

export async function cachedChapter(
  storyId: string,
  index: number,
): Promise<ChapterContent | null> {
  try {
    const raw = await AsyncStorage.getItem(key(storyId, index));
    if (!raw) return null;
    const entry = JSON.parse(raw) as CachedChapter;
    if (!fresh(entry)) {
      await AsyncStorage.removeItem(key(storyId, index));
      return null;
    }
    return entry.content;
  } catch {
    return null;
  }
}

/** Everything kept on this phone, newest first — the offline shelf screen. */
export async function offlineShelf(): Promise<CachedChapter[]> {
  const rawIndex = await AsyncStorage.getItem(INDEX_KEY);
  const keys: string[] = rawIndex ? (JSON.parse(rawIndex) as string[]) : [];
  const rows: CachedChapter[] = [];

  for (const cacheKey of keys) {
    try {
      const raw = await AsyncStorage.getItem(cacheKey);
      if (!raw) continue;
      const entry = JSON.parse(raw) as CachedChapter;
      if (!fresh(entry)) {
        await AsyncStorage.removeItem(cacheKey);
        continue;
      }
      rows.push(entry);
    } catch {
      /* a corrupt entry is not worth keeping */
    }
  }

  await AsyncStorage.setItem(
    INDEX_KEY,
    JSON.stringify(rows.map((entry) => key(entry.storyId, entry.index))),
  );
  return rows.sort((a, b) => b.savedAt - a.savedAt);
}

export async function clearOffline(): Promise<void> {
  const rawIndex = await AsyncStorage.getItem(INDEX_KEY);
  const keys: string[] = rawIndex ? (JSON.parse(rawIndex) as string[]) : [];
  for (const cacheKey of keys) await AsyncStorage.removeItem(cacheKey);
  await AsyncStorage.setItem(INDEX_KEY, JSON.stringify([]));
}

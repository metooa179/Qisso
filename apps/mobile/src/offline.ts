import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ChapterContent } from '@qisso/shared';

const PREFIX = 'qisso.offline.chapter';
const INDEX_KEY = 'qisso.offline.index';
const MAX_CHAPTERS = 20;

function key(storyId: string, index: number): string {
  return `${PREFIX}.${storyId}.${index}`;
}

/** The mobile shelf: last-read chapters survive a tunnel or a flight. */
export async function cacheChapter(
  storyId: string,
  index: number,
  content: ChapterContent,
): Promise<void> {
  const cacheKey = key(storyId, index);
  try {
    await AsyncStorage.setItem(cacheKey, JSON.stringify({ storyId, index, content }));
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
    return (JSON.parse(raw) as { content: ChapterContent }).content;
  } catch {
    return null;
  }
}

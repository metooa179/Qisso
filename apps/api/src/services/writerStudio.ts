import {
  RICH_LIMITS,
  emptyBlock,
  docCharCount,
  docToText,
  docWordCount,
  normalizeDoc,
  textToDoc,
  type ChapterDraft,
  type ChapterWriterStatus,
  type RichDoc,
  type WriterChapter,
} from '@qisso/shared';
import type { Chapter, Prisma } from '@prisma/client';
import { decrypt, encrypt, type EncryptedValue } from '../lib/crypto.js';
import { prisma } from '../lib/db.js';
import { isFreeTierChapter } from './chapterAccess.js';

/** The stored document, or the plain text of a chapter written before §13.1. */
export function readDoc(chapter: Pick<Chapter, 'doc' | 'body'>): RichDoc {
  if (!chapter.doc) return textToDoc(chapter.body ?? '');
  try {
    const parsed = JSON.parse(chapter.doc) as RichDoc;
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : textToDoc(chapter.body ?? '');
  } catch {
    return textToDoc(chapter.body ?? '');
  }
}

/**
 * One document in, every stored form out: the JSON the editor reopens, the plain
 * text the reader and search use, and the counters both screens show.
 */
export function docFields(doc: RichDoc) {
  const normalized = normalizeDoc(doc);
  const body = docToText(normalized);
  return {
    doc: JSON.stringify(normalized),
    body,
    wordCount: docWordCount(normalized),
    charCount: docCharCount(normalized),
  };
}

/**
 * Everything the chapter editor writes. A premium chapter keeps its document only
 * in the encrypted column, so paying readers' text never sits in the clear.
 */
export function storeChapterContent(input: { doc?: RichDoc; body?: string; isPremium: boolean }) {
  const doc = normalizeDoc(input.doc ?? textToDoc(input.body ?? ''));
  const plain = docToText(doc);
  const json = JSON.stringify(doc);
  return {
    doc,
    plain,
    wordCount: docWordCount(doc),
    charCount: plain.length,
    /** Columns that hold the text; premium keeps both empty. */
    columns: input.isPremium
      ? { body: null, doc: null }
      : { body: plain, doc: json },
    premiumPayload: input.isPremium ? encrypt(json) : null,
  };
}

/**
 * What is actually stored, decrypted for the owner or a reader who has unlocked it.
 * Premium chapters written before the rich editor hold plain text, not JSON.
 */
export function storedContent(
  chapter: Pick<Chapter, 'body' | 'doc' | 'isPremium'>,
  premium: EncryptedValue | null,
): { doc: RichDoc; body: string } {
  if (!chapter.isPremium) return { doc: readDoc(chapter), body: chapter.body ?? '' };
  if (!premium) return { doc: [emptyBlock()], body: '' };
  const plain = decrypt(premium);
  try {
    const parsed = JSON.parse(plain) as RichDoc;
    if (Array.isArray(parsed) && parsed.length > 0) return { doc: parsed, body: docToText(parsed) };
  } catch {
    // Older premium chapters encrypted the text itself.
  }
  return { doc: textToDoc(plain), body: plain };
}

export function writerChapterRow(chapter: Chapter): WriterChapter {
  return {
    id: chapter.id,
    index: chapter.index,
    title: chapter.title,
    description: chapter.description,
    status: chapter.status as ChapterWriterStatus,
    isPremium: chapter.isPremium,
    coinPrice: chapter.coinPrice,
    wordCount: chapter.wordCount,
    charCount: chapter.charCount,
    adEligible: chapter.adEligible,
    publishedAt: chapter.publishedAt?.toISOString() ?? null,
    publishAt: chapter.publishAt?.toISOString() ?? null,
    updatedAt: chapter.updatedAt.toISOString(),
  };
}

export function chapterDraftView(
  chapter: Chapter,
  story: { id: string; slug: string; title: string },
): ChapterDraft {
  const doc = readDoc(chapter);
  return {
    id: chapter.id,
    storyId: story.id,
    storySlug: story.slug,
    storyTitle: story.title,
    index: chapter.index,
    title: chapter.title,
    description: chapter.description,
    doc,
    wordCount: chapter.wordCount || docWordCount(doc),
    charCount: chapter.charCount || docCharCount(doc),
    coinPrice: chapter.coinPrice,
    status: chapter.status as ChapterWriterStatus,
    publishAt: chapter.publishAt?.toISOString() ?? null,
    publishedAt: chapter.publishedAt?.toISOString() ?? null,
    isFreeTier: isFreeTierChapter(chapter.index),
    updatedAt: chapter.updatedAt.toISOString(),
  };
}

/** Draft history is a safety net, not a backup service: keep the newest few. */
async function pruneVersions(tx: Prisma.TransactionClient, chapterId: string): Promise<void> {
  const keep = await tx.chapterVersion.findMany({
    where: { chapterId },
    orderBy: { createdAt: 'desc' },
    skip: RICH_LIMITS.versions,
    select: { id: true },
  });
  if (keep.length === 0) return;
  await tx.chapterVersion.deleteMany({ where: { id: { in: keep.map((row) => row.id) } } });
}

/**
 * Snapshots what is stored *now*. Autosave calls this before it overwrites, so the
 * writer can step back to the text as it was a few minutes ago.
 */
export async function snapshotChapter(
  tx: Prisma.TransactionClient,
  chapter: Chapter,
  label: string | null = null,
): Promise<void> {
  const doc = readDoc(chapter);
  const body = docToText(doc);
  // An empty chapter has nothing worth restoring.
  if (!body.trim()) return;
  await tx.chapterVersion.create({
    data: {
      chapterId: chapter.id,
      label,
      title: chapter.title,
      description: chapter.description,
      doc: JSON.stringify(doc),
      wordCount: chapter.wordCount,
    },
  });
  await pruneVersions(tx, chapter.id);
}

/** Autosave fires every few seconds; only the meaningful pauses become snapshots. */
export const VERSION_SNAPSHOT_GAP_MS = 5 * 60 * 1000;

export async function shouldSnapshot(chapterId: string, now = new Date()): Promise<boolean> {
  const last = await prisma.chapterVersion.findFirst({
    where: { chapterId },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
  return !last || now.getTime() - last.createdAt.getTime() > VERSION_SNAPSHOT_GAP_MS;
}

/**
 * Rewrites 1..n for a story's chapters. The unique `(storyId, index)` index means a
 * swap cannot happen in place, so the rows are parked in a negative range first.
 */
export async function reindexChapters(
  tx: Prisma.TransactionClient,
  storyId: string,
): Promise<Chapter[]> {
  const rows = await tx.chapter.findMany({ where: { storyId }, orderBy: { index: 'asc' } });
  for (const [position, row] of rows.entries()) {
    await tx.chapter.update({ where: { id: row.id }, data: { index: -(position + 1) } });
  }
  for (const [position, row] of rows.entries()) {
    await tx.chapter.update({ where: { id: row.id }, data: { index: position + 1 } });
  }
  return tx.chapter.findMany({ where: { storyId }, orderBy: { index: 'asc' } });
}

/** The whole chapter list in writer order, for the studio's chapter panel. */
export async function chapterList(storyId: string): Promise<WriterChapter[]> {
  const rows = await prisma.chapter.findMany({ where: { storyId }, orderBy: { index: 'asc' } });
  return rows.map(writerChapterRow);
}

/** True when a chapter's time has come but the sweeper has not run yet. */
export function scheduleDue(chapter: Pick<Chapter, 'status' | 'publishAt'>, now = new Date()): boolean {
  return chapter.status === 'SCHEDULED' && Boolean(chapter.publishAt && chapter.publishAt <= now);
}

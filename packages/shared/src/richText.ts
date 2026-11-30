/**
 * The writer's chapter document (PRD §13.1). A chapter is a list of blocks, and a
 * block is a list of runs: text plus the marks that cover it. Storing structure
 * instead of HTML means the reader renders it as text, never as markup, so a
 * pasted `<script>` cannot reach another reader's page.
 */
export const RICH_MARKS = ['bold', 'italic', 'underline'] as const;
export type RichMark = (typeof RICH_MARKS)[number];

export const RICH_BLOCK_TYPES = ['paragraph', 'heading', 'subheading', 'quote'] as const;
export type RichBlockType = (typeof RICH_BLOCK_TYPES)[number];

export const RICH_ALIGNS = ['left', 'center', 'right', 'justify'] as const;
export type RichBlockAlign = (typeof RICH_ALIGNS)[number];

export const RICH_LIMITS = {
  blocks: 500,
  runText: 5000,
  totalChars: 200_000,
  imageUrl: 500,
  imageAlt: 160,
  /** Draft snapshots kept per chapter; the oldest fall off the end. */
  versions: 20,
} as const;

export interface RichRun {
  text: string;
  marks: RichMark[];
}

export interface RichImage {
  url: string;
  alt: string;
}

export interface RichBlock {
  type: RichBlockType;
  align: RichBlockAlign;
  runs: RichRun[];
  /** A block is either text or one image; an image block carries no runs. */
  image?: RichImage;
}

export type RichDoc = RichBlock[];

export function emptyBlock(type: RichBlockType = 'paragraph'): RichBlock {
  return { type, align: 'left', runs: [{ text: '', marks: [] }] };
}

const marksKey = (marks: RichMark[]) => [...marks].sort().join('+');

function uniqueMarks(marks: RichMark[]): RichMark[] {
  return RICH_MARKS.filter((mark) => marks.includes(mark));
}

/** Splits runs at every boundary a mark needs, so a range can be toggled cleanly. */
export function splitRuns(runs: RichRun[], at: number): RichRun[] {
  const out: RichRun[] = [];
  let cursor = 0;
  for (const run of runs) {
    const end = cursor + run.text.length;
    if (at > cursor && at < end) {
      const cut = at - cursor;
      out.push({ text: run.text.slice(0, cut), marks: [...run.marks] });
      out.push({ text: run.text.slice(cut), marks: [...run.marks] });
    } else {
      out.push({ text: run.text, marks: [...run.marks] });
    }
    cursor = end;
  }
  return out;
}

/** Adds or removes one mark across `[start, end)`; returns fresh runs. */
export function toggleMark(
  runs: RichRun[],
  start: number,
  end: number,
  mark: RichMark,
): RichRun[] {
  const from = Math.min(start, end);
  const to = Math.max(start, end);
  if (from === to) return runs.map((run) => ({ text: run.text, marks: [...run.marks] }));

  // Split at both edges so the range is covered by whole runs.
  const pieces = splitRuns(splitRuns(runs, from), to);

  // A range that is already fully marked loses the mark; anything else gains it.
  let allMarked = true;
  let cursor = 0;
  for (const run of pieces) {
    const runEnd = cursor + run.text.length;
    if (runEnd > from && cursor < to && !run.marks.includes(mark)) allMarked = false;
    cursor = runEnd;
  }

  const next: RichRun[] = [];
  cursor = 0;
  for (const run of pieces) {
    const runEnd = cursor + run.text.length;
    const inside = runEnd > from && cursor < to;
    next.push({
      text: run.text,
      marks: inside
        ? allMarked
          ? run.marks.filter((item) => item !== mark)
          : uniqueMarks([...run.marks, mark])
        : [...run.marks],
    });
    cursor = runEnd;
  }
  return mergeRuns(next);
}

/** Adjacent runs with the same marks are one run; empty runs disappear. */
export function mergeRuns(runs: RichRun[]): RichRun[] {
  const out: RichRun[] = [];
  for (const run of runs) {
    if (!run.text) continue;
    const last = out[out.length - 1];
    if (last && marksKey(last.marks) === marksKey(run.marks)) {
      last.text += run.text;
    } else {
      out.push({ text: run.text, marks: uniqueMarks(run.marks) });
    }
  }
  return out;
}

export function runsText(runs: RichRun[]): string {
  return runs.map((run) => run.text).join('');
}

/** Plain text is what the reader, search, word count and premium encryption use. */
export function docToText(doc: RichDoc): string {
  return doc
    .map((block) => (block.image ? block.image.alt : runsText(block.runs)).trimEnd())
    .join('\n\n')
    .trim();
}

export function docCharCount(doc: RichDoc): number {
  return docToText(doc).length;
}

/** Words are whitespace-separated runs of letters, which fits Devanagari too. */
export function docWordCount(doc: RichDoc): number {
  const text = docToText(doc);
  if (!text.trim()) return 0;
  return text.split(/\s+/).filter(Boolean).length;
}

export function textToDoc(text: string): RichDoc {
  const paragraphs = text.replace(/\r\n/g, '\n').split(/\n{2,}/);
  const doc = paragraphs
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => ({
      type: 'paragraph' as const,
      align: 'left' as const,
      runs: [{ text: paragraph, marks: [] }],
    }));
  return doc.length > 0 ? doc : [emptyBlock()];
}

/**
 * Everything a save has to guarantee: no empty blocks, no empty runs, marks in a
 * fixed order, and a document that still has at least one block to type into.
 */
/**
 * PRD §43 XSS. A chapter image is rendered as `<img src>` in every client, so the
 * URL has to be a web address or our own media path. `javascript:` is inert in an
 * `src`, but a `data:` or `blob:` URL smuggles bytes past the upload pipeline and
 * an unknown scheme is not worth guessing about.
 */
export function isSafeImageUrl(url: string): boolean {
  const trimmed = url.trim();
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function normalizeDoc(doc: RichDoc): RichDoc {
  const blocks: RichDoc = [];
  for (const block of doc.slice(0, RICH_LIMITS.blocks)) {
    if (block.image) {
      const url = block.image.url.trim().slice(0, RICH_LIMITS.imageUrl);
      if (!url || !isSafeImageUrl(url)) continue;
      blocks.push({
        type: block.type,
        align: block.align,
        runs: [],
        image: { url, alt: block.image.alt.trim().slice(0, RICH_LIMITS.imageAlt) },
      });
      continue;
    }
    const runs = mergeRuns(
      block.runs
        .map((run) => ({ text: run.text.slice(0, RICH_LIMITS.runText), marks: run.marks }))
        .filter((run) => run.text.length > 0),
    );
    if (runs.length === 0) continue;
    blocks.push({ type: block.type, align: block.align, runs });
  }
  return blocks.length > 0 ? blocks : [emptyBlock()];
}

/** Total visible characters, used by the editor's counter and the API's cap. */
export function docIsWithinLimits(doc: RichDoc): boolean {
  return docCharCount(doc) <= RICH_LIMITS.totalChars && doc.length <= RICH_LIMITS.blocks;
}

/** A reader's copy of a chapter: the doc when the writer used one, else the text. */
export function chapterDoc(doc: RichDoc | null, body: string | null): RichDoc {
  if (doc && doc.length > 0) return doc;
  return textToDoc(body ?? '');
}

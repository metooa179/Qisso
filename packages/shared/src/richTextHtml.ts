import {
  RICH_ALIGNS,
  RICH_MARKS,
  emptyBlock,
  normalizeDoc,
  type RichBlock,
  type RichBlockAlign,
  type RichBlockType,
  type RichDoc,
  type RichMark,
  type RichRun,
} from './richText.js';

/**
 * The editor speaks HTML, the database speaks blocks. These two functions are the
 * only place the two meet, so a pasted fragment is turned back into runs and can
 * never carry markup into another reader's page.
 *
 * The DOM is described structurally rather than through `lib.dom`, so the shared
 * package keeps compiling for the API and the tests without a browser.
 */
export interface HtmlNode {
  nodeType: number;
  textContent?: string | null;
  childNodes: ArrayLike<HtmlNode>;
  tagName?: string;
  style?: { textAlign?: string } | null;
  getAttribute?(name: string): string | null;
  querySelector?(selector: string): HtmlNode | null;
}

export interface HtmlRoot {
  childNodes: ArrayLike<HtmlNode>;
}
const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char);
}

function runToHtml(run: RichRun): string {
  let html = escapeHtml(run.text).replace(/\n/g, '<br>');
  // Nesting order is fixed so the same marks always produce the same string.
  for (const mark of RICH_MARKS) {
    if (!run.marks.includes(mark)) continue;
    if (mark === 'bold') html = `<strong>${html}</strong>`;
    if (mark === 'italic') html = `<em>${html}</em>`;
    if (mark === 'underline') html = `<u>${html}</u>`;
  }
  return html;
}

const BLOCK_TAGS: Record<RichBlockType, string> = {
  paragraph: 'p',
  heading: 'h2',
  subheading: 'h3',
  quote: 'blockquote',
};

export function docToHtml(doc: RichDoc): string {
  return doc
    .map((block) => {
      const style = block.align === 'left' ? '' : ` style="text-align:${block.align}"`;
      if (block.image) {
        const url = escapeHtml(block.image.url);
        const alt = escapeHtml(block.image.alt);
        return `<figure${style}><img src="${url}" alt="${alt}"><figcaption>${alt}</figcaption></figure>`;
      }
      const tag = BLOCK_TAGS[block.type];
      const inner = block.runs.map(runToHtml).join('') || '<br>';
      return `<${tag}${style}>${inner}</${tag}>`;
    })
    .join('');
}

const SKIPPED_TAGS = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'LINK', 'META']);

function alignOf(node: HtmlNode): RichBlockAlign {
  const raw = node.style?.textAlign ?? node.getAttribute?.('align') ?? '';
  const value = raw.toLowerCase();
  return (RICH_ALIGNS as readonly string[]).includes(value) ? (value as RichBlockAlign) : 'left';
}

function blockTypeOf(tag: string): RichBlockType | null {
  if (tag === 'H1' || tag === 'H2') return 'heading';
  if (tag === 'H3' || tag === 'H4' || tag === 'H5' || tag === 'H6') return 'subheading';
  if (tag === 'BLOCKQUOTE') return 'quote';
  if (tag === 'P' || tag === 'DIV' || tag === 'LI' || tag === 'PRE') return 'paragraph';
  return null;
}

function inlineMarks(node: HtmlNode, inherited: RichMark[]): RichMark[] {
  const tag = node.tagName ?? '';
  const marks = [...inherited];
  if (tag === 'B' || tag === 'STRONG') marks.push('bold');
  if (tag === 'I' || tag === 'EM') marks.push('italic');
  if (tag === 'U') marks.push('underline');
  return RICH_MARKS.filter((mark) => marks.includes(mark));
}

/** Flattens one block's inline content into runs, carrying marks down the tree. */
function collectRuns(node: HtmlNode, marks: RichMark[], out: RichRun[]): void {
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === 3) {
      const text = child.textContent ?? '';
      if (text) out.push({ text, marks: [...marks] });
      continue;
    }
    if (child.nodeType !== 1) continue;
    const tag = child.tagName ?? '';
    if (SKIPPED_TAGS.has(tag)) continue;
    if (tag === 'BR') {
      out.push({ text: '\n', marks: [...marks] });
      continue;
    }
    collectRuns(child, inlineMarks(child, marks), out);
  }
}

function imageBlock(node: HtmlNode, align: RichBlockAlign): RichBlock | null {
  const img = node.tagName === 'IMG' ? node : node.querySelector?.('img');
  const url = img?.getAttribute?.('src')?.trim();
  if (!url) return null;
  const alt = (img?.getAttribute?.('alt') ?? '').trim();
  return { type: 'paragraph', align, runs: [], image: { url, alt } };
}

/**
 * Reads the editable element back into blocks. Anything the editor does not model
 * (spans, tables, scripts) is reduced to its text, which keeps the document valid.
 */
export function htmlToDoc(root: HtmlRoot): RichDoc {
  const blocks: RichDoc = [];

  const push = (node: HtmlNode) => {
    if (node.nodeType === 3) {
      const text = node.textContent ?? '';
      if (!text.trim()) return;
      blocks.push({ type: 'paragraph', align: 'left', runs: [{ text, marks: [] }] });
      return;
    }
    if (node.nodeType !== 1) return;
    const tag = node.tagName ?? '';
    if (SKIPPED_TAGS.has(tag)) return;

    const type = blockTypeOf(tag);
    if (type) {
      const runs: RichRun[] = [];
      collectRuns(node, [], runs);
      blocks.push({ type, align: alignOf(node), runs });
      return;
    }
    if (tag === 'FIGURE' || tag === 'IMG') {
      const image = imageBlock(node, alignOf(node));
      if (image) blocks.push(image);
      return;
    }
    // Unknown wrappers are transparent: their children become blocks in order.
    for (const child of Array.from(node.childNodes)) push(child);
  };

  for (const child of Array.from(root.childNodes)) push(child);
  return normalizeDoc(blocks.length > 0 ? blocks : [emptyBlock()]);
}

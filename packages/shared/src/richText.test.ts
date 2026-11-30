import { describe, expect, it } from 'vitest';
import {
  docCharCount,
  docToText,
  docWordCount,
  emptyBlock,
  mergeRuns,
  normalizeDoc,
  runsText,
  textToDoc,
  toggleMark,
  type RichDoc,
} from './richText.js';

const paragraph = (text: string, marks: ('bold' | 'italic' | 'underline')[] = []) => ({
  type: 'paragraph' as const,
  align: 'left' as const,
  runs: [{ text, marks }],
});

describe('rich chapter document', () => {
  it('turns plain text into paragraphs and back', () => {
    const doc = textToDoc('पहला अनुच्छेद\n\nदूसरा अनुच्छेद');
    expect(doc).toHaveLength(2);
    expect(docToText(doc)).toBe('पहला अनुच्छेद\n\nदूसरा अनुच्छेद');
  });

  it('keeps one empty paragraph so the writer always has a place to type', () => {
    expect(textToDoc('   ')).toEqual([emptyBlock()]);
    expect(normalizeDoc([])).toEqual([emptyBlock()]);
  });

  it('counts words and characters the way the editor shows them', () => {
    const doc: RichDoc = [paragraph('राम और श्याम'), paragraph('चले गए')];
    expect(docWordCount(doc)).toBe(5);
    expect(docCharCount(doc)).toBe('राम और श्याम\n\nचले गए'.length);
  });

  it('adds a mark to a range and splits the runs around it', () => {
    const runs = [{ text: 'abcdef', marks: [] as const }].map((run) => ({
      text: run.text,
      marks: [...run.marks],
    }));
    const marked = toggleMark(runs, 1, 4, 'bold');
    expect(marked.map((run) => [run.text, run.marks])).toEqual([
      ['a', []],
      ['bcd', ['bold']],
      ['ef', []],
    ]);
    expect(runsText(marked)).toBe('abcdef');
  });

  it('removes a mark when the whole range already has it', () => {
    const runs = toggleMark([{ text: 'abcdef', marks: [] }], 1, 4, 'bold');
    const cleared = toggleMark(runs, 1, 4, 'bold');
    expect(cleared).toEqual([{ text: 'abcdef', marks: [] }]);
  });

  it('stacks marks instead of replacing them', () => {
    const bold = toggleMark([{ text: 'कहानी', marks: [] }], 0, 6, 'bold');
    const both = toggleMark(bold, 0, 6, 'italic');
    expect(both).toEqual([{ text: 'कहानी', marks: ['bold', 'italic'] }]);
  });

  it('merges neighbouring runs that share their marks', () => {
    expect(
      mergeRuns([
        { text: 'एक', marks: ['bold'] },
        { text: 'दो', marks: ['bold'] },
        { text: 'तीन', marks: [] },
      ]),
    ).toEqual([
      { text: 'एकदो', marks: ['bold'] },
      { text: 'तीन', marks: [] },
    ]);
  });

  it('drops empty blocks and empty runs on save', () => {
    const doc: RichDoc = [
      paragraph('रखा जाएगा'),
      paragraph(''),
      { type: 'heading', align: 'center', runs: [{ text: '', marks: [] }] },
      { type: 'paragraph', align: 'left', runs: [], image: { url: 'https://x.test/a.png', alt: '' } },
    ];
    expect(normalizeDoc(doc)).toEqual([
      paragraph('रखा जाएगा'),
      { type: 'paragraph', align: 'left', runs: [], image: { url: 'https://x.test/a.png', alt: '' } },
    ]);
  });

  it('reads an image block by its description', () => {
    const doc: RichDoc = [
      paragraph('नीचे चित्र है'),
      {
        type: 'paragraph',
        align: 'center',
        runs: [],
        image: { url: 'https://x.test/a.png', alt: 'रेलगाड़ी' },
      },
    ];
    expect(docToText(doc)).toBe('नीचे चित्र है\n\nरेलगाड़ी');
  });
});

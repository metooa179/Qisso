import { describe, expect, it } from 'vitest';
import { docToHtml, escapeHtml, htmlToDoc } from './richTextHtml.js';
import { textToDoc, type RichDoc } from './richText.js';
import type { HtmlNode, HtmlRoot } from './richTextHtml.js';

const doc: RichDoc = [
  { type: 'heading', align: 'center', runs: [{ text: 'पहला भाग', marks: ['bold'] }] },
  {
    type: 'paragraph',
    align: 'left',
    runs: [
      { text: 'सुबह की ', marks: [] },
      { text: 'पहली किरण', marks: ['bold', 'italic'] },
    ],
  },
];

describe('document to editor HTML', () => {
  it('maps blocks, marks and alignment to tags', () => {
    const html = docToHtml(doc);
    expect(html).toContain('<h2 style="text-align:center"><strong>पहला भाग</strong></h2>');
    expect(html).toContain('<em><strong>पहली किरण</strong></em>');
  });

  it('escapes markup in the writer’s own text', () => {
    const html = docToHtml([{ type: 'paragraph', align: 'left', runs: [{ text: '<script>alert(1)</script>', marks: [] }] }]);
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(escapeHtml(`a & b "c" 'd'`)).toBe('a &amp; b &quot;c&quot; &#39;d&#39;');
  });

  it('renders an image block as a figure', () => {
    const html = docToHtml([
      { type: 'paragraph', align: 'left', runs: [], image: { url: 'https://x/y.jpg', alt: 'दीया' } },
    ]);
    expect(html).toBe('<figure><img src="https://x/y.jpg" alt="दीया"><figcaption>दीया</figcaption></figure>');
  });

  it('keeps an empty paragraph typeable', () => {
    expect(docToHtml([{ type: 'paragraph', align: 'left', runs: [] }])).toBe('<p><br></p>');
  });
});

describe('editor HTML back to a document', () => {
  it('falls back to plain text without a DOM', () => {
    // The API and tests run without a browser; nothing may throw there.
    const out = htmlToDoc({ childNodes: [] });
    expect(out.length).toBe(1);
  });

  it('turns plain paragraphs into blocks', () => {
    const out = htmlToDoc(fakeRoot([textNode('एक पंक्ति')]));
    expect(out).toEqual(textToDoc('एक पंक्ति'));
  });

  it('drops script and style nodes entirely', () => {
    const out = htmlToDoc(
      fakeRoot([
        element('SCRIPT', [textNode('alert(1)')]),
        element('P', [textNode('साफ़ पाठ')]),
      ]),
    );
    expect(out).toHaveLength(1);
    expect(out[0]?.runs[0]?.text).toBe('साफ़ पाठ');
  });
});

/** The minimum of the DOM API that `htmlToDoc` touches, so tests need no browser. */
function textNode(text: string) {
  return { nodeType: 3, textContent: text, childNodes: [] };
}

function element(tagName: string, children: HtmlNode[], attrs: Record<string, string> = {}): HtmlNode {
  return {
    nodeType: 1,
    tagName,
    childNodes: children,
    style: { textAlign: attrs.align ?? '' },
    getAttribute: (name: string) => attrs[name] ?? null,
    querySelector: () => null,
  };
}

function fakeRoot(children: HtmlNode[]): HtmlRoot {
  return { childNodes: children };
}

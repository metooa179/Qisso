import { useCallback, useEffect, useRef, useState } from 'react';
import { docToHtml, docWordCount, htmlToDoc, type RichDoc } from '@qisso/shared';
import { Icon } from './Icon';
import { usePrefs } from '../lib/prefs';

interface Props {
  value: RichDoc;
  onChange: (doc: RichDoc) => void;
  /** Bumped by the parent after a save, so the caret is never stolen mid-typing. */
  resetKey?: string | number;
  placeholder?: string;
  minHeight?: number;
}

type BlockCommand = 'paragraph' | 'heading' | 'subheading' | 'quote';

const BLOCK_TAG: Record<BlockCommand, string> = {
  paragraph: 'p',
  heading: 'h2',
  subheading: 'h3',
  quote: 'blockquote',
};

/**
 * A contentEditable editor over the block document (PRD §13.1). The DOM is the
 * live copy; every keystroke is converted back to blocks so the parent always
 * holds something saveable.
 */
export function RichTextEditor({ value, onChange, resetKey, placeholder, minHeight = 320 }: Props) {
  const { t } = usePrefs();
  const ref = useRef<HTMLDivElement | null>(null);
  const [active, setActive] = useState<{ marks: string[]; block: string; align: string }>({
    marks: [],
    block: 'paragraph',
    align: 'left',
  });

  // Only rewrite the DOM when the document comes from outside (load, restore).
  const renderedRef = useRef<string>('');
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const html = docToHtml(value);
    if (html === renderedRef.current) return;
    renderedRef.current = html;
    element.innerHTML = html;
  }, [value, resetKey]);

  const readBack = useCallback(() => {
    const element = ref.current;
    if (!element) return;
    const doc = htmlToDoc(element);
    renderedRef.current = docToHtml(doc);
    onChange(doc);
  }, [onChange]);

  const refreshToolbar = useCallback(() => {
    const element = ref.current;
    if (!element || typeof window === 'undefined') return;
    const selection = window.getSelection();
    const anchor = selection?.anchorNode;
    const inside = anchor ? element.contains(anchor) : false;
    if (!inside) return;

    let node: Node | null = anchor ?? null;
    const marks = new Set<string>();
    let block = 'paragraph';
    let align = 'left';
    while (node && node !== element) {
      if (node.nodeType === 1) {
        const tag = (node as Element).tagName;
        if (tag === 'STRONG' || tag === 'B') marks.add('bold');
        if (tag === 'EM' || tag === 'I') marks.add('italic');
        if (tag === 'U') marks.add('underline');
        if (tag === 'H2') block = 'heading';
        if (tag === 'H3') block = 'subheading';
        if (tag === 'BLOCKQUOTE') block = 'quote';
        const textAlign = (node as HTMLElement).style.textAlign;
        if (textAlign) align = textAlign;
      }
      node = node.parentNode;
    }
    setActive({ marks: [...marks], block, align });
  }, []);

  useEffect(() => {
    document.addEventListener('selectionchange', refreshToolbar);
    return () => document.removeEventListener('selectionchange', refreshToolbar);
  }, [refreshToolbar]);

  const command = (name: string, argument?: string) => {
    const element = ref.current;
    if (!element) return;
    element.focus();
    document.execCommand(name, false, argument);
    readBack();
    refreshToolbar();
  };

  const setBlock = (block: BlockCommand) => command('formatBlock', BLOCK_TAG[block]);

  const insertImage = () => {
    const url = window.prompt(t('editorImageUrl'));
    if (!url) return;
    const alt = window.prompt(t('editorImageAlt')) ?? '';
    const element = ref.current;
    if (!element) return;
    element.focus();
    // Inserted as an image so the block reader picks it up as a figure.
    document.execCommand(
      'insertHTML',
      false,
      `<figure><img src="${url.replace(/"/g, '&quot;')}" alt="${alt.replace(/"/g, '&quot;')}"><figcaption>${alt}</figcaption></figure><p><br></p>`,
    );
    readBack();
  };

  const pastePlain = (event: React.ClipboardEvent<HTMLDivElement>) => {
    // Pasted markup would arrive with fonts and colours the document cannot hold.
    event.preventDefault();
    const text = event.clipboardData.getData('text/plain');
    document.execCommand('insertText', false, text);
    readBack();
  };

  const words = docWordCount(value);

  return (
    <div className="rounded-xl border border-ink-200 bg-ink-100">
      <div className="flex flex-wrap items-center gap-1 border-b border-ink-200 px-2 py-1.5">
        <ToolButton
          label={t('editorToolbarBold')}
          active={active.marks.includes('bold')}
          onClick={() => command('bold')}
        >
          <span className="font-bold">B</span>
        </ToolButton>
        <ToolButton
          label={t('editorToolbarItalic')}
          active={active.marks.includes('italic')}
          onClick={() => command('italic')}
        >
          <span className="italic">I</span>
        </ToolButton>
        <ToolButton
          label={t('editorToolbarUnderline')}
          active={active.marks.includes('underline')}
          onClick={() => command('underline')}
        >
          <span className="underline">U</span>
        </ToolButton>
        <Divider />
        <ToolButton
          label={t('editorToolbarHeading')}
          active={active.block === 'heading'}
          onClick={() => setBlock('heading')}
        >
          <span className="text-[11px] font-semibold">H2</span>
        </ToolButton>
        <ToolButton
          label={t('editorToolbarSubheading')}
          active={active.block === 'subheading'}
          onClick={() => setBlock('subheading')}
        >
          <span className="text-[11px] font-semibold">H3</span>
        </ToolButton>
        <ToolButton
          label={t('editorToolbarParagraph')}
          active={active.block === 'paragraph'}
          onClick={() => setBlock('paragraph')}
        >
          <span className="text-[11px]">¶</span>
        </ToolButton>
        <ToolButton
          label={t('editorToolbarQuote')}
          active={active.block === 'quote'}
          onClick={() => setBlock('quote')}
        >
          <span className="text-[11px]">❝</span>
        </ToolButton>
        <Divider />
        {(
          [
            ['justifyLeft', 'editorToolbarAlignLeft', 'text-left'],
            ['justifyCenter', 'editorToolbarAlignCenter', 'text-center'],
            ['justifyRight', 'editorToolbarAlignRight', 'text-right'],
            ['justifyFull', 'editorToolbarAlignJustify', 'text-justify'],
          ] as const
        ).map(([name, label, className]) => (
          <ToolButton
            key={name}
            label={t(label)}
            active={
              (name === 'justifyLeft' && active.align === 'left') ||
              (name === 'justifyCenter' && active.align === 'center') ||
              (name === 'justifyRight' && active.align === 'right') ||
              (name === 'justifyFull' && active.align === 'justify')
            }
            onClick={() => command(name)}
          >
            <span className={`block h-3 w-3.5 border-l-2 border-current ${className}`} />
          </ToolButton>
        ))}
        <Divider />
        <ToolButton label={t('editorToolbarImage')} onClick={insertImage}>
          <Icon name="camera" size={14} />
        </ToolButton>
        <span className="ml-auto pr-1 text-[11px] text-ink-500">
          {t('editorWordCount', { n: words })}
        </span>
      </div>
      <div
        ref={ref}
        role="textbox"
        aria-multiline="true"
        aria-label={t('chapterEditor')}
        contentEditable
        suppressContentEditableWarning
        data-placeholder={placeholder ?? t('editorBlockPlaceholder')}
        data-empty={words === 0 ? 'true' : undefined}
        className="rich-editor px-4 py-3 text-[15px] leading-relaxed text-ink-900 outline-none"
        style={{ minHeight }}
        onInput={readBack}
        onBlur={readBack}
        onPaste={pastePlain}
        onKeyUp={refreshToolbar}
        onMouseUp={refreshToolbar}
      />
    </div>
  );
}

function ToolButton({
  label,
  active,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={Boolean(active)}
      // The selection must survive the click, so the button never takes focus.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={`grid h-7 min-w-7 place-items-center rounded-md px-1.5 text-xs transition ${
        active ? 'bg-saffron-500/20 text-saffron-700' : 'text-ink-600 hover:bg-ink-200'
      }`}
    >
      {children}
    </button>
  );
}

function Divider() {
  return <span className="mx-1 h-4 w-px bg-ink-200" />;
}

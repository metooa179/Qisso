import { useState } from 'react';
import { MAX_TAGS_PER_STORY } from '@qisso/shared';
import { usePrefs } from '../lib/prefs';

interface Props {
  value: string[];
  onChange: (tags: string[]) => void;
  /** A save in flight, so the chips cannot be edited under it. */
  disabled?: boolean;
}

const MAX_TAG_LENGTH = 24;

/** Keywords for search (PRD §13): chips instead of a comma-separated string. */
export function TagInput({ value, onChange, disabled }: Props) {
  const { t } = usePrefs();
  const [entry, setEntry] = useState('');
  const [error, setError] = useState('');

  const add = () => {
    const tag = entry.trim().replace(/\s+/g, ' ');
    if (!tag) return;
    if (tag.length > MAX_TAG_LENGTH) {
      setError(t('tagTooLong'));
      return;
    }
    if (value.some((existing) => existing.toLowerCase() === tag.toLowerCase())) {
      setError(t('tagDuplicate'));
      return;
    }
    if (value.length >= MAX_TAGS_PER_STORY) {
      setError(t('tagsFull', { n: MAX_TAGS_PER_STORY }));
      return;
    }
    onChange([...value, tag]);
    setEntry('');
    setError('');
  };

  return (
    <div className="block">
      <span className="label">{t('tagsLabel')}</span>
      <div className="flex flex-wrap items-center gap-1.5">
        {value.map((tag) => (
          <span
            key={tag}
            className="inline-flex items-center gap-1 rounded-full bg-ink-200 px-2.5 py-1 text-xs text-ink-700"
          >
            #{tag}
            <button
              type="button"
              disabled={disabled}
              aria-label={`${t('remove')} ${tag}`}
              onClick={() => onChange(value.filter((item) => item !== tag))}
              className="text-sm leading-none text-ink-400 hover:text-ink-800"
            >
              ×
            </button>
          </span>
        ))}
      </div>
      <div className="mt-2 flex gap-2">
        <input
          className="field"
          value={entry}
          disabled={disabled || value.length >= MAX_TAGS_PER_STORY}
          maxLength={MAX_TAG_LENGTH + 1}
          placeholder={t('tagsPlaceholder')}
          onChange={(event) => {
            setEntry(event.target.value);
            setError('');
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ',') {
              event.preventDefault();
              add();
            }
          }}
        />
        <button
          type="button"
          className="btn-quiet shrink-0 px-3 text-xs"
          onClick={add}
          disabled={disabled || value.length >= MAX_TAGS_PER_STORY}
        >
          {t('tagsAdd')}
        </button>
      </div>
      <span className="mt-1 block text-[11px] text-ink-500">
        {value.length >= MAX_TAGS_PER_STORY ? t('tagsFull', { n: MAX_TAGS_PER_STORY }) : t('tagsHint')}
      </span>
      {error && <span className="mt-1 block text-[11px] text-red-400">{error}</span>}
    </div>
  );
}

import { MAX_CATEGORIES_PER_STORY } from '@qisso/shared';
import { useShelves } from '../lib/categories';
import { usePrefs } from '../lib/prefs';
import { categoryLabel, useLabelLocale } from '../lib/format';

/**
 * The writer picks one to five shelves. Order matters: the first pick is the
 * story's primary category, so the chips are numbered as they are chosen.
 */
export function CategoryPicker({
  value,
  onChange,
}: {
  value: string[];
  onChange: (next: string[]) => void;
}) {
  const { t } = usePrefs();
  const shelves = useShelves();
  useLabelLocale();
  const full = value.length >= MAX_CATEGORIES_PER_STORY;

  const toggle = (slug: string) => {
    if (value.includes(slug)) {
      onChange(value.filter((item) => item !== slug));
    } else if (!full) {
      onChange([...value, slug]);
    }
  };

  return (
    <div>
      <span className="label flex items-baseline justify-between">
        {t('categoriesField')}
        <span className="normal-case tracking-normal text-ink-400">
          {t('pickedCount', { n: value.length })}
        </span>
      </span>
      <p className="mb-2 text-xs text-ink-400">{t('categoriesPickHint')}</p>
      <div className="flex flex-wrap gap-2">
        {shelves.map((category) => {
          const index = value.indexOf(category.slug);
          const active = index >= 0;
          return (
            <button
              type="button"
              key={category.slug}
              onClick={() => toggle(category.slug)}
              disabled={!active && full}
              aria-pressed={active}
              className={`chip ${active ? 'chip-active' : ''} ${!active && full ? 'opacity-50' : ''}`}
            >
              {active ? `${index + 1}. ` : ''}
              {categoryLabel(category.slug)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

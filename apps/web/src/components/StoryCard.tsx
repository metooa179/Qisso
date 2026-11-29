import { Link } from 'react-router-dom';
import type { StorySummary } from '@qisso/shared';
import { categoryLabel, compactNumber, languageLabel, useLabelLocale } from '../lib/format';
import { usePrefs } from '../lib/prefs';
import { Cover } from './Cover';
import { Icon } from './Icon';

/** Paid placements must say so, wherever the card is drawn. */
function SponsoredTag() {
  const { t } = usePrefs();
  return (
    <span className="rounded-full border border-gold-500/40 bg-gold-500/10 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-gold-400">
      {t('sponsored')}
    </span>
  );
}

export function StoryCard({ story }: { story: StorySummary }) {
  useLabelLocale();
  return (
    <Link to={`/story/${story.slug}`} className="group block">
      <div className="relative">
        <Cover story={story} className="transition duration-200 group-hover:-translate-y-1 group-hover:shadow-lift" />
        {story.sponsored && (
          <span className="absolute left-1.5 top-1.5">
            <SponsoredTag />
          </span>
        )}
      </div>
      <h3 className="mt-2 line-clamp-2 text-sm font-semibold leading-snug text-ink-900 group-hover:text-saffron-600">
        {story.title}
      </h3>
      <p className="mt-1 truncate text-[11px] text-ink-500">
        {story.categories.map(categoryLabel).join(' · ')} · {languageLabel(story.language)}
      </p>
      <div className="mt-1.5 flex items-center gap-3 text-[11px] text-ink-500">
        <span className="inline-flex items-center gap-1 text-ink-700">
          <Icon name="star" size={11} filled className="text-gold-400" />
          {story.ratingAverage !== null ? story.ratingAverage.toFixed(1) : '—'}
        </span>
        <span className="inline-flex items-center gap-1">
          <Icon name="eye" size={11} />
          {compactNumber(story.readCount)}
        </span>
      </div>
    </Link>
  );
}

/** Horizontal row used in list sections (search results, library). */
export function StoryRow({ story }: { story: StorySummary }) {
  useLabelLocale();
  return (
    <Link
      to={`/story/${story.slug}`}
      className="flex gap-3 rounded-2xl border border-ink-200 bg-ink-100 p-3 transition hover:border-ink-300 hover:bg-ink-200/60"
    >
      <Cover story={story} size="sm" className="w-[62px] shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <h3 className="line-clamp-1 text-sm font-semibold text-ink-900">{story.title}</h3>
          {story.sponsored && <SponsoredTag />}
        </div>
        <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-ink-500">{story.description}</p>
        <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-ink-500">
          <span className="inline-flex items-center gap-1 text-ink-700">
            <Icon name="star" size={11} filled className="text-gold-400" />
            {story.ratingAverage !== null ? story.ratingAverage.toFixed(1) : '—'}
            {story.ratingCount > 0 && ` (${compactNumber(story.ratingCount)})`}
          </span>
          <span className="inline-flex items-center gap-1">
            <Icon name="eye" size={11} />
            {compactNumber(story.readCount)}
          </span>
          <span className="truncate">{story.author.displayName}</span>
        </div>
      </div>
    </Link>
  );
}

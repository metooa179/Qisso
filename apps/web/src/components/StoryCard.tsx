import { Link } from 'react-router-dom';
import type { StorySummary } from '@katha/shared';
import { categoryLabel, compactNumber, coverGradient, languageLabel } from '../lib/format';
import { Icon } from './Icon';

export function StoryCard({ story }: { story: StorySummary }) {
  const premium = story.chapterCount - story.freeChapterCount;

  return (
    <Link
      to={`/story/${story.slug}`}
      className="group card flex flex-col overflow-hidden transition duration-200 hover:-translate-y-0.5 hover:shadow-lift"
    >
      <div
        className="relative h-28 overflow-hidden"
        style={
          story.coverUrl
            ? {
                backgroundImage: `url(${story.coverUrl})`,
                backgroundSize: 'cover',
                backgroundPosition: 'center',
              }
            : { background: coverGradient(story.id) }
        }
      >
        <span
          aria-hidden="true"
          className="absolute -bottom-6 left-4 font-display text-[6rem] leading-none text-white/15"
        >
          {story.title.trim().slice(0, 1)}
        </span>
        <span className="absolute right-3 top-3 rounded-full bg-black/25 px-2 py-0.5 text-[10px] font-medium text-white/95 backdrop-blur">
          {languageLabel(story.language)}
        </span>
        {premium > 0 && (
          <span className="absolute bottom-3 right-3 inline-flex items-center gap-1 rounded-full bg-white/90 px-2 py-0.5 text-[10px] font-semibold text-saffron-800">
            <Icon name="lock" size={10} /> {premium}
          </span>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-2 p-4">
        <h3 className="line-clamp-2 font-display text-base font-semibold leading-snug text-ink-900 group-hover:text-saffron-700">
          {story.title}
        </h3>
        <p className="line-clamp-2 text-sm leading-relaxed text-ink-500">{story.description}</p>

        <div className="mt-auto flex items-center justify-between gap-2 pt-2 text-[11px] text-ink-400">
          <span className="truncate">{story.author.displayName}</span>
          <span className="shrink-0">{categoryLabel(story.category)}</span>
        </div>

        <div className="flex items-center gap-3 border-t border-ink-100 pt-2 text-[11px] text-ink-400">
          <span className="inline-flex items-center gap-1">
            <Icon name="heart" size={12} /> {compactNumber(story.likeCount)}
          </span>
          <span className="inline-flex items-center gap-1">
            <Icon name="eye" size={12} /> {compactNumber(story.readCount)}
          </span>
          <span className="inline-flex items-center gap-1">
            <Icon name="book" size={12} /> {story.chapterCount}
          </span>
          {story.ratingAverage !== null && (
            <span className="ml-auto inline-flex items-center gap-1 text-saffron-600">
              <Icon name="star" size={12} filled /> {story.ratingAverage}
            </span>
          )}
        </div>
      </div>
    </Link>
  );
}

import type { StorySummary } from '@qisso/shared';
import { coverGradient } from '../lib/format';

/** Book cover: real artwork when the story has it, otherwise deterministic art with the title. */
export function Cover({
  story,
  className = '',
  size = 'md',
  thumbnail = false,
}: {
  story: Pick<StorySummary, 'id' | 'title' | 'coverUrl' | 'author' | 'chapterCount' | 'freeChapterCount'>;
  className?: string;
  size?: 'sm' | 'md' | 'lg';
  /** Thumbnail mode: just the initial, no title block. For compact list rows. */
  thumbnail?: boolean;
}) {
  const premium = story.chapterCount - story.freeChapterCount;
  const titleClass =
    size === 'lg' ? 'text-lg' : size === 'sm' ? 'text-[11px]' : 'text-sm';

  if (thumbnail) {
    return (
      <div
        className={`relative aspect-[3/4] overflow-hidden rounded-lg border border-ink-300/70 ${className}`}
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
        {!story.coverUrl && (
          <span className="absolute inset-0 grid place-items-center font-display text-base font-semibold text-white/85">
            {story.title.trim().slice(0, 1)}
          </span>
        )}
      </div>
    );
  }

  return (
    <div
      className={`relative aspect-[3/4] overflow-hidden rounded-xl border border-ink-300/70 shadow-card ${className}`}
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
      {!story.coverUrl && (
        <>
          <span
            aria-hidden="true"
            className="absolute -bottom-4 -right-1 font-display text-[4.5rem] leading-none text-white/10"
          >
            {story.title.trim().slice(0, 1)}
          </span>
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/55 to-transparent px-2 pb-2 pt-6">
            <p className={`line-clamp-2 font-display font-semibold leading-tight text-white ${titleClass}`}>
              {story.title}
            </p>
            <p className="mt-0.5 truncate text-[9px] uppercase tracking-wider text-white/70">
              {story.author.displayName}
            </p>
          </div>
        </>
      )}
      {premium > 0 && (
        <span className="absolute left-1.5 top-1.5 rounded bg-gold-500 px-1.5 py-0.5 text-[9px] font-bold text-night-950">
          {premium}
        </span>
      )}
    </div>
  );
}

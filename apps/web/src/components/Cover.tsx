import type { StorySummary } from '@qisso/shared';
import { coverGradient } from '../lib/format';
import { PremiumDiamond } from './PremiumDiamond';

/**
 * PRD §46: artwork is deferred and decoded off the main thread. A CSS background
 * would be fetched with the document, so a long feed would block on every cover
 * before the first shelf was readable.
 */
function CoverImage({ src, alt }: { src: string; alt: string }) {
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      className="absolute inset-0 h-full w-full object-cover"
    />
  );
}

/** Book cover: real artwork when the story has it, otherwise deterministic art with the title. */
export function Cover({
  story,
  className = '',
  size = 'md',
  thumbnail = false,
}: {
  story: Pick<StorySummary, 'id' | 'title' | 'coverUrl' | 'author' | 'chapterCount' | 'freeChapterCount' | 'isPremium'>;
  className?: string;
  size?: 'sm' | 'md' | 'lg';
  /** Thumbnail mode: just the initial, no title block. For compact list rows. */
  thumbnail?: boolean;
}) {
  const titleClass =
    size === 'lg' ? 'text-lg' : size === 'sm' ? 'text-[11px]' : 'text-sm';

  if (thumbnail) {
    return (
      <div
        className={`relative aspect-[3/4] overflow-hidden rounded-lg border border-ink-300/70 ${className}`}
        style={{ background: coverGradient(story.id) }}
      >
        {story.coverUrl && <CoverImage src={story.coverUrl} alt={story.title} />}
        {!story.coverUrl && (
          <span className="absolute inset-0 grid place-items-center font-display text-base font-semibold text-white/85">
            {story.title.trim().slice(0, 1)}
          </span>
        )}
        {story.isPremium && <PremiumDiamond className="absolute left-1 top-1 h-4 w-auto" />}
      </div>
    );
  }

  return (
    <div
      className={`relative aspect-[3/4] overflow-hidden rounded-xl border border-ink-300/70 shadow-card ${className}`}
      style={{ background: coverGradient(story.id) }}
    >
      {story.coverUrl && <CoverImage src={story.coverUrl} alt={story.title} />}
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
      {story.isPremium && <PremiumDiamond className="absolute left-1.5 top-1.5 h-5 w-auto" />}
    </div>
  );
}

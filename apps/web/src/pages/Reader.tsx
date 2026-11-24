import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { ChapterContent, CommentView } from '@katha/shared';
import { AdSlot, InterstitialAd } from '../components/AdSlot';
import { Cover } from '../components/Cover';
import { Icon } from '../components/Icon';
import { Alert, Avatar, Spinner } from '../components/UI';
import { VerifiedBadge } from '../components/VerifiedBadge';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { compactNumber } from '../lib/format';
import {
  markInterstitialShown,
  shouldShowInterstitial,
  useReaderSettings,
  type ReaderTheme,
} from '../lib/reader-settings';

const THEMES: Array<{ value: ReaderTheme; label: string }> = [
  { value: 'light', label: 'उजला' },
  { value: 'sepia', label: 'सेपिया' },
  { value: 'dark', label: 'डार्क' },
];

const RATING_LABELS = ['बहुत बुरा', 'संतोषजनक', 'औसत', 'अच्छा', 'बेहतरीन'];

export function Reader() {
  const { storyId = '', index = '1' } = useParams();
  const chapterIndex = Number.parseInt(index, 10);
  const navigate = useNavigate();
  const { user } = useAuth();
  const { settings, setTheme, setFontSize } = useReaderSettings();

  const [chapter, setChapter] = useState<ChapterContent | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [interstitial, setInterstitial] = useState(false);
  const [chaptersRead, setChaptersRead] = useState(0);
  const [rating, setRating] = useState(0);
  const [ratingSaved, setRatingSaved] = useState(false);
  const [reviews, setReviews] = useState<CommentView[]>([]);
  const [showReviews, setShowReviews] = useState(false);
  const [comment, setComment] = useState('');
  const [following, setFollowing] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try {
      const content = await api.getChapter(storyId, chapterIndex);
      setChapter(content);
      setRating(0);
      setRatingSaved(false);
      setShowReviews(false);
      void api
        .comments(storyId)
        .then((page) => setReviews(page.items.slice(0, 3)))
        .catch(() => setReviews([]));
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [storyId, chapterIndex]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    setChaptersRead((count) => count + 1);
  }, [chapterIndex]);

  useEffect(() => {
    if (chapter && !chapter.locked && shouldShowInterstitial(chaptersRead)) {
      setInterstitial(true);
      markInterstitialShown();
    }
  }, [chapter, chaptersRead]);

  async function unlock() {
    if (!chapter) return;
    if (!user) {
      navigate('/login', { state: { next: `/read/${storyId}/${chapterIndex}` } });
      return;
    }
    setBusy(true);
    setNotice('');
    try {
      await api.unlockChapter(chapter.id);
      await load();
    } catch (err) {
      setNotice(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function rate(stars: number) {
    if (!chapter) return;
    if (!user) {
      navigate('/login', { state: { next: `/read/${storyId}/${chapterIndex}` } });
      return;
    }
    setRating(stars);
    try {
      await api.rateStory(storyId, stars);
      setRatingSaved(true);
    } catch (err) {
      setNotice(errorMessage(err));
    }
  }

  async function follow() {
    if (!chapter) return;
    if (!user) {
      navigate('/login', { state: { next: `/read/${storyId}/${chapterIndex}` } });
      return;
    }
    try {
      await api.followAuthor(chapter.author.id);
      setFollowing(true);
    } catch (err) {
      setNotice(errorMessage(err));
    }
  }

  async function postReview(event: React.FormEvent) {
    event.preventDefault();
    if (!chapter || comment.trim().length === 0) return;
    try {
      const created = await api.addComment(storyId, comment.trim());
      setReviews((rows) => [created, ...rows]);
      setComment('');
      setNotice('समीक्षा जुड़ गई।');
    } catch (err) {
      setNotice(errorMessage(err));
    }
  }

  async function share() {
    if (!chapter) return;
    const url = `${window.location.origin}/story/${chapter.storySlug}`;
    const text = `${chapter.storyTitle} — कथा पर पढ़ें`;
    let channel = 'copy';
    if (navigator.share) {
      try {
        await navigator.share({ title: chapter.storyTitle, text, url });
        channel = 'native';
      } catch {
        /* user dismissed the share sheet — fall through to copying the link */
      }
    }
    if (channel === 'copy') {
      try {
        await navigator.clipboard.writeText(url);
        setNotice('लिंक कॉपी हो गया।');
      } catch {
        setNotice(url);
      }
    }
    try {
      await api.shareStory(storyId, channel);
    } catch {
      /* the counter is best-effort; sharing already succeeded */
    }
  }

  const shareUrl = chapter ? `${window.location.origin}/story/${chapter.storySlug}` : '';
  const coverStory = chapter
    ? {
        id: storyId,
        title: chapter.storyTitle,
        coverUrl: null,
        author: chapter.author,
        chapterCount: 1,
        freeChapterCount: 1,
      }
    : null;

  return (
    <div className="reader-shell grain" data-reader-theme={settings.theme}>
      <div className="mx-auto max-w-prose px-5 pb-28 pt-5">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <Link to={chapter ? `/story/${chapter.storySlug}` : '/'} className="text-sm opacity-80">
            ← {chapter ? chapter.storyTitle : 'कहानी पर लौटें'}
          </Link>

          <div className="flex items-center gap-2 text-xs">
            <div
              className="flex items-center gap-1 rounded-full border px-2 py-1"
              style={{ borderColor: 'var(--reader-rule)' }}
            >
              <button
                className="px-1.5 text-base leading-none"
                onClick={() => setFontSize(settings.fontSize - 1)}
                aria-label="अक्षर छोटा"
              >
                A−
              </button>
              <span className="w-7 text-center tabular-nums">{settings.fontSize}</span>
              <button
                className="px-1.5 text-base leading-none"
                onClick={() => setFontSize(settings.fontSize + 1)}
                aria-label="अक्षर बड़ा"
              >
                A+
              </button>
            </div>
            <div
              className="flex items-center gap-1 rounded-full border p-0.5"
              style={{ borderColor: 'var(--reader-rule)' }}
            >
              {THEMES.map((theme) => (
                <button
                  key={theme.value}
                  onClick={() => setTheme(theme.value)}
                  className={`rounded-full px-2.5 py-1 transition ${
                    settings.theme === theme.value ? 'bg-saffron-500 text-night-950' : 'opacity-70'
                  }`}
                >
                  {theme.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {error && <Alert>{error}</Alert>}
        {!chapter && !error && <Spinner />}

        {chapter && (
          <article>
            <header className="mb-8 text-center">
              <p className="text-xs uppercase tracking-[0.22em]" style={{ color: 'var(--reader-muted)' }}>
                भाग {chapter.index}
              </p>
              <h1 className="mt-2 font-display text-3xl">{chapter.title}</h1>
              <div className="mx-auto mt-5 h-px w-16" style={{ background: 'var(--reader-rule)' }} />
            </header>

            {chapter.locked ? (
              <div className="rounded-2xl border p-8 text-center" style={{ borderColor: 'var(--reader-rule)' }}>
                <p className="font-display text-xl">यह भाग लॉक है</p>
                <p className="mt-2 text-sm" style={{ color: 'var(--reader-muted)' }}>
                  अनलॉक करने पर {chapter.coinPrice} कॉइन खर्च होंगे। एक बार खुलने पर यह हमेशा आपका रहेगा।
                </p>
                {notice && <p className="mt-3 text-sm text-coral-400">{notice}</p>}
                <div className="mt-5 flex flex-wrap justify-center gap-2">
                  <button className="btn-primary" onClick={unlock} disabled={busy}>
                    {chapter.coinPrice} कॉइन में अनलॉक करें
                  </button>
                  <Link to="/wallet" className="btn-ghost">
                    कॉइन ख़रीदें
                  </Link>
                </div>
              </div>
            ) : (
              <div className="reader-body" style={{ ['--reader-font' as string]: `${settings.fontSize}px` }}>
                {chapter.body}
              </div>
            )}

            {!chapter.locked && (
              <div className="mt-12 space-y-4">
                {notice && (
                  <div className="rounded-xl border px-3 py-2 text-sm" style={{ borderColor: 'var(--reader-rule)' }}>
                    {notice}
                  </div>
                )}

                {chapter.nextChapterIndex !== null ? (
                  <div className="rounded-2xl border p-4" style={{ borderColor: 'var(--reader-rule)' }}>
                    <p className="text-xs" style={{ color: 'var(--reader-muted)' }}>
                      इस कहानी का अगला भाग यहाँ पढ़ें
                    </p>
                    <div className="mt-3 flex gap-3">
                      {coverStory && (
                        <div className="w-16 shrink-0">
                          <Cover story={coverStory} size="sm" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="font-display text-base font-semibold leading-snug">
                          {chapter.storyTitle}
                        </p>
                        <p className="mt-0.5 text-sm" style={{ color: 'var(--reader-muted)' }}>
                          {chapter.author.displayName}
                        </p>
                        <p className="mt-1 text-xs" style={{ color: 'var(--reader-muted)' }}>
                          भाग {chapter.nextChapterIndex} · अगला हिस्सा तैयार है
                        </p>
                      </div>
                    </div>
                    <Link
                      to={`/read/${storyId}/${chapter.nextChapterIndex}`}
                      className="mt-4 block rounded-xl bg-coral-500 py-3 text-center text-sm font-semibold text-white"
                    >
                      अगला भाग पढ़ें
                    </Link>
                  </div>
                ) : (
                  <div className="rounded-2xl border p-4 text-center" style={{ borderColor: 'var(--reader-rule)' }}>
                    <p className="font-display text-lg">कहानी पूरी हुई</p>
                    <Link
                      to={`/story/${chapter.storySlug}`}
                      className="mt-3 inline-block rounded-xl bg-coral-500 px-5 py-2.5 text-sm font-semibold text-white"
                    >
                      और कहानियाँ पढ़ें
                    </Link>
                  </div>
                )}

                <div className="rounded-2xl border p-4" style={{ borderColor: 'var(--reader-rule)' }}>
                  <p className="text-sm font-semibold">क्या आपको यह रचना पसंद आई? अभी रेटिंग दें!</p>
                  <div className="mt-4 grid grid-cols-5 gap-2">
                    {RATING_LABELS.map((label, position) => {
                      const stars = position + 1;
                      const active = stars <= rating;
                      return (
                        <button
                          key={label}
                          onClick={() => void rate(stars)}
                          className="flex flex-col items-center gap-1 text-[10px]"
                          style={{ color: 'var(--reader-muted)' }}
                          aria-label={`${stars} सितारे`}
                        >
                          <Icon
                            name="star"
                            size={26}
                            filled={active}
                            className={active ? 'text-gold-400' : 'text-saffron-500'}
                          />
                          {label}
                        </button>
                      );
                    })}
                  </div>
                  {ratingSaved && <p className="mt-2 text-xs text-emerald-400">रेटिंग सहेजी गई ✓</p>}
                  <div className="mt-4 flex items-center justify-between text-xs font-semibold">
                    <button onClick={() => setShowReviews((open) => !open)} className="text-saffron-500">
                      सब समीक्षाएँ देखें
                    </button>
                    <button onClick={() => setShowReviews(true)} className="text-coral-400">
                      समीक्षा लिखें
                    </button>
                  </div>

                  {showReviews && (
                    <div className="mt-3 space-y-3">
                      {reviews.length === 0 && (
                        <p className="text-xs" style={{ color: 'var(--reader-muted)' }}>
                          अभी कोई समीक्षा नहीं है — पहली समीक्षा आपकी हो सकती है।
                        </p>
                      )}
                      {reviews.map((review) => (
                        <div key={review.id} className="flex gap-2">
                          <Avatar name={review.author.displayName} size={26} />
                          <div className="min-w-0">
                            <p className="text-[11px] font-semibold">{review.author.displayName}</p>
                            <p className="text-xs" style={{ color: 'var(--reader-muted)' }}>
                              {review.body}
                            </p>
                          </div>
                        </div>
                      ))}
                      <form onSubmit={postReview} className="flex gap-2">
                        <input
                          value={comment}
                          onChange={(event) => setComment(event.target.value)}
                          placeholder="अपनी समीक्षा लिखें…"
                          className="field !bg-black/20"
                        />
                        <button type="submit" className="btn-primary shrink-0">
                          भेजें
                        </button>
                      </form>
                    </div>
                  )}
                </div>

                <div className="rounded-2xl border p-4" style={{ borderColor: 'var(--reader-rule)' }}>
                  <div className="flex items-center gap-3">
                    {coverStory && (
                      <div className="w-14 shrink-0">
                        <Cover story={coverStory} size="sm" />
                      </div>
                    )}
                    <p className="text-sm font-semibold leading-snug">
                      अपनी इस पसंदीदा कहानी को अपने परिवार और मित्रों के साथ शेयर करें!
                    </p>
                  </div>
                  <div className="mt-3 flex items-center gap-2">
                    <a
                      href={`https://wa.me/?text=${encodeURIComponent(`${chapter.storyTitle} — ${shareUrl}`)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="grid h-10 w-10 place-items-center rounded-full bg-[#25D366] text-white"
                      aria-label="WhatsApp पर साझा करें"
                    >
                      <Icon name="share" size={16} />
                    </a>
                    <a
                      href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(shareUrl)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="grid h-10 w-10 place-items-center rounded-full bg-[#1877F2] text-white"
                      aria-label="Facebook पर साझा करें"
                    >
                      <Icon name="share" size={16} />
                    </a>
                    <button
                      onClick={() => void share()}
                      className="ml-auto flex items-center gap-2 rounded-full bg-saffron-500 px-4 py-2 text-xs font-semibold text-night-950"
                    >
                      <Icon name="share" size={14} /> साझा करें
                    </button>
                  </div>
                </div>

                <div
                  className="flex items-center gap-3 rounded-2xl border p-4"
                  style={{ borderColor: 'var(--reader-rule)' }}
                >
                  <Avatar name={chapter.author.displayName} size={44} />
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1 truncate text-sm font-semibold">
                      {chapter.author.displayName}
                      {chapter.author.verified && <VerifiedBadge size={13} tier={(chapter.author as { verifiedTier?: 'SILVER' | 'GOLD' | 'DIAMOND' | null }).verifiedTier ?? 'SILVER'} />}
                    </p>
                    <p className="text-[11px]" style={{ color: 'var(--reader-muted)' }}>
                      नई रचनाओं के अपडेट के लिए फॉलो करें
                    </p>
                  </div>
                  <button
                    onClick={() => void follow()}
                    className={`shrink-0 rounded-full px-4 py-2 text-xs font-semibold ${
                      following ? 'border border-current opacity-70' : 'bg-saffron-500 text-night-950'
                    }`}
                  >
                    {following ? 'फॉलो कर रहे हैं' : '+ फॉलो करें'}
                  </button>
                </div>

                <div className="pt-2">
                  <AdSlot placement="chapter-end" storyId={storyId} className="!bg-transparent" />
                </div>

                <nav
                  className="flex items-center justify-between gap-3 border-t pt-5"
                  style={{ borderColor: 'var(--reader-rule)' }}
                >
                  {chapter.previousChapterIndex !== null ? (
                    <Link
                      to={`/read/${storyId}/${chapter.previousChapterIndex}`}
                      className="text-sm opacity-80 hover:opacity-100"
                    >
                      ← पिछला भाग
                    </Link>
                  ) : (
                    <span />
                  )}
                  {chapter.nextChapterIndex !== null ? (
                    <Link
                      to={`/read/${storyId}/${chapter.nextChapterIndex}`}
                      className="rounded-xl bg-coral-500 px-5 py-2.5 text-sm font-semibold text-white"
                    >
                      अगला भाग →
                    </Link>
                  ) : (
                    <Link to={`/story/${chapter.storySlug}`} className="btn-ghost">
                      कहानी पूरी हुई
                    </Link>
                  )}
                </nav>

                <p className="text-center text-[11px]" style={{ color: 'var(--reader-muted)' }}>
                  इस सत्र में {compactNumber(chaptersRead)} भाग पढ़े
                </p>
              </div>
            )}
          </article>
        )}
      </div>

      {interstitial && <InterstitialAd onClose={() => setInterstitial(false)} />}
    </div>
  );
}

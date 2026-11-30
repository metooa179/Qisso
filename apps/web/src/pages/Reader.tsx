import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  CHAPTER_FEEDBACK_KINDS,
  READER,
  isRtlLanguage,
  type ChapterContent,
  type ChapterFeedbackCounts,
  type ChapterFeedbackKind,
  type CommentView,
  type StringKey,
  type ReaderAlign,
  type ReaderBackground,
  type ReaderLineHeight,
} from '@qisso/shared';
import { AdSlot, InterstitialAd, RewardedAdModal } from '../components/AdSlot';
import { Cover } from '../components/Cover';
import { GiftSheet } from '../components/GiftSheet';
import { Icon } from '../components/Icon';
import { ReportButton } from '../components/ReportDialog';
import { Alert, Avatar, Spinner } from '../components/UI';
import { VerifiedBadge } from '../components/VerifiedBadge';
import { api, errorMessage } from '../lib/api';
import { useAdConfig, usePlacement } from '../lib/adConfig';
import { cacheChapter, cachedChapter } from '../lib/offline';
import { useAuth } from '../lib/auth';
import { compactNumber, formatDuration } from '../lib/format';
import { usePrefs } from '../lib/prefs';
import { useReaderPolicy } from '../lib/reader-policy';
import {
  BACKGROUND_SWATCHES,
  markInterstitialShown,
  shouldShowInterstitial,
  useReaderSettings,
  type ReaderTheme,
} from '../lib/reader-settings';

const THEME_VALUES: ReaderTheme[] = ['light', 'dark'];
const RATING_KEYS = ['ratingWorst', 'ratingOkay', 'ratingFine', 'ratingGood', 'ratingBest'] as const;
const FEEDBACK_LABELS: Record<ChapterFeedbackKind, StringKey> = {
  LOVED: 'feedbackLoved',
  CONFUSED: 'feedbackConfused',
  TYPO: 'feedbackTypo',
};
const SPACING_LABELS: Record<string, StringKey> = {
  '1.6': 'spacingCompact',
  '1.85': 'spacingNormal',
  '2.1': 'spacingRelaxed',
};
const BACKGROUND_LABELS: Record<ReaderBackground, StringKey> = {
  paper: 'bgPaper',
  cream: 'bgCream',
  sepia: 'bgSepia',
  grey: 'bgGrey',
  night: 'bgNight',
};
const ALIGN_LABELS: Record<ReaderAlign, StringKey> = {
  left: 'alignLeft',
  justify: 'alignJustify',
};

export function Reader() {
  const { storyId = '', index = '1' } = useParams();
  const chapterIndex = Number.parseInt(index, 10);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  const { t } = usePrefs();
  const policy = useReaderPolicy();
  const ratingLabels = RATING_KEYS.map((key) => t(key));
  const { settings, setTheme, setFontSize, setBackground, setLineHeight, setAlign } =
    useReaderSettings();

  const [chapter, setChapter] = useState<ChapterContent | null>(null);
  const [offlineCopy, setOfflineCopy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [interstitial, setInterstitial] = useState(false);
  const config = useAdConfig();
  const [chaptersRead, setChaptersRead] = useState(0);
  const [rating, setRating] = useState(0);
  const [ratingSaved, setRatingSaved] = useState(false);
  const [reviews, setReviews] = useState<CommentView[]>([]);
  const [showReviews, setShowReviews] = useState(false);
  const [comment, setComment] = useState('');
  const [following, setFollowing] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(searchParams.has('review'));
  const [reviewed, setReviewed] = useState(false);
  const [giftOpen, setGiftOpen] = useState(false);
  const [adOpen, setAdOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [bookmarked, setBookmarked] = useState(false);
  const [feedbackKind, setFeedbackKind] = useState<ChapterFeedbackKind | null>(null);
  const [feedbackBody, setFeedbackBody] = useState('');
  const [feedbackCounts, setFeedbackCounts] = useState<ChapterFeedbackCounts>({
    LOVED: 0,
    CONFUSED: 0,
    TYPO: 0,
  });
  const [feedbackSaved, setFeedbackSaved] = useState(false);
  const [resumePercent, setResumePercent] = useState(0);
  const reloadedFor = useRef<string | null>(null);
  const restoredFor = useRef<string | null>(null);
  const progressSent = useRef<{ chapterId: string | null; percent: number }>({
    chapterId: null,
    percent: 0,
  });
  const progressTimer = useRef<number | null>(null);

  const load = useCallback(async () => {
    setError('');
    try {
      const content = await api.getChapter(storyId, chapterIndex);
      setChapter(content);
      if (!content.locked) cacheChapter(storyId, chapterIndex, content);
      setRating(0);
      setRatingSaved(false);
      setShowReviews(false);
      setBookmarked(content.isBookmarked);
      setFeedbackKind(content.myFeedback?.kind ?? null);
      setFeedbackBody(content.myFeedback?.body ?? '');
      setFeedbackCounts(content.feedbackCounts);
      setFeedbackSaved(false);
      void api
        .comments(storyId)
        .then((page) => setReviews(page.items.slice(0, 3)))
        .catch(() => setReviews([]));
    } catch (err) {
      // No network: read the copy this device saved the last time it was here.
      const cached = cachedChapter(storyId, chapterIndex);
      if (cached) {
        setChapter(cached.content);
        setOfflineCopy(true);
      } else {
        setError(errorMessage(err));
      }
    }
  }, [storyId, chapterIndex]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (searchParams.has('review')) {
      setReviewOpen(true);
      setShowReviews(true);
    }
  }, [searchParams]);

  useEffect(() => {
    // Instant, not smooth: a smooth animation would leave the window at the old
    // offset while the progress listener is already attached, and the new
    // chapter would be recorded as read up to wherever the last one ended.
    window.scrollTo({ top: 0, behavior: 'auto' });
    setChaptersRead((count) => count + 1);
  }, [chapterIndex]);

  /**
   * Resume: a reader who left mid-chapter lands back where they stopped, with a
   * way out if they would rather start the chapter again.
   */
  useEffect(() => {
    if (!chapter || chapter.locked) return;
    const percent = chapter.progressPercent;
    setResumePercent(percent >= 5 ? percent : 0);
    if (percent < 5 || restoredFor.current === chapter.id) return;
    restoredFor.current = chapter.id;
    const frame = window.requestAnimationFrame(() => {
      const scrollable = document.documentElement.scrollHeight - window.innerHeight;
      if (scrollable <= 0) return;
      window.scrollTo({ top: (percent / 100) * scrollable, behavior: 'auto' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [chapter]);

  function startOver() {
    setResumePercent(0);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /** Reading position, throttled: one request per 5% or per chapter change. */
  useEffect(() => {
    if (!chapter || chapter.locked) return;
    const chapterId = chapter.id;

    function flush(percent: number) {
      const last = progressSent.current;
      if (last.chapterId === chapterId && Math.abs(percent - last.percent) < 5) return;
      progressSent.current = { chapterId, percent };
      // Time on page since the previous beat, so §36 can report real reading
      // time. The server caps a single beat, so a hidden tab cannot inflate it.
      const seconds = Math.max(0, Math.min(600, Math.round((Date.now() - lastBeatAt) / 1000)));
      lastBeatAt = Date.now();
      void api.saveProgress(storyId, { chapterId, percent, seconds }).catch(() => {
        // Offline: the next scroll retries; the local cache still has the text.
      });
    }

    let attachedAt = Date.now();
    let lastBeatAt = Date.now();

    function onScroll() {
      if (Date.now() - attachedAt < 400) return;
      const doc = document.documentElement;
      const scrollable = doc.scrollHeight - window.innerHeight;
      const percent =
        scrollable <= 0
          ? 100
          : Math.min(100, Math.max(1, Math.round((window.scrollY / scrollable) * 100)));
      if (progressTimer.current) window.clearTimeout(progressTimer.current);
      progressTimer.current = window.setTimeout(() => flush(percent), 2500);
    }

    // A chapter with a resume point keeps its saved percentage until the reader
    // scrolls; the opening write would otherwise reset it to the top.
    attachedAt = Date.now();
    if (chapter.progressPercent < 5) flush(1);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (progressTimer.current) window.clearTimeout(progressTimer.current);
    };
  }, [chapter, storyId]);

  // Coming back online should replace the cached chapter with the live one.
  useEffect(() => {
    function onOnline() {
      if (offlineCopy) {
        setOfflineCopy(false);
        void load();
      }
    }
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [offlineCopy, load]);

  // A लेखक-batch writer's stories carry no ads at all, interstitials included.
  const adsAllowed = chapter ? !chapter.author.writerBadge : true;
  const interstitialRule = usePlacement('chapter-end');
  const interstitialEvery = config?.settings.interstitialEveryNChapters ?? 3;

  useEffect(() => {
    if (!adsAllowed || !interstitialRule.enabled) return;
    if (chapter && !chapter.locked && shouldShowInterstitial(chaptersRead, interstitialEvery)) {
      setInterstitial(true);
      markInterstitialShown();
    }
  }, [chapter, chaptersRead, adsAllowed, interstitialRule.enabled, interstitialEvery]);

  useEffect(() => {
    if (!chapter?.locked || !chapter.freeAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [chapter?.locked, chapter?.freeAt]);

  useEffect(() => {
    if (!chapter?.locked || !chapter.freeAt) return;
    if (new Date(chapter.freeAt).getTime() > now) return;
    if (reloadedFor.current === chapter.id) return;
    reloadedFor.current = chapter.id;
    void load();
  }, [chapter, now, load]);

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

  async function unlockWithAd() {
    if (!chapter) return;
    if (!user) {
      navigate('/login', { state: { next: `/read/${storyId}/${chapterIndex}` } });
      return;
    }
    setNotice('');
    // The Ad Manager decides whether this reader may unlock with an ad at all.
    try {
      const eligibility = await api.adRewardEligibility(chapter.id);
      if (!eligibility.allowed) {
        setNotice(adReasonText(eligibility.reason));
        return;
      }
      setAdOpen(true);
    } catch (err) {
      setNotice(errorMessage(err));
    }
  }

  function adReasonText(reason: string | null): string {
    if (reason === 'ad_free') return t('adUnlockAdFree');
    if (reason === 'daily_limit') return t('adUnlockDailyLimit');
    if (reason === 'placement_disabled' || reason === 'writer_disabled') return t('adUnlockOff');
    return t('adUnlockFailed');
  }

  async function finishAd() {
    setAdOpen(false);
    if (!chapter) return;
    setBusy(true);
    setNotice('');
    try {
      await api.unlockChapterWithAd(chapter.id);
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
      setReviewed(true);
      setNotice(t('reviewThanks'));
    } catch (err) {
      setNotice(errorMessage(err));
    }
  }

  async function share() {
    if (!chapter) return;
    const url = `${window.location.origin}/story/${chapter.storySlug}`;
    const text = `${chapter.storyTitle} — ${t('readOnQisso')}`;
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
        setNotice(t('linkCopied'));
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

  async function toggleBookmark() {
    if (!chapter) return;
    if (!user) {
      navigate('/login', { state: { next: `/read/${storyId}/${chapterIndex}` } });
      return;
    }
    try {
      const result = await api.toggleBookmark(chapter.id);
      setBookmarked(result.bookmarked);
      setNotice(result.bookmarked ? t('bookmarked') : t('bookmarkRemove'));
    } catch (err) {
      setNotice(errorMessage(err));
    }
  }

  async function saveFeedback() {
    if (!chapter || !feedbackKind) return;
    if (!user) {
      navigate('/login', { state: { next: `/read/${storyId}/${chapterIndex}` } });
      return;
    }
    setBusy(true);
    try {
      const state = await api.sendChapterFeedback(chapter.id, {
        kind: feedbackKind,
        body: feedbackBody.trim() || undefined,
      });
      setFeedbackCounts(state.counts);
      setFeedbackSaved(true);
      setNotice(t('feedbackThanks'));
    } catch (err) {
      setNotice(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  /**
   * The policy caps how much text leaves the app in one go, so a copy takes the
   * opening of the chapter rather than the whole body.
   */
  async function copyChapter() {
    if (!chapter || !chapter.copyAllowed) return;
    const text = chapter.body.slice(0, policy.copy.maxChars);
    try {
      await navigator.clipboard.writeText(text);
      setNotice(t('copied'));
      return;
    } catch {
      // No clipboard permission (an embed, an older browser): fall through.
    }
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.cssText = 'position:fixed;top:-1000px;opacity:0';
    document.body.appendChild(area);
    area.select();
    const copied = document.execCommand('copy');
    area.remove();
    setNotice(copied ? t('copied') : t('copyBlocked'));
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
        // A single-chapter thumbnail carries no premium claim of its own.
        isPremium: false,
      }
    : null;

  return (
    <div
      className="reader-shell grain"
      data-reader-bg={settings.background}
      data-reader-mode={settings.theme}
    >
      <div className="mx-auto max-w-prose px-5 pb-28 pt-5">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <Link to={chapter ? `/story/${chapter.storySlug}` : '/'} className="text-sm opacity-80">
            ← {chapter ? chapter.storyTitle : t('backToStory')}
          </Link>

          <div className="flex items-center gap-2 text-xs">
            <button
              onClick={() => void toggleBookmark()}
              aria-pressed={bookmarked}
              aria-label={bookmarked ? t('bookmarkRemove') : t('bookmarkAdd')}
              title={bookmarked ? t('bookmarkRemove') : t('bookmarkAdd')}
              className={`flex h-8 items-center gap-1 rounded-full border px-2.5 transition ${
                bookmarked ? 'border-saffron-500 bg-saffron-500/20 text-saffron-500' : 'opacity-80'
              }`}
              style={{ borderColor: bookmarked ? undefined : 'var(--reader-rule)' }}
            >
              <Icon name="bookmark" size={14} filled={bookmarked} />
              {t('bookmark')}
            </button>
            <ReportButton
              targetType={chapter ? 'CHAPTER' : 'STORY'}
              targetId={chapter ? chapter.id : storyId}
              className="flex h-8 items-center rounded-full border px-2.5 opacity-80"
            />
            <button
              onClick={() => setSettingsOpen((open) => !open)}
              aria-expanded={settingsOpen}
              aria-label={t('readerSettings')}
              className="flex h-8 items-center gap-1 rounded-full border px-3 font-semibold"
              style={{ borderColor: 'var(--reader-rule)' }}
            >
              Aa
            </button>
          </div>
        </div>

        {settingsOpen && (
          <div
            className="mb-6 space-y-4 rounded-2xl border p-4 text-sm"
            style={{ borderColor: 'var(--reader-rule)' }}
          >
            <div className="flex items-center justify-between gap-3">
              <span style={{ color: 'var(--reader-muted)' }}>{t('readerFont')}</span>
              <div className="flex items-center gap-1">
                <button
                  className="h-8 w-8 rounded-full border text-base leading-none"
                  style={{ borderColor: 'var(--reader-rule)' }}
                  onClick={() => setFontSize(settings.fontSize - READER.fontStep)}
                  aria-label={t('fontSmaller')}
                >
                  A−
                </button>
                <span className="w-7 text-center tabular-nums">{settings.fontSize}</span>
                <button
                  className="h-8 w-8 rounded-full border text-base leading-none"
                  style={{ borderColor: 'var(--reader-rule)' }}
                  onClick={() => setFontSize(settings.fontSize + READER.fontStep)}
                  aria-label={t('fontBigger')}
                >
                  A+
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3">
              <span style={{ color: 'var(--reader-muted)' }}>{t('readerBackground')}</span>
              <div className="flex items-center gap-2">
                {READER.backgrounds.map((background) => {
                  const swatch = BACKGROUND_SWATCHES[background];
                  const active = settings.background === background;
                  return (
                    <button
                      key={background}
                      onClick={() => setBackground(background)}
                      aria-pressed={active}
                      aria-label={t(BACKGROUND_LABELS[background])}
                      title={t(BACKGROUND_LABELS[background])}
                      className={`h-7 w-7 rounded-full border-2 ${
                        active ? 'border-saffron-500' : 'border-transparent'
                      }`}
                      style={{ background: swatch.bg, boxShadow: 'inset 0 0 0 1px rgba(0,0,0,0.15)' }}
                    />
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between gap-3">
              <span style={{ color: 'var(--reader-muted)' }}>{t('readerLineSpacing')}</span>
              <div className="flex gap-1">
                {READER.lineHeights.map((lineHeight) => (
                  <button
                    key={lineHeight}
                    onClick={() => setLineHeight(lineHeight as ReaderLineHeight)}
                    aria-pressed={settings.lineHeight === lineHeight}
                    className={`rounded-full px-2.5 py-1 ${
                      settings.lineHeight === lineHeight
                        ? 'bg-saffron-500 text-night-950'
                        : 'opacity-70'
                    }`}
                  >
                    {t(SPACING_LABELS[String(lineHeight)]!)}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between gap-3">
              <span style={{ color: 'var(--reader-muted)' }}>{t('readerAlign')}</span>
              <div className="flex gap-1">
                {READER.alignments.map((align) => (
                  <button
                    key={align}
                    onClick={() => setAlign(align as ReaderAlign)}
                    aria-pressed={settings.align === align}
                    className={`rounded-full px-2.5 py-1 ${
                      settings.align === align ? 'bg-saffron-500 text-night-950' : 'opacity-70'
                    }`}
                  >
                    {t(ALIGN_LABELS[align as ReaderAlign])}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between gap-3">
              <span style={{ color: 'var(--reader-muted)' }}>{t('theme')}</span>
              <div className="flex gap-1">
                {THEME_VALUES.map((theme) => (
                  <button
                    key={theme}
                    onClick={() => setTheme(theme)}
                    aria-pressed={settings.theme === theme}
                    className={`rounded-full px-2.5 py-1 ${
                      settings.theme === theme ? 'bg-saffron-500 text-night-950' : 'opacity-70'
                    }`}
                  >
                    {t(theme)}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {error && <Alert>{error}</Alert>}
        {offlineCopy && (
          <Alert tone="info">
            {t('offlineCopyNotice')}
          </Alert>
        )}
        {!chapter && !error && <Spinner />}

        {chapter && resumePercent > 0 && (
          <div
            className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs"
            style={{ borderColor: 'var(--reader-rule)' }}
          >
            <span>
              {t('resumeHere')} · {resumePercent}%
            </span>
            <button onClick={startOver} className="font-semibold text-saffron-500">
              {t('startOver')}
            </button>
          </div>
        )}

        {chapter && (
          <article>
            <header className="mb-8 text-center">
              <p className="text-xs uppercase tracking-[0.22em]" style={{ color: 'var(--reader-muted)' }}>
                {t('chapter')} {chapter.index}
              </p>
              <h1 className="mt-2 break-words font-display text-3xl">{chapter.title}</h1>
              <div className="mx-auto mt-5 h-px w-16" style={{ background: 'var(--reader-rule)' }} />
            </header>

            {chapter.locked ? (
              <div className="rounded-2xl border p-8 text-center" style={{ borderColor: 'var(--reader-rule)' }}>
                <p className="font-display text-xl">{t('chapterLocked')}</p>
                <p className="mt-2 text-sm" style={{ color: 'var(--reader-muted)' }}>
                  {t('unlockNote', { price: chapter.coinPrice })}
                </p>
                {notice && <p className="mt-3 text-sm text-saffron-400">{notice}</p>}
                <div className="mt-5 flex flex-wrap justify-center gap-2">
                  <button className="btn-primary" onClick={unlock} disabled={busy}>
                    {t('unlockFor', { price: chapter.coinPrice })}
                  </button>
                  {chapter.unlockMethods.includes('AD') && (
                    <button className="btn-ghost" onClick={() => void unlockWithAd()} disabled={busy}>
                      {t('unlockWithAd')}
                    </button>
                  )}
                  <Link to="/coins" className="btn-ghost">
                    {t('buyCoins')}
                  </Link>
                </div>
                {!chapter.unlockMethods.includes('AD') && (
                  <p className="mt-3 text-xs" style={{ color: 'var(--reader-muted)' }}>
                    {t('adOffForWriter')}
                  </p>
                )}
                <p className="mt-4 text-xs" style={{ color: 'var(--reader-muted)' }}>
                  {chapter.freeAt
                    ? t('waitRunning', {
                        time: formatDuration(new Date(chapter.freeAt).getTime() - now),
                      })
                    : t('waitSignIn')}
                </p>
              </div>
            ) : (
              <div
                className="reader-body"
                dir={isRtlLanguage(chapter.language) ? 'rtl' : 'ltr'}
                lang={chapter.language}
                style={{
                  ['--reader-font' as string]: `${settings.fontSize}px`,
                  ['--reader-line' as string]: String(settings.lineHeight),
                  ['--reader-align' as string]: settings.align,
                  ['--reader-select' as string]: chapter.copyAllowed ? 'text' : 'none',
                }}
              >
                {chapter.body}
              </div>
            )}

            {!chapter.locked && (
              <div
                className="mt-4 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                style={{ color: 'var(--reader-muted)' }}
              >
                <span>
                  {chapter.copyAllowed
                    ? t('copyHint', { n: policy.copy.maxChars })
                    : t('copyOff')}
                </span>
                <span className="flex items-center gap-3">
                  {chapter.offlineAllowed && <span>{t('offlineKept')}</span>}
                  {chapter.copyAllowed && (
                    <button
                      onClick={() => void copyChapter()}
                      className="font-semibold text-saffron-500"
                    >
                      {t('copyChapter')}
                    </button>
                  )}
                </span>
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
                      {t('nextChapterHere')}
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
                          {t('chapter')} {chapter.nextChapterIndex} · {t('nextChapterReady')}
                        </p>
                      </div>
                    </div>
                    <Link
                      to={`/read/${storyId}/${chapter.nextChapterIndex}`}
                      className="mt-4 block rounded-xl bg-saffron-500 py-3 text-center text-sm font-semibold text-night-950"
                    >
                      {t('readNextChapter')}
                    </Link>
                  </div>
                ) : (
                  <div className="rounded-2xl border p-4 text-center" style={{ borderColor: 'var(--reader-rule)' }}>
                    <p className="font-display text-lg">{t('storyComplete')}</p>
                    <Link
                      to={`/story/${chapter.storySlug}`}
                      className="mt-3 inline-block rounded-xl bg-saffron-500 px-5 py-2.5 text-sm font-semibold text-night-950"
                    >
                      {t('readMoreStories')}
                    </Link>
                  </div>
                )}

                <div
                  className="rounded-2xl border p-4"
                  style={{ borderColor: 'var(--reader-rule)' }}
                >
                  <p className="text-sm font-semibold">{t('chapterFeedbackTitle')}</p>
                  <p className="mt-1 text-[11px]" style={{ color: 'var(--reader-muted)' }}>
                    {t('chapterFeedbackHint')}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {CHAPTER_FEEDBACK_KINDS.map((kind) => {
                      const active = feedbackKind === kind;
                      return (
                        <button
                          key={kind}
                          onClick={() => setFeedbackKind(kind)}
                          aria-pressed={active}
                          className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${
                            active ? 'border-saffron-500 bg-saffron-500/20 text-saffron-500' : ''
                          }`}
                          style={{ borderColor: active ? undefined : 'var(--reader-rule)' }}
                        >
                          {t(FEEDBACK_LABELS[kind])}
                          {feedbackCounts[kind] > 0 && (
                            <span className="ml-1 opacity-70">{compactNumber(feedbackCounts[kind])}</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  {feedbackKind && (
                    <div className="mt-3 space-y-2">
                      <textarea
                        value={feedbackBody}
                        onChange={(event) => setFeedbackBody(event.target.value)}
                        placeholder={t('feedbackNotePlaceholder')}
                        maxLength={500}
                        rows={2}
                        className="field !bg-black/20 resize-none"
                      />
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px]" style={{ color: 'var(--reader-muted)' }}>
                          {feedbackSaved ? t('feedbackSaved') : ''}
                        </span>
                        <button className="btn-primary" onClick={() => void saveFeedback()} disabled={busy}>
                          {t('post')}
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <div id="review" className="rounded-2xl border p-4" style={{ borderColor: 'var(--reader-rule)' }}>
                  <p className="text-sm font-semibold">{t('rateQuestion')}</p>
                  <div className="mt-4 grid grid-cols-5 gap-2">
                    {ratingLabels.map((label, position) => {
                      const stars = position + 1;
                      const active = stars <= rating;
                      return (
                        <button
                          key={label}
                          onClick={() => void rate(stars)}
                          className="flex flex-col items-center gap-1 text-[10px]"
                          style={{ color: 'var(--reader-muted)' }}
                          aria-label={`${stars} ${t('starsLabel')}`}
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
                  {ratingSaved && (
                    <p className="mt-2 text-xs text-saffron-400">{t('ratingSaved')}</p>
                  )}
                  <div className="mt-4 flex items-center justify-between text-xs font-semibold">
                    <button onClick={() => setShowReviews((open) => !open)} className="text-saffron-500">
                      {t('seeAllReviews')}
                    </button>
                    <button
                      onClick={() => {
                        setReviewOpen(true);
                        setShowReviews(true);
                      }}
                      className="text-saffron-400"
                    >
                      {t('writeReview')}
                    </button>
                  </div>

                  {(showReviews || reviewOpen) && (
                    <div className="mt-3 space-y-3">
                      {reviews.length === 0 && (
                        <p className="text-xs" style={{ color: 'var(--reader-muted)' }}>
                          {t('noReviewsYet')}
                        </p>
                      )}
                      {reviews.map((review) => (
                        <div key={review.id} className="flex gap-2">
                          <Link to={`/author/${review.author.id}`}>
                            <Avatar name={review.author.displayName} size={26} />
                          </Link>
                          <div className="min-w-0 flex-1">
                            <Link
                              to={`/author/${review.author.id}`}
                              className="text-[11px] font-semibold"
                            >
                              {review.author.displayName}
                            </Link>
                            <p className="text-xs" style={{ color: 'var(--reader-muted)' }}>
                              {review.body}
                            </p>
                          </div>
                          {review.author.id !== user?.id && (
                            <ReportButton
                              targetType="COMMENT"
                              targetId={review.id}
                              className="self-start opacity-60 hover:opacity-100"
                            />
                          )}
                        </div>
                      ))}
                      <form onSubmit={postReview} className="flex gap-2">
                        <input
                          value={comment}
                          onChange={(event) => setComment(event.target.value)}
                          placeholder={t('reviewPlaceholder')}
                          className="field !bg-black/20"
                        />
                        <button type="submit" className="btn-primary shrink-0">
                          {t('post')}
                        </button>
                      </form>
                    </div>
                  )}

                  {reviewed && (
                    <div className="mt-3 rounded-2xl border border-gold-500/40 bg-gold-500/10 p-3">
                      <p className="text-sm font-semibold">{t('reviewGiftTitle')}</p>
                      <p className="mt-1 text-xs" style={{ color: 'var(--reader-muted)' }}>
                        {t('reviewGiftHint')}
                      </p>
                      <button
                        onClick={() => setGiftOpen(true)}
                        className="mt-2 inline-flex items-center gap-2 rounded-xl bg-gold-500/20 px-4 py-2 text-xs font-semibold text-gold-400"
                      >
                        <Icon name="gift" size={14} /> {t('supportAuthor')}
                      </button>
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
                      {t('shareStoryHint')}
                    </p>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <a
                      href={`https://wa.me/?text=${encodeURIComponent(`${chapter.storyTitle} — ${shareUrl}`)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="flex h-9 items-center gap-1.5 rounded-full border border-saffron-500/40 bg-saffron-500/10 px-3 text-[11px] font-semibold text-saffron-400"
                      aria-label={t('shareOnWhatsapp')}
                    >
                      <Icon name="share" size={13} /> WhatsApp
                    </a>
                    <a
                      href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(shareUrl)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="flex h-9 items-center gap-1.5 rounded-full border border-saffron-500/40 bg-saffron-500/10 px-3 text-[11px] font-semibold text-saffron-400"
                      aria-label={t('shareOnFacebook')}
                    >
                      <Icon name="share" size={13} /> Facebook
                    </a>
                    <button
                      onClick={() => void share()}
                      className="ml-auto flex items-center gap-2 rounded-full bg-saffron-500 px-4 py-2 text-xs font-semibold text-night-950"
                    >
                      <Icon name="share" size={14} /> {t('share')}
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
                      {t('followForUpdates')}
                    </p>
                  </div>
                  <button
                    onClick={() => void follow()}
                    className={`shrink-0 rounded-full px-4 py-2 text-xs font-semibold ${
                      following ? 'border border-current opacity-70' : 'bg-saffron-500 text-night-950'
                    }`}
                  >
                    {following ? t('following') : `+ ${t('follow')}`}
                  </button>
                </div>

                {adsAllowed && (
                  <div className="pt-2">
                    <AdSlot placement="chapter-end" storyId={storyId} className="!bg-transparent" />
                  </div>
                )}

                <nav
                  className="flex items-center justify-between gap-3 border-t pt-5"
                  style={{ borderColor: 'var(--reader-rule)' }}
                >
                  {chapter.previousChapterIndex !== null ? (
                    <Link
                      to={`/read/${storyId}/${chapter.previousChapterIndex}`}
                      className="text-sm opacity-80 hover:opacity-100"
                    >
                      ← {t('previousChapter')}
                    </Link>
                  ) : (
                    <span />
                  )}
                  {chapter.nextChapterIndex !== null ? (
                    <Link
                      to={`/read/${storyId}/${chapter.nextChapterIndex}`}
                      className="rounded-xl bg-saffron-500 px-5 py-2.5 text-sm font-semibold text-night-950"
                    >
                      {t('nextChapter')} →
                    </Link>
                  ) : (
                    <Link to={`/story/${chapter.storySlug}`} className="btn-ghost">
                      {t('storyComplete')}
                    </Link>
                  )}
                </nav>

                <p className="text-center text-[11px]" style={{ color: 'var(--reader-muted)' }}>
                  {t('chaptersReadSession')} · {compactNumber(chaptersRead)}
                </p>
              </div>
            )}
          </article>
        )}
      </div>

      {interstitial && adsAllowed && (
        <InterstitialAd onClose={() => setInterstitial(false)} storyId={storyId} />
      )}
      {adOpen && (
        <RewardedAdModal
          onReward={() => {
            void finishAd();
          }}
          onCancel={() => setAdOpen(false)}
        />
      )}

      {chapter && user && chapter.author.id !== user.id && (
        <GiftSheet
          storyId={chapter.storyId}
          storyTitle={chapter.storyTitle}
          open={giftOpen}
          onClose={() => setGiftOpen(false)}
          onSent={() => setNotice(t('gifted'))}
        />
      )}
    </div>
  );
}

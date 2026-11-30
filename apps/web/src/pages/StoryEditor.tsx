import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  MAX_CATEGORIES_PER_STORY,
  CHAPTER_ACCESS,
  STORY_WRITER_STATUS,
  isStoryReadable,
  storyStatusLabel,
  type StoryDetail,
  type StoryReadableStatus as StoryWriterStatus,
} from '@qisso/shared';
import { Icon } from '../components/Icon';
import { Alert, Button, Field, Spinner, TextArea } from '../components/UI';
import { api, errorMessage } from '../lib/api';
import { useContentLanguages } from '../lib/languages';
import { CategoryPicker } from '../components/CategoryPicker';
import { TagInput } from '../components/TagInput';
import { useAuth } from '../lib/auth';
import { usePrefs } from '../lib/prefs';

interface ChapterRow {
  id: string;
  index: number;
  title: string;
  coinPrice: number;
  adEligible: boolean;
  status: string;
  wordCount: number;
  publishAt: string | null;
}

export function StoryEditor() {
  const { storyId = '' } = useParams();
  const isNew = storyId === 'new';
  const navigate = useNavigate();
  const { user, loading: authLoading, refresh } = useAuth();
  const { t, locale, contentLocale } = usePrefs();
  const contentLanguages = useContentLanguages();

  const [meta, setMeta] = useState<{
    title: string;
    description: string;
    language: string;
    categories: string[];
    coverUrl: string;
    tags: string[];
    status: StoryWriterStatus;
  }>({
    title: '',
    description: '',
    // New stories start in the writer's rachana language, not always Hindi.
    language: contentLocale,
    categories: [],
    coverUrl: '',
    tags: [],
    status: 'ONGOING',
  });
  const [story, setStory] = useState<StoryDetail | null>(null);
  const [review, setReview] = useState<{ status: string; note: string | null } | null>(null);
  const statusLocked = Boolean(
    story && !(STORY_WRITER_STATUS as readonly string[]).includes(story.status),
  );
  const [chapters, setChapters] = useState<ChapterRow[]>([]);
  const [adSettings, setAdSettings] = useState<{ adsEnabled: boolean; rewardedAdsEnabled: boolean } | null>(
    null,
  );
  const [adBusy, setAdBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [uploading, setUploading] = useState(false);
  const [coverSheet, setCoverSheet] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  /**
   * Downscale before upload: phone cameras hand us 4–8 MB files, and the API
   * only accepts 1.2 MB of image per cover.
   */
  const pickCover = async (file: File) => {
    setUploading(true);
    setError('');
    try {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 1200 / bitmap.width);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      const context = canvas.getContext('2d');
      if (!context) throw new Error(t('canvasUnsupported'));
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
      const uploaded = await api.uploadCover(dataUrl);
      setMeta((current) => ({ ...current, coverUrl: uploaded.url }));
      setNotice(t('coverUploaded'));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setUploading(false);
      setCoverSheet(false);
    }
  };

  const load = useCallback(async () => {
    if (isNew) return;
    const mine = await api.myStories();
    const found = mine.find((item) => item.id === storyId);
    if (!found) throw new Error(t('storyNotFoundEditor'));
    setReview({ status: found.reviewStatus, note: found.reviewNote });
    // The writer's preview shows a draft story exactly as the studio will publish it.
    const detail = await api.storyPreview(storyId).catch(() => api.getStory(found.slug));
    setStory(detail as StoryDetail);
    setMeta({
      title: detail.title,
      description: detail.description,
      language: detail.language,
      categories: detail.categories,
      coverUrl: detail.coverUrl ?? '',
      tags: detail.tags ?? [],
      status: (STORY_WRITER_STATUS as readonly string[]).includes(detail.status)
        ? (detail.status as StoryWriterStatus)
        : 'ONGOING',
    });
    const rows = await api.storyChapters(storyId);
    setChapters(
      rows.map((chapter) => ({
        id: chapter.id,
        index: chapter.index,
        title: chapter.title,
        coinPrice: chapter.coinPrice,
        adEligible: chapter.adEligible,
        status: chapter.status,
        wordCount: chapter.wordCount,
        publishAt: chapter.publishAt,
      })),
    );
    setAdSettings({
      adsEnabled: detail.adsEnabled,
      rewardedAdsEnabled: detail.rewardedAdsEnabled,
    });
  }, [isNew, storyId, t]);

  useEffect(() => {
    if (!user) return;
    void load().catch((err) => setError(errorMessage(err)));
  }, [user, load]);

  if (authLoading) return <Spinner />;
  if (!user) {
    return (
      <div className="card p-6 text-sm text-ink-600">
        {t('signInBefore')}{' '}
        <Link className="font-medium text-saffron-700 underline" to="/login">
          {t('signIn')}
        </Link>{' '}
        {t('signInAfter')}
      </div>
    );
  }

  async function createStory(event: React.FormEvent) {
    event.preventDefault();
    if (meta.categories.length === 0 || meta.categories.length > MAX_CATEGORIES_PER_STORY) {
      setError(t('pickCategories'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      // A new story always starts as a draft; the status picker is for edits.
      const { status: _status, ...draftMeta } = meta;
      const created = await api.createStory({
        ...draftMeta,
        coverUrl: meta.coverUrl.trim() || undefined,
      });
      // Creating a first story upgrades a reader to writer; pick the role up now.
      await refresh();
      navigate(`/write/${created.id}`, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function saveMeta(event: React.FormEvent) {
    event.preventDefault();
    if (meta.categories.length === 0 || meta.categories.length > MAX_CATEGORIES_PER_STORY) {
      setError(t('pickCategories'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      // A story under review or taken down keeps that state until staff release it.
      const { status, ...rest } = meta;
      await api.updateStory(storyId, {
        ...rest,
        ...(statusLocked ? {} : { status }),
        coverUrl: meta.coverUrl.trim() || null,
      });
      setNotice(t('storySavedNotice'));
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function saveStoryAds(input: { adsEnabled?: boolean; rewardedAdsEnabled?: boolean }) {
    if (!story) return;
    setAdBusy(true);
    try {
      const next = await api.updateStoryAds(story.id, input);
      setAdSettings(next);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setAdBusy(false);
    }
  }

  async function saveChapterAds(chapterId: string, adEligible: boolean) {
    setAdBusy(true);
    try {
      await api.updateChapterAds(chapterId, { adEligible });
      setChapters((current) =>
        current.map((row) => (row.id === chapterId ? { ...row, adEligible } : row)),
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setAdBusy(false);
    }
  }

  async function publishStory() {
    setBusy(true);
    try {
      await api.publishStory(storyId);
      setNotice(t('storyPublished'));
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function unpublishStory() {
    if (!window.confirm(t('studioUnpublishConfirm'))) return;
    setBusy(true);
    try {
      await api.unpublishStory(storyId);
      setNotice(t('studioUnpublished'));
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function moveChapter(chapterId: string, direction: -1 | 1) {
    const ids = chapters.map((row) => row.id);
    const from = ids.indexOf(chapterId);
    const to = from + direction;
    if (from < 0 || to < 0 || to >= ids.length) return;
    const next = [...ids];
    [next[from], next[to]] = [next[to]!, next[from]!];
    setBusy(true);
    try {
      const result = await api.reorderChapters(storyId, next);
      setChapters(
        result.chapters.map((chapter) => ({
          id: chapter.id,
          index: chapter.index,
          title: chapter.title,
          coinPrice: chapter.coinPrice,
          adEligible: chapter.adEligible,
          status: chapter.status,
          wordCount: chapter.wordCount,
          publishAt: chapter.publishAt,
        })),
      );
      setNotice(t('chapterOrderSaved'));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (isNew) {
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <h1 className="text-2xl font-semibold">{t('newStoryHeading')}</h1>
        <form className="card space-y-4 p-6" onSubmit={createStory}>
          <Field
            label={t('titleLabel')}
            value={meta.title}
            onChange={(event) => setMeta({ ...meta, title: event.target.value })}
            placeholder={t('storyNamePlaceholder')}
            required
            minLength={2}
          />
          <TextArea
            label={t('blurbLabel')}
            value={meta.description}
            onChange={(event) => setMeta({ ...meta, description: event.target.value })}
            placeholder={t('blurbPlaceholder')}
            required
            minLength={10}
          />
          <label className="block">
            <span className="label">{t('language')}</span>
            <select
              className="field"
              value={meta.language}
              onChange={(event) =>
                setMeta({ ...meta, language: event.target.value as typeof meta.language })
              }
            >
              {contentLanguages.map((language) => (
                <option key={language.code} value={language.code}>
                  {language.label}
                </option>
              ))}
            </select>
          </label>
          <CategoryPicker
            value={meta.categories}
            onChange={(categories) => setMeta({ ...meta, categories })}
          />
          <TagInput
            value={meta.tags}
            onChange={(tags) => setMeta({ ...meta, tags })}
            disabled={busy}
          />
          {error && <Alert>{error}</Alert>}
          <Button type="submit" className="w-full" disabled={busy}>
            {t('createStory')}
          </Button>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link to="/write" className="text-xs text-ink-400 hover:text-ink-700">
            {t('writerDeskBack')}
          </Link>
          <h1 className="mt-1 text-2xl font-semibold">{meta.title || t('storyFallback')}</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          {story && (
            <Link to={`/story/${story.slug}`} className="btn-ghost">
              {t('studioPreview')}
            </Link>
          )}
          {story && isStoryReadable(story.status) && (
            <Button variant="ghost" onClick={unpublishStory} disabled={busy}>
              {t('studioUnpublish')}
            </Button>
          )}
          {story && !isStoryReadable(story.status) && (
            <Button
              variant="accent"
              onClick={publishStory}
              disabled={busy || !chapters.some((chapter) => chapter.status === 'PUBLISHED')}
              title={
                chapters.length === 0
                  ? t('publishNeedsChapter')
                  : t('publishNeedsLive')
              }
            >
              {t('publishStory')}
            </Button>
          )}
        </div>
      </div>

      {error && <Alert>{error}</Alert>}
      {notice && <Alert tone="info">{notice}</Alert>}
      {review?.status === 'PENDING' && <Alert tone="info">{t('studioReviewPending')}</Alert>}
      {review?.status === 'REJECTED' && (
        <Alert>
          {t('studioReviewRejected')}
          {review.note ? ` — ${t('studioReviewNote')}: ${review.note}` : ''}
        </Alert>
      )}

      <div className="grid gap-5 lg:grid-cols-[1fr_1.1fr]">
        <form className="card space-y-4 p-5" onSubmit={saveMeta}>
          <h2 className="font-display text-lg font-semibold">{t('storyDetails')}</h2>
          <Field
            label={t('titleLabel')}
            value={meta.title}
            onChange={(event) => setMeta({ ...meta, title: event.target.value })}
          />
          <TextArea
            label={t('blurbLabel')}
            value={meta.description}
            onChange={(event) => setMeta({ ...meta, description: event.target.value })}
          />
          <label className="block">
            <span className="label">{t('language')}</span>
            <select
              className="field"
              value={meta.language}
              onChange={(event) =>
                setMeta({ ...meta, language: event.target.value as typeof meta.language })
              }
            >
              {contentLanguages.map((language) => (
                <option key={language.code} value={language.code}>
                  {language.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="label">{t('storyStatusField')}</span>
            <select
              className="field"
              value={meta.status}
              disabled={statusLocked}
              onChange={(event) =>
                setMeta({ ...meta, status: event.target.value as StoryWriterStatus })
              }
            >
              {STORY_WRITER_STATUS.map((status) => (
                <option key={status} value={status}>
                  {storyStatusLabel(locale, status)}
                </option>
              ))}
            </select>
            <span className="mt-1 block text-[11px] text-ink-500">{t('storyStatusHint')}</span>
          </label>
          <CategoryPicker
            value={meta.categories}
            onChange={(categories) => setMeta({ ...meta, categories })}
          />
          <TagInput
            value={meta.tags}
            onChange={(tags) => setMeta({ ...meta, tags })}
            disabled={busy}
          />
          <div>
            <span className="label">{t('coverPhoto')}</span>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setCoverSheet(true)}
                className="relative grid h-20 w-16 shrink-0 place-items-center overflow-hidden rounded-lg border border-dashed border-ink-300 bg-ink-200/60"
                aria-label={t('chooseCover')}
              >
                {meta.coverUrl ? (
                  <img src={meta.coverUrl} alt={t('coverAlt')} className="h-full w-full object-cover" />
                ) : (
                  <Icon name="camera" size={20} className="text-ink-400" />
                )}
              </button>
              <div className="min-w-0 flex-1 space-y-1.5">
                <button
                  type="button"
                  onClick={() => setCoverSheet(true)}
                  disabled={uploading}
                  className="btn-quiet w-full justify-start px-3 py-1.5 text-xs"
                >
                  {uploading ? t('uploadingCover') : meta.coverUrl ? t('changeCover') : t('pickFromGallery')}
                </button>
                <input
                  className="field !py-1.5 text-[11px]"
                  value={meta.coverUrl}
                  onChange={(event) => setMeta({ ...meta, coverUrl: event.target.value })}
                  placeholder={t('coverUrlPlaceholder')}
                />
              </div>
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void pickCover(file);
                event.target.value = '';
              }}
            />
            {coverSheet && (
              <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-3 sm:items-center">
                <div className="w-full max-w-sm animate-fade-up overflow-hidden rounded-2xl bg-ink-100 shadow-lift">
                  <p className="border-b border-ink-200 px-4 py-3 text-sm font-semibold text-ink-900">
                    {t('coverPhoto')}
                  </p>
                  <button
                    className="flex w-full items-center gap-3 px-4 py-3.5 text-left text-sm text-ink-800 hover:bg-ink-200"
                    onClick={() => fileRef.current?.click()}
                  >
                    <Icon name="camera" size={17} /> {t('gallery')}
                  </button>
                  <button
                    className="flex w-full items-center gap-3 px-4 py-3.5 text-left text-sm text-ink-800 hover:bg-ink-200"
                    onClick={() => {
                      setMeta((current) => ({ ...current, coverUrl: '' }));
                      setNotice(t('coverRemoved'));
                      setCoverSheet(false);
                    }}
                  >
                    <Icon name="edit" size={17} /> {t('defaultCoverArt')}
                  </button>
                  <button
                    className="w-full border-t border-ink-200 px-4 py-3 text-sm text-ink-500"
                    onClick={() => setCoverSheet(false)}
                  >
                    {t('cancel')}
                  </button>
                </div>
              </div>
            )}
          </div>
          <Button type="submit" className="w-full" disabled={busy}>
            {t('save')}
          </Button>
        </form>

        <div className="space-y-4">
          {story && adSettings && (
            <div className="card space-y-2 p-5">
              <h2 className="font-display text-lg font-semibold">{t('adWriterControls')}</h2>
              <p className="text-[11px] text-ink-500">{t('adStoryAdsHint')}</p>
              <label className="flex items-center justify-between gap-3 py-1 text-sm text-ink-700">
                <span>{t('adStoryAds')}</span>
                <input
                  type="checkbox"
                  checked={adSettings.adsEnabled}
                  disabled={adBusy}
                  onChange={(event) => void saveStoryAds({ adsEnabled: event.target.checked })}
                />
              </label>
              <label className="flex items-center justify-between gap-3 py-1 text-sm text-ink-700">
                <span>{t('adRewardedUnlock')}</span>
                <input
                  type="checkbox"
                  checked={adSettings.rewardedAdsEnabled}
                  disabled={adBusy || !adSettings.adsEnabled}
                  onChange={(event) =>
                    void saveStoryAds({ rewardedAdsEnabled: event.target.checked })
                  }
                />
              </label>
            </div>
          )}

          <div className="card p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-lg font-semibold">{t('studioChapters')}</h2>
              <Link to={`/write/${storyId}/chapter/new`} className="btn-quiet px-3 py-1 text-xs">
                {t('newChapter')}
              </Link>
            </div>
            <ul className="mt-3 divide-y divide-ink-100">
              {chapters.map((chapter, position) => (
                <li key={chapter.id} className="flex items-center gap-2 py-2.5 text-sm">
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-ink-100 text-xs">
                    {chapter.index}
                  </span>
                  <Link
                    to={`/write/${storyId}/chapter/${chapter.id}`}
                    className="min-w-0 flex-1 truncate hover:text-saffron-700"
                  >
                    {chapter.title}
                  </Link>
                  <span className="hidden text-[10px] text-ink-400 sm:inline">
                    {t('editorWordCount', { n: chapter.wordCount })}
                  </span>
                  <span className="text-xs text-ink-400">
                    {chapter.coinPrice > 0 && chapter.index > CHAPTER_ACCESS.freeChapters
                      ? t('earningRowCoins', { count: chapter.coinPrice })
                      : t('free')}
                  </span>
                  <label
                    className="flex items-center gap-1 text-[10px] text-ink-500"
                    title={t('adChapterAdEligible')}
                  >
                    <input
                      type="checkbox"
                      checked={chapter.adEligible}
                      disabled={adBusy}
                      onChange={(event) => void saveChapterAds(chapter.id, event.target.checked)}
                    />
                    {t('tabAds')}
                  </label>
                  {chapter.status === 'PUBLISHED' ? (
                    <span className="rounded-full bg-leaf-400/20 px-2 py-0.5 text-[10px] text-leaf-600">
                      {t('chapterLive')}
                    </span>
                  ) : chapter.status === 'SCHEDULED' ? (
                    <span className="rounded-full bg-ink-200 px-2 py-0.5 text-[10px] text-ink-600">
                      {t('chapterScheduledBadge')}
                    </span>
                  ) : (
                    <span className="rounded-full bg-ink-200 px-2 py-0.5 text-[10px] text-ink-500">
                      {t('draft')}
                    </span>
                  )}
                  <span className="flex shrink-0">
                    <button
                      type="button"
                      aria-label={t('chapterMoveUp')}
                      title={t('chapterMoveUp')}
                      disabled={busy || position === 0}
                      onClick={() => void moveChapter(chapter.id, -1)}
                      className="px-1 text-xs text-ink-400 disabled:opacity-30 hover:text-ink-800"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      aria-label={t('chapterMoveDown')}
                      title={t('chapterMoveDown')}
                      disabled={busy || position === chapters.length - 1}
                      onClick={() => void moveChapter(chapter.id, 1)}
                      className="px-1 text-xs text-ink-400 disabled:opacity-30 hover:text-ink-800"
                    >
                      ↓
                    </button>
                  </span>
                </li>
              ))}
              {chapters.length === 0 && (
                <li className="py-3 text-xs text-ink-400">{t('firstChapterEmpty')}</li>
              )}
            </ul>
            <p className="mt-2 text-[11px] text-ink-500">{t('chapterOrderSaved')}</p>
          </div>
        </div>
      </div>
    </div>
  );
}

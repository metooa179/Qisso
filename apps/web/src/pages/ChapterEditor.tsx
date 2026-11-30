import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  CHAPTER_ACCESS,
  ECONOMY,
  docToHtml,
  docWordCount,
  emptyBlock,
  type ChapterContent,
  type ChapterDraft,
  type ChapterVersion,
  type ChapterWriterStatus,
  type RichDoc,
} from '@qisso/shared';
import { Alert, Button, Field, Spinner, TextArea } from '../components/UI';
import { RichTextEditor } from '../components/RichTextEditor';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { usePrefs } from '../lib/prefs';

const AUTOSAVE_MS = 2500;

/** A local edit that has not reached the server yet. */
interface DraftState {
  title: string;
  description: string;
  doc: RichDoc;
  coinPrice: string;
}

const blankDoc = (): RichDoc => [emptyBlock()];

export function ChapterEditor() {
  const { storyId = '', chapterId = '' } = useParams();
  const isNew = chapterId === 'new';
  const navigate = useNavigate();
  const { user, loading: authLoading } = useAuth();
  const { t, locale } = usePrefs();

  const [chapter, setChapter] = useState<ChapterDraft | null>(null);
  const [draft, setDraft] = useState<DraftState>({
    title: '',
    description: '',
    doc: blankDoc(),
    coinPrice: '0',
  });
  const [loading, setLoading] = useState(!isNew);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [versions, setVersions] = useState<ChapterVersion[]>([]);
  const [preview, setPreview] = useState<ChapterContent | null>(null);
  const [scheduleAt, setScheduleAt] = useState('');
  const [resetKey, setResetKey] = useState(0);

  const timerRef = useRef<number | null>(null);
  // The last state the server accepted, so autosave can skip no-op writes.
  const savedRef = useRef<string>('');

  const fingerprint = useMemo(
    () => JSON.stringify({ title: draft.title, description: draft.description, doc: draft.doc }),
    [draft.title, draft.description, draft.doc],
  );

  const load = useCallback(async () => {
    if (isNew) {
      setLoading(false);
      return;
    }
    const loaded = await api.chapterDraft(chapterId);
    setChapter(loaded);
    const next: DraftState = {
      title: loaded.title,
      description: loaded.description ?? '',
      doc: loaded.doc.length > 0 ? loaded.doc : blankDoc(),
      coinPrice: String(loaded.coinPrice),
    };
    setDraft(next);
    savedRef.current = JSON.stringify({
      title: next.title,
      description: next.description,
      doc: next.doc,
    });
    setScheduleAt(loaded.publishAt ? loaded.publishAt.slice(0, 16) : '');
    setResetKey((key) => key + 1);
    setLoading(false);
    if (!loaded.isFreeTier) {
      const list = await api.chapterVersions(chapterId).catch(() => [] as ChapterVersion[]);
      setVersions(list);
    }
  }, [chapterId, isNew]);

  useEffect(() => {
    if (!user) return;
    void load().catch((err) => {
      setError(errorMessage(err));
      setLoading(false);
    });
  }, [user, load]);

  /** Writes the current draft. Returns the saved chapter, or null if nothing changed. */
  const save = useCallback(
    async (options: { silent?: boolean } = {}) => {
      if (isNew) return null;
      if (fingerprint === savedRef.current) return null;
      if (docWordCount(draft.doc) === 0 && !draft.title.trim()) return null;
      setSaveState('saving');
      try {
        const updated = await api.updateChapter(chapterId, {
          title: draft.title.trim() || undefined,
          description: draft.description.trim(),
          doc: draft.doc,
        });
        savedRef.current = fingerprint;
        setSavedAt(new Date());
        setSaveState('saved');
        setChapter((current) =>
          current
            ? {
                ...current,
                title: draft.title.trim() || current.title,
                description: draft.description.trim() || null,
                doc: draft.doc,
                wordCount: updated.wordCount,
                charCount: updated.charCount,
                status: updated.status,
              }
            : current,
        );
        if (!options.silent) setNotice(t('editorDraftSaved'));
        return updated;
      } catch (err) {
        setSaveState('idle');
        setError(errorMessage(err));
        return null;
      }
    },
    [chapterId, draft.description, draft.doc, draft.title, fingerprint, isNew, t],
  );

  // Autosave: a short pause in typing is a natural save point.
  useEffect(() => {
    if (isNew || loading || !user) return;
    if (fingerprint === savedRef.current) return;
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      void save({ silent: true });
    }, AUTOSAVE_MS);
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, [fingerprint, isNew, loading, save, user]);

  if (authLoading) return <Spinner />;
  if (!user) {
    return (
      <div className="card p-6 text-sm text-ink-600">
        {t('signInBefore')}{' '}
        <Link className="font-medium text-saffron-700 underline" to="/login">
          {t('signIn')}
        </Link>
      </div>
    );
  }
  if (loading) return <Spinner />;

  async function createChapter(event: React.FormEvent) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const created = await api.createChapter(storyId, {
        title: draft.title.trim(),
        description: draft.description.trim() || undefined,
        doc: draft.doc,
        coinPrice: Number(draft.coinPrice) || 0,
      });
      const { id } = created as { id: string };
      navigate(`/write/${storyId}/chapter/${id}`, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function publishNow() {
    setBusy(true);
    setError('');
    try {
      await save({ silent: true });
      await api.publishChapter(chapterId);
      const story = await api.storyPreview(storyId).catch(() => null);
      setNotice(story?.status === 'DRAFT' ? t('chapterPublishedStoryDraft') : t('chapterPublished'));
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function unpublish() {
    setBusy(true);
    try {
      await api.unpublishChapter(chapterId);
      setNotice(t('chapterUnpublished'));
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function schedule(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const iso = scheduleAt ? new Date(scheduleAt).toISOString() : null;
      const result = await api.scheduleChapter(chapterId, iso);
      setNotice(
        iso
          ? t('chapterScheduled', { when: new Date(iso).toLocaleString(locale) })
          : t('chapterScheduleClear'),
      );
      setChapter((current) =>
        current
          ? {
              ...current,
              status: result.status as ChapterWriterStatus,
              publishAt: result.publishAt,
            }
          : current,
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm(t('chapterDeleteConfirm'))) return;
    setBusy(true);
    try {
      await api.deleteChapter(chapterId);
      navigate(`/write/${storyId}`, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  async function savePrice(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const updated = await api.updateChapter(chapterId, {
        coinPrice: Number(draft.coinPrice) || 0,
      });
      setChapter((current) =>
        current ? { ...current, coinPrice: updated.coinPrice, isPremium: updated.isPremium } : current,
      );
      setNotice(t('storySavedNotice'));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function openPreview() {
    setBusy(true);
    try {
      await save({ silent: true });
      setPreview(await api.chapterPreview(chapterId));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function snapshot() {
    setBusy(true);
    try {
      await save({ silent: true });
      await api.saveChapterVersion(chapterId);
      setVersions(await api.chapterVersions(chapterId));
      setNotice(t('versionSaved'));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function restore(versionId: string) {
    if (!window.confirm(t('versionRestoreConfirm'))) return;
    setBusy(true);
    try {
      const restored = await api.restoreChapterVersion(chapterId, versionId);
      setDraft((current) => ({
        ...current,
        title: restored.title,
        description: restored.description ?? '',
        doc: restored.doc,
      }));
      savedRef.current = '';
      setResetKey((key) => key + 1);
      setNotice(t('versionRestored'));
      setVersions(await api.chapterVersions(chapterId));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const editorCard = (
    <div className="space-y-3">
      <RichTextEditor
        value={draft.doc}
        onChange={(doc) => setDraft((current) => ({ ...current, doc }))}
        resetKey={resetKey}
      />
      <p className="text-[11px] text-ink-500">{t('editorSelectionHint')}</p>
    </div>
  );

  if (isNew) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <Link to={`/write/${storyId}`} className="text-xs text-ink-400 hover:text-ink-700">
          {t('writerDeskBack')}
        </Link>
        <h1 className="text-2xl font-semibold">{t('chapterNewTitle')}</h1>
        <form className="card space-y-4 p-5" onSubmit={createChapter}>
          <Field
            label={t('chapterTitleLabel')}
            value={draft.title}
            onChange={(event) => setDraft({ ...draft, title: event.target.value })}
            required
            minLength={1}
          />
          <TextArea
            label={t('chapterDescriptionLabel')}
            value={draft.description}
            onChange={(event) => setDraft({ ...draft, description: event.target.value })}
            placeholder={t('chapterDescriptionPlaceholder')}
          />
          {editorCard}
          {error && <Alert>{error}</Alert>}
          <Button type="submit" className="w-full" disabled={busy || docWordCount(draft.doc) < 3}>
            {t('addChapter')}
          </Button>
        </form>
      </div>
    );
  }

  const status = chapter?.status ?? 'DRAFT';
  const words = docWordCount(draft.doc);
  const belowMinimum = words === 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <Link to={`/write/${storyId}`} className="text-xs text-ink-400 hover:text-ink-700">
            {t('writerDeskBack')}
          </Link>
          <h1 className="mt-1 truncate text-xl font-semibold">
            {chapter?.storyTitle} · {t('chapterEditor')} {chapter?.index}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-ink-500">
            {saveState === 'saving'
              ? t('editorAutosaving')
              : saveState === 'saved'
                ? t('editorAutosaved')
                : t('editorAutosaveOn')}
          </span>
          <Button variant="ghost" onClick={() => void openPreview()} disabled={busy}>
            {t('chapterPreview')}
          </Button>
          <Button
            variant="ghost"
            onClick={() => void save()}
            disabled={busy || fingerprint === savedRef.current}
          >
            {t('editorSaveDraft')}
          </Button>
          {status === 'PUBLISHED' ? (
            <Button variant="ghost" onClick={() => void unpublish()} disabled={busy}>
              {t('chapterUnpublish')}
            </Button>
          ) : (
            <Button variant="accent" onClick={() => void publishNow()} disabled={busy || belowMinimum}>
              {t('publishAction')}
            </Button>
          )}
        </div>
      </div>

      {error && <Alert>{error}</Alert>}
      {notice && <Alert tone="info">{notice}</Alert>}

      <div className="grid gap-5 lg:grid-cols-[1.6fr_1fr]">
        <div className="space-y-4">
          <div className="card space-y-3 p-5">
            <Field
              label={t('chapterTitleLabel')}
              value={draft.title}
              onChange={(event) => setDraft({ ...draft, title: event.target.value })}
            />
            <TextArea
              label={t('chapterDescriptionLabel')}
              value={draft.description}
              onChange={(event) => setDraft({ ...draft, description: event.target.value })}
              placeholder={t('chapterDescriptionPlaceholder')}
            />
            {editorCard}
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-ink-500">
              <span>{t('editorWordCount', { n: words })}</span>
              <span>{t('editorCharCount', { n: chapter?.charCount ?? 0 })}</span>
              {savedAt && <span>· {savedAt.toLocaleTimeString(locale)}</span>}
              {belowMinimum && <span className="text-red-400">{t('editorBodyRequired')}</span>}
            </div>
          </div>

          {versions.length > 0 && (
            <div className="card space-y-2 p-5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-base font-semibold">{t('versionsTitle')}</h2>
                <button
                  type="button"
                  className="btn-quiet px-2 py-1 text-[11px]"
                  onClick={() => void snapshot()}
                  disabled={busy}
                >
                  {t('versionSave')}
                </button>
              </div>
              <p className="text-[11px] text-ink-500">{t('versionsHint')}</p>
              <ul className="divide-y divide-ink-100">
                {versions.map((version) => (
                  <li key={version.id} className="flex items-center gap-2 py-2 text-xs">
                    <span className="min-w-0 flex-1 truncate text-ink-700">
                      {version.label || t('versionWords', { n: version.wordCount })}
                    </span>
                    <span className="text-[10px] text-ink-400">
                      {new Date(version.createdAt).toLocaleString(locale)}
                    </span>
                    <button
                      type="button"
                      className="btn-quiet px-2 py-0.5 text-[11px]"
                      onClick={() => void restore(version.id)}
                      disabled={busy}
                    >
                      {t('versionRestore')}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <div className="space-y-4">
          <div className="card space-y-2 p-5">
            <h2 className="font-display text-base font-semibold">{t('studioStatus')}</h2>
            <p className="text-xs text-ink-600">
              {status === 'PUBLISHED'
                ? t('chapterLive')
                : status === 'SCHEDULED'
                  ? t('chapterScheduledBadge')
                  : t('draft')}
            </p>
            <form className="space-y-2" onSubmit={schedule}>
              <label className="block">
                <span className="label">{t('chapterSchedule')}</span>
                <input
                  type="datetime-local"
                  className="field"
                  value={scheduleAt}
                  onChange={(event) => setScheduleAt(event.target.value)}
                />
              </label>
              <p className="text-[11px] text-ink-500">{t('chapterScheduleHint')}</p>
              <div className="flex gap-2">
                <Button type="submit" variant="ghost" className="flex-1" disabled={busy}>
                  {t('chapterSchedule')}
                </Button>
                {chapter?.publishAt && (
                  <button
                    type="button"
                    className="btn-quiet px-3 text-xs"
                    disabled={busy}
                    onClick={() => {
                      setScheduleAt('');
                      void api.scheduleChapter(chapterId, null).then((result) => {
                        setChapter((current) =>
                          current
                            ? { ...current, status: result.status as ChapterWriterStatus, publishAt: null }
                            : current,
                        );
                        setNotice(t('chapterScheduleClear'));
                      });
                    }}
                  >
                    {t('chapterScheduleClear')}
                  </button>
                )}
              </div>
            </form>
          </div>

          <form className="card space-y-2 p-5" onSubmit={savePrice}>
            <h2 className="font-display text-base font-semibold">{t('priceLabel', { max: ECONOMY.maxChapterPrice })}</h2>
            {chapter?.isFreeTier ? (
              <p className="text-xs text-ink-500">
                {t('freePartNote', {
                  index: chapter.index,
                  free: CHAPTER_ACCESS.freeChapters,
                  next: CHAPTER_ACCESS.freeChapters + 1,
                })}
              </p>
            ) : (
              <>
                <Field
                  label={t('priceLabel', { max: ECONOMY.maxChapterPrice })}
                  type="number"
                  min={0}
                  max={ECONOMY.maxChapterPrice}
                  value={draft.coinPrice}
                  onChange={(event) => setDraft({ ...draft, coinPrice: event.target.value })}
                />
                <p className="text-[11px] text-ink-500">
                  {t('premiumNote', { hours: CHAPTER_ACCESS.autoFreeAfterHours })}
                </p>
                <Button type="submit" variant="ghost" className="w-full" disabled={busy}>
                  {t('save')}
                </Button>
              </>
            )}
          </form>

          <div className="card space-y-2 p-5">
            <h2 className="font-display text-base font-semibold">{t('chapterDelete')}</h2>
            <p className="text-[11px] text-ink-500">{t('chapterDeleteConfirm')}</p>
            <button
              type="button"
              className="btn-quiet w-full justify-center text-xs text-red-400"
              onClick={() => void remove()}
              disabled={busy}
            >
              {t('chapterDelete')}
            </button>
          </div>
        </div>
      </div>

      {preview && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3 sm:items-center">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-ink-100 shadow-lift">
            <div className="sticky top-0 flex items-center justify-between gap-3 border-b border-ink-200 bg-ink-100 px-4 py-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-ink-900">{preview.title}</p>
                <p className="text-[11px] text-ink-500">{t('chapterPreviewHint')}</p>
              </div>
              <button
                type="button"
                className="btn-quiet shrink-0 px-3 py-1 text-xs"
                onClick={() => setPreview(null)}
              >
                {t('chapterPreviewClose')}
              </button>
            </div>
            <div className="px-5 py-4">
              <p className="mb-3 text-[11px] text-ink-400">{t('previewDraftNote')}</p>
              {preview.description && (
                <p className="mb-4 text-sm italic text-ink-600">{preview.description}</p>
              )}
              <div
                className="reader-body rich-editor text-[16px] leading-relaxed text-ink-800"
                dangerouslySetInnerHTML={{ __html: docToHtml(preview.doc ?? []) }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

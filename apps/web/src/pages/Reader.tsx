import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { ChapterContent } from '@katha/shared';
import { AdSlot, InterstitialAd } from '../components/AdSlot';
import { Alert, Spinner } from '../components/UI';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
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

  const load = useCallback(async () => {
    setError('');
    try {
      setChapter(await api.getChapter(storyId, chapterIndex));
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

  return (
    <div className="reader-shell grain" data-theme={settings.theme}>
      <div className="mx-auto max-w-prose px-5 pb-24 pt-6">
        <div className="mb-8 flex flex-wrap items-center justify-between gap-3">
          <Link
            to="/"
            className="text-sm opacity-70 transition hover:opacity-100"
            style={{ color: 'var(--reader-fg)' }}
          >
            ← कहानी पर लौटें
          </Link>

          <div className="flex items-center gap-2 text-xs">
            <div className="flex items-center gap-1 rounded-full border px-2 py-1" style={{ borderColor: 'var(--reader-rule)' }}>
              <button
                className="px-1.5 text-base leading-none"
                onClick={() => setFontSize(settings.fontSize - 1)}
                aria-label="अक्षर छोटा"
              >
                A−
              </button>
              <span className="w-8 text-center tabular-nums">{settings.fontSize}</span>
              <button
                className="px-1.5 text-base leading-none"
                onClick={() => setFontSize(settings.fontSize + 1)}
                aria-label="अक्षर बड़ा"
              >
                A+
              </button>
            </div>
            <div className="flex items-center gap-1 rounded-full border p-0.5" style={{ borderColor: 'var(--reader-rule)' }}>
              {THEMES.map((theme) => (
                <button
                  key={theme.value}
                  onClick={() => setTheme(theme.value)}
                  className={`rounded-full px-2.5 py-1 transition ${
                    settings.theme === theme.value ? 'bg-ink-900 text-ink-50' : 'opacity-70'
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
                अध्याय {chapter.index}
              </p>
              <h1 className="mt-2 font-display text-3xl">{chapter.title}</h1>
              <div
                className="mx-auto mt-5 h-px w-16"
                style={{ background: 'var(--reader-rule)' }}
              />
            </header>

            {chapter.locked ? (
              <div
                className="rounded-2xl border p-8 text-center"
                style={{ borderColor: 'var(--reader-rule)' }}
              >
                <p className="font-display text-xl">यह अध्याय लॉक है</p>
                <p className="mt-2 text-sm" style={{ color: 'var(--reader-muted)' }}>
                  अनलॉक करने पर {chapter.coinPrice} कॉइन खर्च होंगे। कॉइन सर्वर पर सुरक्षित रहते हैं।
                </p>
                {notice && <p className="mt-3 text-sm text-red-500">{notice}</p>}
                <div className="mt-5 flex flex-wrap justify-center gap-2">
                  <button className="btn-accent" onClick={unlock} disabled={busy}>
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
              <>
                <div className="mt-12">
                  <AdSlot placement="chapter-end" />
                </div>

                <nav className="mt-10 flex items-center justify-between gap-3 border-t pt-6" style={{ borderColor: 'var(--reader-rule)' }}>
                  {chapter.previousChapterIndex !== null ? (
                    <Link
                      to={`/read/${storyId}/${chapter.previousChapterIndex}`}
                      className="text-sm opacity-80 hover:opacity-100"
                    >
                      ← पिछला अध्याय
                    </Link>
                  ) : (
                    <span />
                  )}
                  {chapter.nextChapterIndex !== null ? (
                    <Link
                      to={`/read/${storyId}/${chapter.nextChapterIndex}`}
                      className="btn bg-ink-900 text-ink-50 hover:bg-ink-800"
                    >
                      अगला अध्याय →
                    </Link>
                  ) : (
                    <Link to="/" className="btn-ghost">
                      कहानी पूरी हुई · और पढ़ें
                    </Link>
                  )}
                </nav>
              </>
            )}
          </article>
        )}
      </div>

      {interstitial && <InterstitialAd onClose={() => setInterstitial(false)} />}
    </div>
  );
}

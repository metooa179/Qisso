import { useCallback, useEffect, useState } from 'react';
import type { AdminJobsView } from '@qisso/shared';
import { Alert, Spinner } from './UI';
import { api, errorMessage } from '../lib/api';
import { usePrefs } from '../lib/prefs';

function ago(iso: string | null): string {
  if (!iso) return '—';
  const seconds = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
  return `${Math.round(seconds / 3600)}h`;
}

/**
 * §37.2: the queue is invisible until something stops moving. This panel answers
 * "is the sweeper running?" without opening a log stream.
 */
export function JobsPanel() {
  const { t } = usePrefs();
  const [view, setView] = useState<AdminJobsView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setView(await api.adminJobs());
      setError(null);
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 30_000);
    return () => clearInterval(timer);
  }, [load]);

  async function runNow() {
    setBusy(true);
    setNote(null);
    try {
      const result = await api.adminJobsRun();
      setNote(t('jobsRunResult', { ran: result.ran, failed: result.failed }));
      await load();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  async function retry(id: string) {
    setBusy(true);
    setNote(null);
    try {
      await api.adminJobRetry(id);
      setNote(t('jobsRetried'));
      await load();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  if (!view && !error) return <Spinner label={t('loading')} />;

  const tiles = view
    ? [
        { label: t('jobsPending'), value: view.pending, tone: 'text-gold-400' },
        { label: t('jobsRunning'), value: view.running, tone: 'text-saffron-600' },
        { label: t('jobsFailed'), value: view.failed, tone: 'text-coral-400' },
        { label: t('jobsDoneDay'), value: view.doneLastDay, tone: 'text-ink-900' },
      ]
    : [];

  return (
    <section className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-serif text-xl text-ink-900">{t('tabJobs')}</h2>
          <p className="text-sm text-ink-500">{t('jobsHint')}</p>
        </div>
        <div className="flex gap-2">
          <button type="button" className="btn-secondary py-1 text-xs" onClick={() => void load()}>
            {t('jobsRefresh')}
          </button>
          <button
            type="button"
            className="btn-primary py-1 text-xs"
            onClick={() => void runNow()}
            disabled={busy}
          >
            {t('jobsRunNow')}
          </button>
        </div>
      </header>

      {error && <Alert>{error}</Alert>}
      {note && <Alert tone="info">{note}</Alert>}

      {view && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {tiles.map((tile) => (
              <div key={tile.label} className="stat-tile">
                <p className="text-[10px] uppercase tracking-wide text-ink-500">{tile.label}</p>
                <p className={`font-serif text-2xl ${tile.tone}`}>{tile.value}</p>
              </div>
            ))}
          </div>

          <div className="card p-4">
            <p className="text-[10px] uppercase tracking-wide text-ink-500">{t('jobsOldest')}</p>
            <p className="text-sm text-ink-700">
              {view.oldestPendingAt ? ago(view.oldestPendingAt) : t('jobsNone')}
            </p>
            <p className="mt-3 text-[10px] uppercase tracking-wide text-ink-500">{t('jobsKinds')}</p>
            <div className="mt-1 flex flex-wrap gap-2">
              {view.kinds.map((kind) => (
                <span key={kind} className="chip text-xs">
                  {kind}
                </span>
              ))}
            </div>
          </div>

          <div className="card p-4">
            <p className="text-[10px] uppercase tracking-wide text-ink-500">{t('jobsFailures')}</p>
            {view.recentFailures.length === 0 ? (
              <p className="mt-1 text-sm text-ink-500">{t('jobsNoFailures')}</p>
            ) : (
              <ul className="mt-2 space-y-2">
                {view.recentFailures.map((failure) => (
                  <li
                    key={failure.id}
                    className="flex flex-wrap items-start justify-between gap-2 border-b border-ink-100 pb-2 last:border-0"
                  >
                    <div className="min-w-0">
                      <p className="text-sm text-ink-900">
                        {failure.kind} · {t('jobsAttempts', { count: failure.attempts })} ·{' '}
                        {ago(failure.updatedAt)}
                      </p>
                      <p className="truncate text-xs text-coral-400">{failure.lastError ?? '—'}</p>
                    </div>
                    <button
                      type="button"
                      className="btn-secondary py-1 text-xs"
                      onClick={() => void retry(failure.id)}
                      disabled={busy}
                    >
                      {t('jobsRetry')}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </section>
  );
}

import { useCallback, useEffect, useState } from 'react';
import type { SecurityEventView, SecurityEventsPage } from '@qisso/shared';
import { Alert, Spinner } from './UI';
import { api, errorMessage } from '../lib/api';
import { usePrefs } from '../lib/prefs';

const SEVERITY_TONE: Record<string, string> = {
  INFO: 'text-ink-500',
  WARN: 'text-gold-500',
  CRITICAL: 'text-coral-500',
};

/**
 * PRD §43 security audit log. This is a triage view, not a report: the counts are
 * for the last day and the rows are newest-first, because the question is always
 * "what just happened".
 */
export function SecurityLogPanel() {
  const { t } = usePrefs();
  const [data, setData] = useState<SecurityEventsPage | null>(null);
  const [kind, setKind] = useState('');
  const [severity, setSeverity] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const result = await api.securityEvents({ kind, severity, limit: 100 });
      setData(result);
      setError(null);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setLoading(false);
    }
  }, [kind, severity]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 30_000);
    return () => clearInterval(timer);
  }, [load]);

  const kinds = Object.keys(data?.lastDay ?? {}).sort();

  return (
    <section className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-serif text-xl text-ink-900">{t('tabSecurity')}</h2>
          <p className="text-sm text-ink-500">{t('securityHint')}</p>
        </div>
        <div className="flex items-center gap-2">
          <select className="input py-1 text-xs" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">{t('securityAllKinds')}</option>
            {kinds.map((option) => (
              <option key={option} value={option}>
                {option} ({data?.lastDay[option] ?? 0})
              </option>
            ))}
          </select>
          <select
            className="input py-1 text-xs"
            value={severity}
            onChange={(e) => setSeverity(e.target.value)}
          >
            <option value="">{t('securityAllSeverities')}</option>
            {['CRITICAL', 'WARN', 'INFO'].map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
          <button type="button" className="btn-secondary py-1 text-xs" onClick={() => void load()}>
            {t('pushRefresh')}
          </button>
        </div>
      </header>

      {error && <Alert>{error}</Alert>}

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="stat-tile">
          <p className="text-[10px] uppercase tracking-wide text-ink-500">{t('securityCritical')}</p>
          <p className="font-serif text-2xl text-coral-500">{data?.criticalOpen ?? 0}</p>
        </div>
        <div className="stat-tile">
          <p className="text-[10px] uppercase tracking-wide text-ink-500">{t('securityKinds')}</p>
          <p className="font-serif text-2xl text-ink-900">{kinds.length}</p>
        </div>
        <div className="stat-tile">
          <p className="text-[10px] uppercase tracking-wide text-ink-500">{t('securityToday')}</p>
          <p className="font-serif text-2xl text-ink-900">
            {Object.values(data?.lastDay ?? {}).reduce((sum, count) => sum + count, 0)}
          </p>
        </div>
      </div>

      <div className="card overflow-hidden">
        {loading ? (
          <div className="p-4">
            <Spinner label={t('loading')} />
          </div>
        ) : !data || data.events.length === 0 ? (
          <p className="p-4 text-sm text-ink-500">{t('securityEmpty')}</p>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-ink-200 text-[10px] uppercase tracking-wide text-ink-500">
              <tr>
                <th className="px-3 py-2">{t('securityKind')}</th>
                <th className="px-3 py-2">{t('securitySeverity')}</th>
                <th className="px-3 py-2">{t('securityAccount')}</th>
                <th className="px-3 py-2">{t('securityIp')}</th>
                <th className="px-3 py-2">{t('securityDetail')}</th>
                <th className="px-3 py-2">{t('pushWhen')}</th>
              </tr>
            </thead>
            <tbody>
              {data.events.map((row: SecurityEventView) => (
                <tr key={row.id} className="border-b border-ink-100 last:border-0">
                  <td className="px-3 py-2 font-medium text-ink-800">{row.kind}</td>
                  <td className={`px-3 py-2 font-medium ${SEVERITY_TONE[row.severity] ?? ''}`}>
                    {row.severity}
                  </td>
                  <td className="px-3 py-2 text-ink-600">{row.userId ?? '—'}</td>
                  <td className="px-3 py-2 text-ink-600">{row.ip ?? '—'}</td>
                  <td className="max-w-[22rem] truncate px-3 py-2 text-ink-500">
                    {row.metadata ? JSON.stringify(row.metadata) : '—'}
                  </td>
                  <td className="px-3 py-2 text-ink-500">
                    {new Date(row.createdAt).toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}

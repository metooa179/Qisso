import { useCallback, useEffect, useState } from 'react';
import type { PushDeliveryView } from '@qisso/shared';
import { Alert, Spinner } from './UI';
import { api, errorMessage } from '../lib/api';
import { usePrefs } from '../lib/prefs';

const STATUS_TONE: Record<string, string> = {
  SENT: 'text-leaf-600',
  FAILED: 'text-coral-400',
  PRUNED: 'text-gold-400',
  SKIPPED: 'text-ink-500',
};

/**
 * PRD §42: "the notification never arrived" is the only support ticket this panel
 * exists for, so it leads with the failure reason the provider gave us.
 */
export function PushPanel() {
  const { t } = usePrefs();
  const [deliveries, setDeliveries] = useState<PushDeliveryView[]>([]);
  const [summary, setSummary] = useState<Record<string, number>>({});
  const [status, setStatus] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const result = await api.pushDeliveries({ status, limit: 100 });
      setDeliveries(result.deliveries);
      setSummary(result.summary);
      setError(null);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setLoading(false);
    }
  }, [status]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 30_000);
    return () => clearInterval(timer);
  }, [load]);

  const tiles = [
    { key: 'SENT', label: 'SENT', tone: STATUS_TONE.SENT },
    { key: 'FAILED', label: 'FAILED', tone: STATUS_TONE.FAILED },
    { key: 'PRUNED', label: 'PRUNED', tone: STATUS_TONE.PRUNED },
    { key: 'SKIPPED', label: 'SKIPPED', tone: STATUS_TONE.SKIPPED },
  ];

  return (
    <section className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-serif text-xl text-ink-900">{t('tabPush')}</h2>
          <p className="text-sm text-ink-500">{t('pushHint')}</p>
        </div>
        <div className="flex items-center gap-2">
          <select
            className="input py-1 text-xs"
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            <option value="">{t('pushAllStatuses')}</option>
            {tiles.map((tile) => (
              <option key={tile.key} value={tile.key}>
                {tile.key}
              </option>
            ))}
          </select>
          <button type="button" className="btn-secondary py-1 text-xs" onClick={() => void load()}>
            {t('pushRefresh')}
          </button>
        </div>
      </header>

      {error && <Alert>{error}</Alert>}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {tiles.map((tile) => (
          <div key={tile.key} className="stat-tile">
            <p className="text-[10px] uppercase tracking-wide text-ink-500">{tile.label}</p>
            <p className={`font-serif text-2xl ${tile.tone}`}>{summary[tile.key] ?? 0}</p>
          </div>
        ))}
      </div>

      <div className="card overflow-hidden">
        {loading ? (
          <div className="p-4">
            <Spinner label={t('loading')} />
          </div>
        ) : deliveries.length === 0 ? (
          <p className="p-4 text-sm text-ink-500">{t('pushEmpty')}</p>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-ink-200 text-[10px] uppercase tracking-wide text-ink-500">
              <tr>
                <th className="px-3 py-2">{t('pushProvider')}</th>
                <th className="px-3 py-2">{t('pushStatus')}</th>
                <th className="px-3 py-2">{t('pushCategory')}</th>
                <th className="px-3 py-2">{t('pushReason')}</th>
                <th className="px-3 py-2">{t('pushWhen')}</th>
              </tr>
            </thead>
            <tbody>
              {deliveries.map((row) => (
                <tr key={row.id} className="border-b border-ink-100 last:border-0">
                  <td className="px-3 py-2 text-ink-700">
                    {row.provider} · {row.platform}
                  </td>
                  <td className={`px-3 py-2 font-medium ${STATUS_TONE[row.status] ?? ''}`}>
                    {row.status}
                    {row.statusCode ? ` ${row.statusCode}` : ''}
                  </td>
                  <td className="px-3 py-2 text-ink-600">{row.category ?? '—'}</td>
                  <td className="px-3 py-2 text-ink-600">{row.error ?? '—'}</td>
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

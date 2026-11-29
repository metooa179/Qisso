import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { CallView } from '@qisso/shared';
import { Avatar, Spinner } from '../components/UI';
import { api, errorMessage } from '../lib/api';
import { useCall } from '../lib/call';
import { usePrefs } from '../lib/prefs';
import { formatWhen } from '../lib/time';

function duration(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${seconds % 60}s`;
}

export function Calls() {
  const { t } = usePrefs();
  const { start, phase } = useCall();
  const [items, setItems] = useState<CallView[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async (next?: string) => {
    try {
      const page = await api.callHistory(next);
      setItems((current) => (next && current ? [...current, ...page.items] : page.items));
      setCursor(page.nextCursor);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (!items) return <Spinner />;

  return (
    <div className="mx-auto max-w-2xl space-y-3">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold text-ink-900">{t('callHistory')}</h1>
        <Link to="/feed?tab=messages" className="btn-quiet px-3 py-1 text-xs">
          {t('messages')}
        </Link>
      </div>

      {error && <p className="text-xs text-coral-400">{error}</p>}
      {items.length === 0 && (
        <div className="card p-8 text-center text-sm text-ink-500">{t('callNoHistory')}</div>
      )}

      <ul className="space-y-2">
        {items.map((call) => (
          <li key={call.id} className="card flex items-center gap-3 p-3">
            <Avatar name={call.peer.displayName} size={38} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-ink-900">{call.peer.displayName}</p>
              <p className="text-[11px] text-ink-500">
                {call.kind === 'VIDEO' ? t('callVideo') : t('callAudio')} ·{' '}
                {call.status === 'MISSED'
                  ? t('callMissed')
                  : call.status === 'DECLINED'
                    ? t('callDeclinedByPeer')
                    : call.status === 'RINGING' || call.status === 'ACTIVE'
                      ? t('callRinging')
                      : call.durationSec > 0
                        ? duration(call.durationSec)
                        : t('callEnded')}
                {' · '}
                {formatWhen(call.createdAt)}
              </p>
            </div>
            <button
              onClick={() => void start(call.peer.id, call.kind, call.roomId ?? undefined)}
              disabled={phase !== 'idle'}
              className="btn-quiet px-3 py-1 text-[11px]"
              title={t('callBack')}
            >
              {call.kind === 'VIDEO' ? '🎥' : '📞'} {t('callBack')}
            </button>
          </li>
        ))}
      </ul>

      {cursor && (
        <button onClick={() => void load(cursor)} className="btn-quiet mx-auto block px-4 py-1.5 text-xs">
          {t('seeAll')}
        </button>
      )}
    </div>
  );
}

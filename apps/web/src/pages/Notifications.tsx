import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { notificationBody, notificationTitle, type NotificationView } from '@qisso/shared';
import { Icon, type IconName } from '../components/Icon';
import { EmptyState, Spinner } from '../components/UI';
import { api, errorMessage } from '../lib/api';
import { formatWhen } from '../lib/time';
import { usePrefs } from '../lib/prefs';

const ICONS: Record<string, IconName> = {
  POST_LIKE: 'heart',
  POST_COMMENT: 'comments',
  FOLLOW: 'plus',
  MESSAGE: 'mail',
  MEMBERSHIP: 'diamond',
  SYSTEM: 'bell',
};

export function Notifications() {
  const { t, locale } = usePrefs();
  const [items, setItems] = useState<NotificationView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    void api
      .notifications()
      .then(setItems)
      .catch((err: unknown) => setError(errorMessage(err)))
      .finally(() => setLoading(false));
  }, []);

  async function markAll() {
    await api.markAllNotificationsRead().catch(() => undefined);
    setItems((current) =>
      current.map((item) => ({ ...item, readAt: item.readAt ?? new Date().toISOString() })),
    );
  }

  async function open(item: NotificationView) {
    if (!item.readAt) {
      await api.markNotificationRead(item.id).catch(() => undefined);
      setItems((current) =>
        current.map((row) =>
          row.id === item.id ? { ...row, readAt: new Date().toISOString() } : row,
        ),
      );
    }
  }

  if (loading) return <Spinner />;

  const unread = items.filter((item) => !item.readAt).length;

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <p className="eyebrow">{t('notificationsEyebrow')}</p>
          <h1 className="mt-1 font-display text-2xl font-semibold text-ink-900">
            {t('notificationsTitle')}
          </h1>
        </div>
        {unread > 0 && (
          <button onClick={() => void markAll()} className="btn-quiet px-3 py-1.5 text-xs">
            {t('markAllRead')} ({unread})
          </button>
        )}
      </div>

      {error && <p className="text-sm text-coral-400">{error}</p>}

      {items.length === 0 ? (
        <EmptyState title={t('notificationsEmpty')} hint={t('notificationsEmptyHint')} />
      ) : (
        <div className="card divide-y divide-ink-200">
          {items.map((item) => {
            const title = notificationTitle(locale, item);
            const text = notificationBody(locale, item);
            const body = (
              <div className="flex items-start gap-3 px-4 py-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-ink-200 text-ink-600">
                  <Icon name={ICONS[item.type] ?? 'bell'} size={16} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className={`text-sm ${item.readAt ? 'text-ink-700' : 'font-semibold text-ink-900'}`}>
                    {title}
                  </p>
                  {text && <p className="mt-0.5 truncate text-[12px] text-ink-500">{text}</p>}
                  <p className="mt-0.5 text-[10px] text-ink-400">{formatWhen(item.createdAt)}</p>
                </div>
                {!item.readAt && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-coral-500" />}
              </div>
            );

            return item.href ? (
              <Link
                key={item.id}
                to={item.href}
                onClick={() => void open(item)}
                className="block transition hover:bg-ink-200/50"
              >
                {body}
              </Link>
            ) : (
              <button key={item.id} onClick={() => void open(item)} className="block w-full text-left">
                {body}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

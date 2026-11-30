import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  NOTIFICATION_CATEGORIES,
  notificationBody,
  notificationCategoryLabel,
  notificationTitle,
  type NotificationCategory,
  type NotificationView,
} from '@qisso/shared';
import { Icon, type IconName } from '../components/Icon';
import { EmptyState, Spinner } from '../components/UI';
import { api, errorMessage } from '../lib/api';
import { notifyInboxChanged } from '../lib/notifications';
import { formatWhen } from '../lib/time';
import { usePrefs } from '../lib/prefs';

const ICONS: Record<string, IconName> = {
  STORY_LIKE: 'heart',
  POST_LIKE: 'heart',
  STORY_COMMENT: 'comments',
  POST_COMMENT: 'comments',
  COMMENT_REPLY: 'comments',
  FOLLOW: 'plus',
  MESSAGE: 'mail',
  CALL: 'phone',
  NEW_CHAPTER: 'book',
  STORY_UPDATE: 'book',
  PREMIUM_UNLOCK: 'diamond',
  PAYMENT: 'coin',
  PAYOUT: 'coin',
  MEMBERSHIP: 'diamond',
  ADMIN_ANNOUNCEMENT: 'megaphone',
  SYSTEM: 'bell',
};

type Filter = NotificationCategory | 'all';

export function Notifications() {
  const { t, locale } = usePrefs();
  const [items, setItems] = useState<NotificationView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [unreadOnly, setUnreadOnly] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    void api
      .notifications({
        ...(filter === 'all' ? {} : { category: filter }),
        ...(unreadOnly ? { unreadOnly: true } : {}),
      })
      .then(setItems)
      .catch((err: unknown) => setError(errorMessage(err)))
      .finally(() => setLoading(false));
  }, [filter, unreadOnly]);

  useEffect(load, [load]);

  async function markAll() {
    await api.markAllNotificationsRead().catch(() => undefined);
    setItems((current) =>
      current.map((item) => ({ ...item, readAt: item.readAt ?? new Date().toISOString() })),
    );
    notifyInboxChanged();
  }

  async function clearRead() {
    await api.clearReadNotifications().catch(() => undefined);
    setItems((current) => current.filter((item) => !item.readAt));
    notifyInboxChanged();
  }

  async function open(item: NotificationView) {
    if (!item.readAt) {
      await api.markNotificationRead(item.id).catch(() => undefined);
      setItems((current) =>
        current.map((row) =>
          row.id === item.id ? { ...row, readAt: new Date().toISOString() } : row,
        ),
      );
      notifyInboxChanged();
    }
  }

  const unread = items.filter((item) => !item.readAt).length;

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="eyebrow">{t('notificationsEyebrow')}</p>
          <h1 className="mt-1 font-display text-2xl font-semibold text-ink-900">
            {t('notificationsTitle')}
          </h1>
        </div>
        <Link to="/notifications/settings" className="btn-quiet px-3 py-1.5 text-xs">
          <Icon name="settings" size={14} /> {t('notifPrefsTitle')}
        </Link>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <Chip active={filter === 'all'} onClick={() => setFilter('all')}>
          {t('notifFilterAll')}
        </Chip>
        {NOTIFICATION_CATEGORIES.map((category) => (
          <Chip
            key={category}
            active={filter === category}
            onClick={() => setFilter(category)}
          >
            {notificationCategoryLabel(locale, category)}
          </Chip>
        ))}
      </div>

      <div className="flex items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-xs text-ink-600">
          <input
            type="checkbox"
            checked={unreadOnly}
            onChange={(event) => setUnreadOnly(event.target.checked)}
            className="h-4 w-4 accent-coral-500"
          />
          {t('notifFilterUnread')}
        </label>
        <div className="flex items-center gap-2">
          {unread > 0 && (
            <button onClick={() => void markAll()} className="btn-quiet px-3 py-1.5 text-xs">
              {t('markAllRead')} ({unread})
            </button>
          )}
          <button onClick={() => void clearRead()} className="btn-quiet px-3 py-1.5 text-xs">
            {t('notifClearRead')}
          </button>
        </div>
      </div>

      {error && <p className="text-sm text-coral-400">{error}</p>}

      {loading ? (
        <Spinner />
      ) : items.length === 0 ? (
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
                  <p
                    className={`text-sm ${item.readAt ? 'text-ink-700' : 'font-semibold text-ink-900'}`}
                  >
                    {title}
                  </p>
                  {text && <p className="mt-0.5 truncate text-[12px] text-ink-500">{text}</p>}
                  <p className="mt-0.5 text-[10px] text-ink-400">
                    {notificationCategoryLabel(locale, item.category)} ·{' '}
                    {formatWhen(item.createdAt)}
                  </p>
                </div>
                {!item.readAt && (
                  <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-coral-500" />
                )}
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
              <button
                key={item.id}
                onClick={() => void open(item)}
                className="block w-full text-left"
              >
                {body}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={`rounded-full border px-3 py-1 text-[11px] transition ${
        active
          ? 'border-coral-500 bg-coral-500 text-white'
          : 'border-ink-200 text-ink-600 hover:border-ink-300'
      }`}
    >
      {children}
    </button>
  );
}

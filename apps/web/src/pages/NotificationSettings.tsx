import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  NOTIFICATION_CATEGORIES,
  notificationCategoryLabel,
  type NotificationCategory,
  type NotificationPreferenceView,
} from '@qisso/shared';
import { Spinner } from '../components/UI';
import { api, errorMessage } from '../lib/api';
import {
  requestWebNotificationPermission,
  setWebNotificationsEnabled,
  webNotificationPermission,
  webNotificationsEnabled,
  webNotificationsSupported,
} from '../lib/notifications';
import { usePrefs } from '../lib/prefs';

type Switch = { inApp: boolean; push: boolean };

export function NotificationSettings() {
  const { t, locale } = usePrefs();
  const [prefs, setPrefs] = useState<NotificationPreferenceView | null>(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [browserOn, setBrowserOn] = useState(webNotificationsEnabled());
  const [permission, setPermission] = useState(webNotificationPermission());

  useEffect(() => {
    void api
      .notificationPreferences()
      .then(setPrefs)
      .catch((err: unknown) => setError(errorMessage(err)));
  }, []);

  async function save(input: Parameters<typeof api.updateNotificationPreferences>[0]) {
    setSaved(false);
    try {
      const next = await api.updateNotificationPreferences(input);
      setPrefs(next);
      setSaved(true);
      setError('');
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  function toggle(category: NotificationCategory, channel: keyof Switch) {
    if (!prefs) return;
    const current = prefs.categories[category];
    void save({
      categories: { [category]: { ...current, [channel]: !current[channel] } },
    });
  }

  async function toggleBrowser(on: boolean) {
    setBrowserOn(on);
    setWebNotificationsEnabled(on);
    if (!on) return;
    // The prompt is only allowed while the click is still "live".
    const result = await requestWebNotificationPermission();
    setPermission(result);
  }

  if (!prefs) return <Spinner />;

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div>
        <p className="eyebrow">{t('notificationsEyebrow')}</p>
        <h1 className="mt-1 font-display text-2xl font-semibold text-ink-900">
          {t('notifPrefsTitle')}
        </h1>
        <p className="mt-1 text-sm text-ink-600">{t('notifPrefsHint')}</p>
      </div>

      {error && <p className="text-sm text-coral-400">{error}</p>}
      {saved && <p className="text-sm text-leaf-600">{t('notifPrefsSaved')}</p>}

      <div className="card divide-y divide-ink-200">
        <Row
          title={t('notifPrefsPushMaster')}
          hint={t('notifPrefsPushMasterHint')}
          checked={prefs.pushEnabled}
          onChange={(value) => void save({ pushEnabled: value })}
        />
        <Row
          title={t('notifPrefsEmail')}
          hint={t('notifPrefsEmailHint')}
          checked={prefs.emailEnabled}
          onChange={(value) => void save({ emailEnabled: value })}
        />
        {webNotificationsSupported() && (
          <Row
            title={t('notifPrefsBrowser')}
            hint={
              permission === 'denied' ? t('notifPrefsBrowserBlocked') : t('notifPrefsBrowserHint')
            }
            checked={browserOn && permission !== 'denied'}
            disabled={permission === 'denied'}
            onChange={(value) => void toggleBrowser(value)}
          />
        )}
      </div>

      <div className="card overflow-hidden">
        <div className="grid grid-cols-[1fr_auto_auto] items-center gap-3 border-b border-ink-200 px-4 py-2 text-[11px] uppercase tracking-wide text-ink-500">
          <span />
          <span>{t('notifPrefsInApp')}</span>
          <span>{t('notifPrefsPush')}</span>
        </div>
        {NOTIFICATION_CATEGORIES.map((category) => {
          const row = prefs.categories[category];
          return (
            <div
              key={category}
              className="grid grid-cols-[1fr_auto_auto] items-center gap-3 border-b border-ink-200 px-4 py-2.5 last:border-0"
            >
              <span className="text-sm text-ink-800">
                {notificationCategoryLabel(locale, category)}
              </span>
              <SwitchBox
                checked={row.inApp}
                label={t('notifPrefsInApp')}
                onChange={() => toggle(category, 'inApp')}
              />
              <SwitchBox
                checked={row.push && prefs.pushEnabled}
                label={t('notifPrefsPush')}
                disabled={!prefs.pushEnabled}
                onChange={() => toggle(category, 'push')}
              />
            </div>
          );
        })}
      </div>

      <Link to="/notifications" className="btn-quiet inline-flex px-3 py-1.5 text-xs">
        {t('notificationsTitle')}
      </Link>
    </div>
  );
}

function Row({
  title,
  hint,
  checked,
  disabled,
  onChange,
}: {
  title: string;
  hint: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex items-start justify-between gap-4 px-4 py-3">
      <span className="min-w-0">
        <span className="block text-sm text-ink-900">{title}</span>
        <span className="mt-0.5 block text-[11px] text-ink-500">{hint}</span>
      </span>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-1 h-4 w-4 shrink-0 accent-coral-500 disabled:opacity-40"
      />
    </label>
  );
}

function SwitchBox({
  checked,
  label,
  disabled,
  onChange,
}: {
  checked: boolean;
  label: string;
  disabled?: boolean;
  onChange: () => void;
}) {
  return (
    <input
      type="checkbox"
      aria-label={label}
      checked={checked}
      disabled={disabled}
      onChange={onChange}
      className="h-4 w-4 accent-coral-500 disabled:opacity-40"
    />
  );
}

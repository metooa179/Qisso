import { useCallback, useEffect, useState } from 'react';
import { notificationBody, notificationTitle } from '@qisso/shared';
import { api } from './api';
import { useAuth } from './auth';
import { usePrefs } from './prefs';
import { useRealtime } from './realtime';

/** The switch lives in localStorage: a browser permission is per-origin, not per-account. */
const ENABLED_KEY = 'qisso.webNotifications';

declare global {
  interface Window {
    qissoDesktop?: { setBadge?: (count: number) => Promise<number> };
  }
}

/** Electron draws the dock badge itself; the browser has no such surface. */
function mirrorBadge(count: number): void {
  void window.qissoDesktop?.setBadge?.(count);
}

export function webNotificationsSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function webNotificationsEnabled(): boolean {
  if (!webNotificationsSupported()) return false;
  // Chrome only allows prompting from a gesture, so the default is "on" and the
  // permission request is fired from the settings switch instead.
  return localStorage.getItem(ENABLED_KEY) !== 'off';
}

export function setWebNotificationsEnabled(enabled: boolean): void {
  localStorage.setItem(ENABLED_KEY, enabled ? 'on' : 'off');
}

export function webNotificationPermission(): NotificationPermission | 'unsupported' {
  return webNotificationsSupported() ? Notification.permission : 'unsupported';
}

/** Must be called from a click: browsers reject a prompt without a gesture. */
export async function requestWebNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (!webNotificationsSupported()) return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  return Notification.requestPermission();
}

function showWebNotification(input: { title: string; body: string; href?: string | null }): void {
  if (!webNotificationsEnabled() || webNotificationPermission() !== 'granted') return;
  // A visible tab already has the bell; a second toast over it is noise.
  if (document.visibilityState === 'visible') return;
  const note = new Notification(input.title, {
    body: input.body,
    icon: '/icon-192.png',
    tag: input.href ?? 'qisso',
  });
  note.onclick = () => {
    window.focus();
    if (input.href) window.location.assign(input.href);
    note.close();
  };
}

interface NotificationCenterValue {
  unread: number;
  refresh: () => void;
}

/**
 * The bell's number plus the desktop toast. One place listens to the socket so a
 * page that marks something read only has to dispatch `qisso:notifications-changed`.
 */
export function useNotificationCenter(): NotificationCenterValue {
  const { user } = useAuth();
  const { locale } = usePrefs();
  const realtime = useRealtime();
  const [unread, setUnread] = useState(0);

  const refresh = useCallback(() => {
    if (!user) {
      setUnread(0);
      mirrorBadge(0);
      return;
    }
    void api
      .notificationSummary()
      .then((summary) => {
        setUnread(summary.unread);
        mirrorBadge(summary.unread);
      })
      .catch(() => undefined);
  }, [user]);

  useEffect(() => {
    refresh();
    function onChange() {
      refresh();
    }
    window.addEventListener('qisso:notifications-changed', onChange);
    return () => window.removeEventListener('qisso:notifications-changed', onChange);
  }, [refresh]);

  useEffect(() => {
    // A reconnect can drop a frame; the badge re-reads the count on `ready` so a
    // missed notification never leaves a stale number on screen.
    const offReady = realtime.on('ready', refresh);
    const offNew = realtime.on('notification.new', () => {
      refresh();
      void api
        .notifications()
        .then((items) => {
          const latest = items[0];
          if (!latest) return;
          showWebNotification({
            title: notificationTitle(locale, latest),
            body: notificationBody(locale, latest) ?? '',
            href: latest.href,
          });
        })
        .catch(() => undefined);
    });
    return () => {
      offReady();
      offNew();
    };
  }, [realtime, refresh, locale]);

  return { unread, refresh };
}

/** Called after read / read-all / delete so every mounted bell catches up. */
export function notifyInboxChanged(): void {
  window.dispatchEvent(new Event('qisso:notifications-changed'));
}

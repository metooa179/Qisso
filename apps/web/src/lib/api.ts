import { QissoClient, errorText } from '@qisso/shared';
import { uiLocale } from './format';

export const TOKEN_KEY = 'qisso.token';
export const REFRESH_KEY = 'qisso.refresh';
const DEVICE_KEY = 'qisso.device';

/**
 * One id per browser, kept for the life of the install: the account's device list
 * shows one entry per browser rather than one per sign-in.
 */
function deviceId(): string {
  const stored = localStorage.getItem(DEVICE_KEY);
  if (stored) return stored;
  const id = globalThis.crypto?.randomUUID?.() ?? `web-${Date.now()}-${Math.random()}`;
  localStorage.setItem(DEVICE_KEY, id);
  return id;
}

/** "Chrome on macOS" reads better in the device list than a raw user agent. */
function deviceName(): string {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\//.test(ua)
      ? 'Opera'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Firefox\//.test(ua)
          ? 'Firefox'
          : /Safari\//.test(ua)
            ? 'Safari'
            : 'Browser';
  const os = /Android/.test(ua)
    ? 'Android'
    : /iPhone|iPad|iPod/.test(ua)
      ? 'iOS'
      : /Mac OS X/.test(ua)
        ? 'macOS'
        : /Windows/.test(ua)
          ? 'Windows'
          : /Linux/.test(ua)
            ? 'Linux'
            : 'Web';
  return `${browser} · ${os}`;
}

const baseUrl = (import.meta.env.VITE_API_URL as string | undefined) ?? '/api';

type SessionExpiredListener = () => void;
const listeners = new Set<SessionExpiredListener>();

/** Notified when the server rejects the stored token; returns an unsubscribe. */
export function onSessionExpired(listener: SessionExpiredListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const api = new QissoClient({
  baseUrl,
  getToken: () => localStorage.getItem(TOKEN_KEY),
  getRefreshToken: () => localStorage.getItem(REFRESH_KEY),
  // A rotation hands back a new refresh token and kills the old one, so it has to
  // be stored the moment it arrives.
  onSession: (session) => {
    localStorage.setItem(TOKEN_KEY, session.token);
    if (session.refreshToken) localStorage.setItem(REFRESH_KEY, session.refreshToken);
  },
  device: { id: deviceId(), name: deviceName() },
  // A dead token is dropped the moment any request sees it, so the shell cannot keep
  // pretending a session exists while every call 401s.
  onUnauthorized: () => {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(REFRESH_KEY);
    for (const listener of listeners) listener();
  },
});

/** The API sends a code, never a sentence: the reader picks the language. */
export function errorMessage(error: unknown): string {
  return errorText(uiLocale(), error);
}

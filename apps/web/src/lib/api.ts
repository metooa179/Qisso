import { QissoClient, t } from '@qisso/shared';
import { uiLocale } from './format';

export const TOKEN_KEY = 'qisso.token';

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
  // A dead token is dropped the moment any request sees it, so the shell cannot keep
  // pretending a session exists while every call 401s.
  onUnauthorized: () => {
    localStorage.removeItem(TOKEN_KEY);
    for (const listener of listeners) listener();
  },
});

export function errorMessage(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error) {
    return String((error as { message: unknown }).message);
  }
  return t(uiLocale(), 'genericError');
}

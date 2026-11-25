import { QissoClient } from '@qisso/shared';

export const TOKEN_KEY = 'qisso.token';

const baseUrl = (import.meta.env.VITE_API_URL as string | undefined) ?? '/api';

export const api = new QissoClient({
  baseUrl,
  getToken: () => localStorage.getItem(TOKEN_KEY),
});

export function errorMessage(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error) {
    return String((error as { message: unknown }).message);
  }
  return 'कुछ गड़बड़ हो गई';
}

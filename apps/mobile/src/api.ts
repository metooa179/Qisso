import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { QissoClient, errorText } from '@qisso/shared';
import { uiLocale } from './format';

const TOKEN_KEY = 'qisso.token';
const fallbackBaseUrl = Platform.select({
  android: 'http://10.0.2.2:4000',
  default: 'http://localhost:4000',
});

const extra = (Constants.expoConfig?.extra ?? {}) as { apiUrl?: string };
// Prebuild/bare release builds ship no embedded expo config, so the URL has to be
// inlined at bundle time through EXPO_PUBLIC_API_URL.
export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? extra.apiUrl ?? fallbackBaseUrl;

// A release that still points at a laptop (or the Android emulator loopback) will
// boot into a dead app; say so loudly instead of failing on every request.
if (typeof __DEV__ !== 'undefined' && !__DEV__ && /localhost|127\.0\.0\.1|10\.0\.2\.2/.test(API_URL)) {
  console.warn(`[qisso] API_URL points at a dev host in a release build: ${API_URL}`);
}

let cachedToken: string | null = null;

export const tokenStore = {
  get(): string | null {
    return cachedToken;
  },
  async load(): Promise<string | null> {
    if (Platform.OS === 'web') {
      cachedToken = globalThis.localStorage?.getItem(TOKEN_KEY) ?? null;
    } else {
      cachedToken = await SecureStore.getItemAsync(TOKEN_KEY);
    }
    return cachedToken;
  },
  async set(token: string | null): Promise<void> {
    cachedToken = token;
    if (Platform.OS === 'web') {
      if (token) globalThis.localStorage?.setItem(TOKEN_KEY, token);
      else globalThis.localStorage?.removeItem(TOKEN_KEY);
      return;
    }
    if (token) await SecureStore.setItemAsync(TOKEN_KEY, token);
    else await SecureStore.deleteItemAsync(TOKEN_KEY);
  },
};

export const api = new QissoClient({ baseUrl: API_URL, getToken: () => tokenStore.get() });

/** The API sends a code, never a sentence: the reader picks the language. */
export function errorMessage(error: unknown): string {
  return errorText(uiLocale(), error);
}

import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { QissoClient, errorText } from '@qisso/shared';
import { uiLocale } from './format';

const TOKEN_KEY = 'qisso.token';
const REFRESH_KEY = 'qisso.refresh';
const DEVICE_KEY = 'qisso.device';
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
let cachedRefresh: string | null = null;

/** One read/write pair per key, so web preview and the native apps behave the same. */
async function readKey(key: string): Promise<string | null> {
  if (Platform.OS === 'web') return globalThis.localStorage?.getItem(key) ?? null;
  return SecureStore.getItemAsync(key);
}

async function writeKey(key: string, value: string | null): Promise<void> {
  if (Platform.OS === 'web') {
    if (value) globalThis.localStorage?.setItem(key, value);
    else globalThis.localStorage?.removeItem(key);
    return;
  }
  if (value) await SecureStore.setItemAsync(key, value);
  else await SecureStore.deleteItemAsync(key);
}

export const tokenStore = {
  get(): string | null {
    return cachedToken;
  },
  getRefresh(): string | null {
    return cachedRefresh;
  },
  async load(): Promise<string | null> {
    [cachedToken, cachedRefresh] = await Promise.all([
      readKey(TOKEN_KEY),
      readKey(REFRESH_KEY),
    ]);
    return cachedToken;
  },
  async set(token: string | null): Promise<void> {
    cachedToken = token;
    await writeKey(TOKEN_KEY, token);
  },
  async setRefresh(token: string | null): Promise<void> {
    cachedRefresh = token;
    await writeKey(REFRESH_KEY, token);
  },
  async setSession(session: { token: string; refreshToken?: string }): Promise<void> {
    await this.set(session.token);
    if (session.refreshToken) await this.setRefresh(session.refreshToken);
  },
  async clear(): Promise<void> {
    await this.set(null);
    await this.setRefresh(null);
  },
};

/** A stable per-install id, so the account's device list shows one row per phone. */
async function deviceId(): Promise<string> {
  const stored = await readKey(DEVICE_KEY);
  if (stored) return stored;
  const id = `mobile-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  await writeKey(DEVICE_KEY, id);
  return id;
}

const deviceLabel =
  Platform.OS === 'ios' ? 'Qisso iOS' : Platform.OS === 'android' ? 'Qisso Android' : 'Qisso Web';

let currentDeviceId = 'mobile';

export const api = new QissoClient({
  baseUrl: API_URL,
  getToken: () => tokenStore.get(),
  getRefreshToken: () => tokenStore.getRefresh(),
  // The rotated token replaces the old one immediately; losing it means a sign-in.
  onSession: (session) => tokenStore.setSession(session),
  device: () => ({ id: currentDeviceId, name: deviceLabel }),
});

// Secure storage is async, so the id is read once at boot and cached in memory.
export const deviceReady = deviceId().then((id) => {
  currentDeviceId = id;
  return id;
});

/** The API sends a code, never a sentence: the reader picks the language. */
export function errorMessage(error: unknown): string {
  return errorText(uiLocale(), error);
}

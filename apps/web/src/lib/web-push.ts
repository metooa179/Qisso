import { api } from './api';

const STORAGE_KEY = 'qisso.push.endpoint';

/**
 * Web Push (PRD §42). The browser keeps the private half of the subscription; the
 * server only ever sees the endpoint and the two public keys it needs to encrypt.
 */
export function webPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

function decodeBase64Url(value: string): ArrayBuffer {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(padded.padEnd(Math.ceil(padded.length / 4) * 4, '='));
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes.buffer;
}

function encodeBase64Url(buffer: ArrayBuffer | null): string {
  if (!buffer) return '';
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function registration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration('/push-sw.js');
  if (existing) return existing;
  return navigator.serviceWorker.register('/push-sw.js', { scope: '/' });
}

export async function enableWebPush(): Promise<boolean> {
  if (!webPushSupported()) return false;

  const { webPushPublicKey } = await api.pushConfig();
  if (!webPushPublicKey) return false;

  const permission =
    Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (permission !== 'granted') return false;

  const worker = await navigator.serviceWorker.ready;
  const subscription =
    (await worker.pushManager.getSubscription()) ??
    (await worker.pushManager.subscribe({
      // Chrome refuses a subscription without this, and silently re-subscribes without it.
      userVisibleOnly: true,
      applicationServerKey: decodeBase64Url(webPushPublicKey),
    }));

  await api.registerPushToken({
    token: subscription.endpoint,
    platform: 'web',
    p256dh: encodeBase64Url(subscription.getKey('p256dh')),
    auth: encodeBase64Url(subscription.getKey('auth')),
  });
  localStorage.setItem(STORAGE_KEY, subscription.endpoint);
  return true;
}

export async function disableWebPush(): Promise<void> {
  if (!webPushSupported()) return;
  const worker = await navigator.serviceWorker.getRegistration('/push-sw.js');
  const subscription = await worker?.pushManager.getSubscription();
  if (subscription) {
    await api.removePushToken(subscription.endpoint).catch(() => undefined);
    await subscription.unsubscribe().catch(() => undefined);
  }
  localStorage.removeItem(STORAGE_KEY);
}

export function webPushEndpoint(): string | null {
  return localStorage.getItem(STORAGE_KEY);
}

/** The stored endpoint may have been unsubscribed from the browser's own settings. */
export async function webPushActive(): Promise<boolean> {
  if (!webPushSupported() || !webPushEndpoint()) return false;
  const worker = await navigator.serviceWorker.getRegistration('/push-sw.js');
  return Boolean(await worker?.pushManager.getSubscription());
}

export { registration as webPushRegistration };

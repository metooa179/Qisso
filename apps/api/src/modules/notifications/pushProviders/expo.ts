import { config } from '../../../config.js';
import { describeError, type PushMessage, type PushOutcome, type PushSender, type PushTarget } from './types.js';

const EXPO_ENDPOINT = 'https://exp.host/--/api/v2/push/send';

export interface ExpoOptions {
  endpoint?: string;
  accessToken?: string;
}

/**
 * Expo relay. It is not one of the PRD's three rails, but a development build or
 * a device that only ever registered an Expo token still has to receive its
 * notifications, so it stays as the fallback for `ExponentPushToken[…]` rows.
 */
export function createExpoSender(options: ExpoOptions = {}): PushSender {
  const endpoint = options.endpoint ?? EXPO_ENDPOINT;
  const accessToken = options.accessToken ?? config.push.expoAccessToken;

  return {
    name: 'EXPO',
    configured: () => true,
    async send(target: PushTarget, message: PushMessage): Promise<PushOutcome> {
      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (accessToken) headers.Authorization = `Bearer ${accessToken}`;

        const response = await fetch(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            to: target.token,
            title: message.title,
            body: message.body,
            data: {
              ...message.data,
              ...(message.category ? { category: message.category } : {}),
              ...(message.notificationId ? { notificationId: message.notificationId } : {}),
              ...(message.url ? { url: message.url } : {}),
            },
            sound: 'default',
          }),
        });

        if (!response.ok) {
          const text = await response.text().catch(() => '');
          return {
            ok: false,
            statusCode: response.status,
            error: text.slice(0, 300) || `expo_${response.status}`,
            retryable: response.status === 429 || response.status >= 500,
          };
        }

        const payload = (await response.json().catch(() => ({}))) as {
          data?: { status?: string; message?: string; details?: { error?: string } };
        };
        const ticket = payload.data;
        if (ticket?.status === 'error') {
          const reason = ticket.details?.error ?? ticket.message ?? 'expo_error';
          return {
            ok: false,
            statusCode: response.status,
            error: reason.slice(0, 300),
            invalid: reason === 'DeviceNotRegistered' || reason === 'InvalidCredentials',
            retryable: reason === 'MessageRateExceeded',
          };
        }
        return { ok: true, statusCode: response.status };
      } catch (error) {
        return { ok: false, error: describeError(error), retryable: true };
      }
    },
  };
}

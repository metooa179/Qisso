import { createSign } from 'node:crypto';
import { config } from '../../../config.js';
import { describeError, looksInvalid, type PushMessage, type PushOutcome, type PushSender, type PushTarget } from './types.js';

interface ServiceAccount {
  client_email: string;
  private_key: string;
  project_id?: string;
}

export interface FcmOptions {
  projectId?: string;
  serviceAccountJson?: string;
  endpoint?: string;
  tokenUrl?: string;
}

const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

/**
 * FCM HTTP v1 (PRD §42, Android). The legacy server key is gone, so every call
 * carries a short-lived OAuth2 access token minted from the service account.
 */
export function createFcmSender(options: FcmOptions = {}): PushSender {
  const projectId = options.projectId ?? config.push.fcm.projectId;
  const rawAccount = options.serviceAccountJson ?? config.push.fcm.serviceAccountJson;
  const endpoint = (options.endpoint ?? config.push.fcm.endpoint).replace(/\/$/, '');
  const tokenUrl = options.tokenUrl ?? config.push.fcm.tokenUrl;

  let account: ServiceAccount | null = null;
  if (rawAccount) {
    try {
      account = JSON.parse(rawAccount) as ServiceAccount;
    } catch {
      account = null;
    }
  }

  let cached: { token: string; expiresAt: number } | null = null;

  async function accessToken(): Promise<string> {
    if (cached && cached.expiresAt > Date.now() + 30_000) return cached.token;
    if (!account) throw new Error('fcm_service_account_missing');

    const issuedAt = Math.floor(Date.now() / 1000);
    const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claims = base64url(
      JSON.stringify({ iss: account.client_email, scope: SCOPE, aud: tokenUrl, iat: issuedAt, exp: issuedAt + 3600 }),
    );
    const signer = createSign('RSA-SHA256');
    signer.update(`${header}.${claims}`);
    const signature = signer.sign(account.private_key).toString('base64url');

    const response = await fetch(tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${header}.${claims}.${signature}`,
      }),
    });
    if (!response.ok) throw new Error(`fcm_token_${response.status}`);

    const payload = (await response.json()) as { access_token?: string; expires_in?: number };
    if (!payload.access_token) throw new Error('fcm_token_missing');
    cached = {
      token: payload.access_token,
      expiresAt: Date.now() + (payload.expires_in ?? 3600) * 1000,
    };
    return cached.token;
  }

  return {
    name: 'FCM',
    configured: () => Boolean(projectId && account),
    async send(target: PushTarget, message: PushMessage): Promise<PushOutcome> {
      try {
        const token = await accessToken();
        const body = {
          message: {
            token: target.token,
            notification: { title: message.title, body: message.body },
            data: Object.fromEntries(
              Object.entries({
                ...message.data,
                ...(message.category ? { category: message.category } : {}),
                ...(message.notificationId ? { notificationId: message.notificationId } : {}),
                ...(message.url ? { url: message.url } : {}),
              }).map(([key, value]) => [key, String(value)]),
            ),
            android: {
              priority: 'high',
              ...(message.category ? { collapse_key: message.category } : {}),
              ...(message.url ? { notification: { click_action: message.url } } : {}),
            },
          },
        };

        const response = await fetch(`${endpoint}/v1/projects/${projectId}/messages:send`, {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify(body),
        });

        if (response.ok) return { ok: true, statusCode: response.status };

        const text = await response.text();
        let detail = text;
        try {
          const parsed = JSON.parse(text) as { error?: { status?: string; message?: string; details?: unknown } };
          detail = `${parsed.error?.status ?? ''} ${parsed.error?.message ?? ''}`.trim() || text;
        } catch {
          /* the provider sometimes answers with plain text */
        }
        return {
          ok: false,
          statusCode: response.status,
          error: detail.slice(0, 300),
          invalid: response.status === 404 || looksInvalid(detail),
          retryable: response.status >= 500 || response.status === 429,
        };
      } catch (error) {
        return { ok: false, error: describeError(error), retryable: true };
      }
    },
  };
}

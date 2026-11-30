import { sign } from 'node:crypto';
import http2 from 'node:http2';
import { config } from '../../../config.js';
import { describeError, looksInvalid, type PushMessage, type PushOutcome, type PushSender, type PushTarget } from './types.js';

export interface ApnsOptions {
  keyId?: string;
  teamId?: string;
  bundleId?: string;
  privateKey?: string;
  endpoint?: string;
}

/**
 * APNs token-based auth (PRD §42, iOS). Apple wants the same ES256 JWT reused
 * for up to an hour and rejects clients that mint one per request, so the token
 * is cached well below that ceiling.
 */
export function createApnsSender(options: ApnsOptions = {}): PushSender {
  const keyId = options.keyId ?? config.push.apns.keyId;
  const teamId = options.teamId ?? config.push.apns.teamId;
  const bundleId = options.bundleId ?? config.push.apns.bundleId;
  const privateKey = options.privateKey ?? config.push.apns.privateKey;
  const endpoint = (options.endpoint ?? config.push.apns.endpoint).replace(/\/$/, '');

  let cached: { token: string; mintedAt: number } | null = null;
  let session: http2.ClientHttp2Session | null = null;

  function providerToken(): string {
    if (cached && Date.now() - cached.mintedAt < 50 * 60_000) return cached.token;
    if (!privateKey || !keyId || !teamId) throw new Error('apns_credentials_missing');
    const header = Buffer.from(JSON.stringify({ alg: 'ES256', kid: keyId })).toString('base64url');
    const claims = Buffer.from(
      JSON.stringify({ iss: teamId, iat: Math.floor(Date.now() / 1000) }),
    ).toString('base64url');
    const signature = sign('sha256', Buffer.from(`${header}.${claims}`), {
      key: privateKey,
      dsaEncoding: 'ieee-p1363',
    }).toString('base64url');
    cached = { token: `${header}.${claims}.${signature}`, mintedAt: Date.now() };
    return cached.token;
  }

  function connection(): http2.ClientHttp2Session {
    if (session && !session.closed && !session.destroyed) return session;
    session = http2.connect(endpoint);
    session.on('error', () => {
      session = null;
    });
    session.on('close', () => {
      session = null;
    });
    return session;
  }

  return {
    name: 'APNS',
    configured: () => Boolean(keyId && teamId && bundleId && privateKey),
    async send(target: PushTarget, message: PushMessage): Promise<PushOutcome> {
      try {
        const payload = JSON.stringify({
          aps: {
            alert: { title: message.title, body: message.body },
            sound: 'default',
            'thread-id': message.category,
          },
          ...message.data,
          ...(message.category ? { category: message.category } : {}),
          ...(message.notificationId ? { notificationId: message.notificationId } : {}),
          ...(message.url ? { url: message.url } : {}),
        });

        return await new Promise<PushOutcome>((resolve) => {
          let settled = false;
          const finish = (outcome: PushOutcome) => {
            if (settled) return;
            settled = true;
            resolve(outcome);
          };

          const request = connection().request({
            ':method': 'POST',
            ':path': `/3/device/${target.token}`,
            'apns-topic': bundleId!,
            'apns-push-type': 'alert',
            'apns-priority': '10',
            'content-type': 'application/json',
            authorization: `bearer ${providerToken()}`,
          });

          let status = 0;
          let body = '';
          request.on('response', (headers) => {
            status = Number(headers[':status'] ?? 0);
          });
          request.setEncoding('utf8');
          request.on('data', (chunk: string) => {
            body += chunk;
          });
          request.on('end', () => {
            if (status === 200) return finish({ ok: true, statusCode: status });
            let reason = body;
            try {
              reason = (JSON.parse(body) as { reason?: string }).reason ?? body;
            } catch {
              /* APNs always answers JSON, but a proxy may not */
            }
            finish({
              ok: false,
              statusCode: status,
              error: reason.slice(0, 300),
              invalid: status === 410 || status === 400 || looksInvalid(reason),
              retryable: status === 429 || status >= 500,
            });
          });
          request.on('error', (error) => finish({ ok: false, error: describeError(error), retryable: true }));
          request.end(payload);
        });
      } catch (error) {
        return { ok: false, error: describeError(error), retryable: true };
      }
    },
  };
}

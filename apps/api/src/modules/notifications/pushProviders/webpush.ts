import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import { config } from '../../../config.js';
import { describeError, type PushMessage, type PushOutcome, type PushSender, type PushTarget } from './types.js';

export interface WebPushOptions {
  publicKey?: string;
  privateKey?: string;
  subject?: string;
  ttl?: number;
}

const RECORD_SIZE = 4096;

function b64urlToBuffer(value: string): Buffer {
  return Buffer.from(value.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

function bufferToB64url(value: Buffer): string {
  return value.toString('base64url');
}

/** VAPID keys arrive either as PEM or as the raw base64url pair the browser hands out. */
function signingKey(privateKey: string): KeyObject {
  if (privateKey.includes('BEGIN')) return createPrivateKey(privateKey);
  const raw = b64urlToBuffer(privateKey);
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(raw);
  const publicKey = ecdh.getPublicKey();
  return createPrivateKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      d: bufferToB64url(raw),
      x: bufferToB64url(publicKey.subarray(1, 33)),
      y: bufferToB64url(publicKey.subarray(33, 65)),
    },
    format: 'jwk',
  });
}

function vapidJwt(audience: string, subject: string, key: KeyObject): string {
  const header = bufferToB64url(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  // Apple and Chrome both refuse a VAPID token older than 24 hours.
  const claims = bufferToB64url(
    Buffer.from(
      JSON.stringify({ aud: audience, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject }),
    ),
  );
  const signature = sign('sha256', Buffer.from(`${header}.${claims}`), {
    key,
    dsaEncoding: 'ieee-p1363',
  }).toString('base64url');
  return `${header}.${claims}.${signature}`;
}

/** RFC 8291 `aes128gcm` body: the browser cannot read a push that is not shaped exactly like this. */
export function encryptWebPushPayload(
  plaintext: Buffer,
  keys: { p256dh: string; auth: string },
): { body: Buffer; asPublic: Buffer; salt: Buffer } {
  const uaPublic = b64urlToBuffer(keys.p256dh);
  const authSecret = b64urlToBuffer(keys.auth);
  if (uaPublic.length !== 65) throw new Error('web_push_p256dh_invalid');

  const ephemeral = createECDH('prime256v1');
  ephemeral.generateKeys();
  const asPublic = ephemeral.getPublicKey();
  const shared = ephemeral.computeSecret(uaPublic);

  const salt = randomBytes(16);
  const prk = Buffer.from(
    hkdfSync(
      'sha256',
      shared,
      authSecret,
      Buffer.concat([Buffer.from('WebPush: info\0', 'utf8'), uaPublic, asPublic]),
      32,
    ),
  );
  const cek = Buffer.from(
    hkdfSync('sha256', prk, salt, Buffer.from('Content-Encoding: aes128gcm\0', 'utf8'), 16),
  );
  const nonce = Buffer.from(
    hkdfSync('sha256', prk, salt, Buffer.from('Content-Encoding: nonce\0', 'utf8'), 12),
  );

  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const ciphertext = Buffer.concat([cipher.update(Buffer.concat([plaintext, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);

  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header.writeUInt8(asPublic.length, 20);

  return { body: Buffer.concat([header, asPublic, ciphertext]), asPublic, salt };
}

/**
 * Web Push (PRD §42, "जहाँ समर्थित होगा"). Browsers hand us an endpoint plus two
 * keys; the payload is encrypted to those keys so no push service in the middle
 * can read the notification.
 */
export function createWebPushSender(options: WebPushOptions = {}): PushSender {
  const publicKey = options.publicKey ?? config.push.web.publicKey;
  const privateKey = options.privateKey ?? config.push.web.privateKey;
  const subject = options.subject ?? config.push.web.subject;
  const ttl = options.ttl ?? config.push.web.ttl;

  let cachedKey: KeyObject | null = null;

  return {
    name: 'WEBPUSH',
    configured: () => Boolean(publicKey && privateKey),
    async send(target: PushTarget, message: PushMessage): Promise<PushOutcome> {
      if (!publicKey || !privateKey) return { ok: false, error: 'web_push_not_configured' };
      if (!target.p256dh || !target.auth) {
        return { ok: false, error: 'web_push_keys_missing', invalid: true };
      }

      try {
        const endpoint = new URL(target.token);
        cachedKey ??= signingKey(privateKey);

        const payload = Buffer.from(
          JSON.stringify({
            title: message.title,
            body: message.body,
            ...(message.url ? { url: message.url } : {}),
            ...(message.category ? { category: message.category } : {}),
            ...(message.notificationId ? { notificationId: message.notificationId } : {}),
            ...(message.data ? { data: message.data } : {}),
          }),
          'utf8',
        );

        const { body } = encryptWebPushPayload(payload, {
          p256dh: target.p256dh,
          auth: target.auth,
        });

        const response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            authorization: `vapid t=${vapidJwt(endpoint.origin, subject, cachedKey)}, k=${publicKey}`,
            'content-encoding': 'aes128gcm',
            'content-type': 'application/octet-stream',
            ttl: String(ttl),
            urgency: 'high',
          },
          body: new Uint8Array(body),
        });

        if (response.ok) return { ok: true, statusCode: response.status };

        const text = await response.text().catch(() => '');
        return {
          ok: false,
          statusCode: response.status,
          error: text.slice(0, 300) || `web_push_${response.status}`,
          invalid: response.status === 404 || response.status === 410,
          retryable: response.status === 429 || response.status >= 500,
        };
      } catch (error) {
        return { ok: false, error: describeError(error), retryable: true };
      }
    },
  };
}

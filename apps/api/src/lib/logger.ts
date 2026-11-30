import { Writable } from 'node:stream';
import pino from 'pino';
import { config } from '../config.js';

/**
 * PRD §37.4. Containers already collect stdout, so that stays the primary sink.
 * When LOG_SHIP_URL is set the same JSON lines are also posted to a collector —
 * Vector, Loki's push API, Logtail, Datadog's HTTP intake — so logs from several
 * nodes land in one place instead of one file per box.
 */

const FLUSH_INTERVAL_MS = 2000;
const MAX_BATCH = 200;
/** Bounded buffer: if the collector is down, logging must not eat memory. */
const MAX_BUFFER = 5000;

export function createLogShipper(url: string, token?: string, intervalMs = FLUSH_INTERVAL_MS): Writable {
  let buffer: string[] = [];
  let timer: NodeJS.Timeout | null = null;
  let flushing = false;

  async function flush(): Promise<void> {
    if (flushing || buffer.length === 0) return;
    flushing = true;
    const batch = buffer.slice(0, MAX_BATCH);
    buffer = buffer.slice(batch.length);

    try {
      await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-ndjson',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: batch.join('\n'),
      });
    } catch {
      // Shipping is best effort; stdout already has the line.
    } finally {
      flushing = false;
    }
  }

  function schedule(): void {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      void flush();
    }, intervalMs);
    timer.unref();
  }

  const stream = new Writable({
    write(chunk: Buffer | string, _encoding, callback) {
      const text = chunk.toString().trimEnd();
      if (text) {
        buffer.push(text);
        if (buffer.length > MAX_BUFFER) buffer = buffer.slice(-MAX_BUFFER);
        schedule();
      }
      callback();
    },
    final(callback) {
      if (timer) clearTimeout(timer);
      void flush().finally(() => callback());
    },
  });

  return stream;
}

/**
 * PRD §50 "error logs kept safely". A log line must never carry a bearer token, a
 * password, an OTP or a TOTP secret, so the usual carriers are redacted before the
 * line leaves the process — including the request headers a client sent.
 */
export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
  'password',
  'newPassword',
  'currentPassword',
  'token',
  'accessToken',
  'refreshToken',
  'otp',
  'code',
  'secret',
  'totpSecret',
  'apiKey',
  'clientSecret',
  'signature',
  '*.password',
  '*.token',
  '*.secret',
  '*.apiKey',
];

function baseOptions() {
  return { level: config.logLevel, redact: { paths: REDACT_PATHS, censor: '[redacted]' } };
}

/**
 * One logger, several destinations. Without LOG_SHIP_URL this is plain stdout,
 * which is what development and the tests use.
 */
export function buildLogger() {
  const level = config.logLevel;
  const shipUrl = config.observability.logShipUrl;

  if (!shipUrl) return pino(baseOptions());

  return pino(
    baseOptions(),
    pino.multistream([
      { level, stream: process.stdout },
      { level, stream: createLogShipper(shipUrl, config.observability.logShipToken) },
    ]),
  );
}

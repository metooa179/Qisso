import { config } from '../config.js';

interface Dsn {
  endpoint: string;
  key: string;
}

function parseDsn(dsn: string): Dsn | null {
  try {
    const url = new URL(dsn);
    const projectId = url.pathname.replace(/^\//, '');
    if (!url.username || !projectId) return null;
    return {
      key: url.username,
      endpoint: `https://${url.host}/api/${projectId}/store/`,
    };
  } catch {
    return null;
  }
}

/**
 * Minimal Sentry client: posts an event to the store endpoint. Enough to get
 * stack traces out of production without pulling the SDK into every process.
 */
export async function captureError(
  error: unknown,
  context: Record<string, unknown> = {},
): Promise<void> {
  const dsn = config.observability.sentryDsn;
  const normalised = error instanceof Error ? error : new Error(String(error));
  if (config.isTest) return;

  console.error(JSON.stringify({ level: 'error', message: normalised.message, ...context }));

  if (!dsn) return;
  const parsed = parseDsn(dsn);
  if (!parsed) return;

  try {
    await fetch(parsed.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${parsed.key}, sentry_client=qisso-api/1.0`,
      },
      body: JSON.stringify({
        event_id: crypto.randomUUID().replace(/-/g, ''),
        timestamp: new Date().toISOString(),
        platform: 'node',
        level: 'error',
        environment: config.nodeEnv,
        message: normalised.message,
        exception: {
          values: [{ type: normalised.name, value: normalised.message, stacktrace: { frames: [] } }],
        },
        extra: context,
      }),
    });
  } catch {
    // Losing an alert must never take down the request that raised it.
  }
}

/** Money-path failures (payout rejected, payment mismatch) also ping the ops channel. */
export async function alert(title: string, detail: Record<string, unknown>): Promise<void> {
  const url = config.observability.alertWebhookUrl;
  if (!url) return;
  try {
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: `**${title}**\n${JSON.stringify(detail, null, 2)}` }),
    });
  } catch {
    // Same rule: alerting is best-effort.
  }
}

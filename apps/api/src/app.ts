import Fastify, {
  type FastifyBaseLogger,
  type FastifyError,
  type FastifyInstance,
  type FastifyRequest,
} from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { config } from './config.js';
import {
  buildOpenApiDocument,
  collectRoutes,
  docsHtml,
  type OpenApiDocument,
} from './lib/openapi.js';
import { modules } from './modules/registry.js';
import { registerAuth } from './lib/auth.js';
import { AppError } from './lib/errors.js';
import { prisma } from './lib/db.js';
import { captureError } from './lib/observability.js';
import { increment, observe, render as renderMetrics } from './lib/metrics.js';
import { CANONICAL_PREFIX, markVersion, stripVersion, versionOf } from './lib/versioning.js';
import { buildLogger } from './lib/logger.js';
import { realtime } from './lib/realtime.js';
import { isTransientDbError } from './lib/retry.js';
import { registerSecurity } from './lib/security.js';
import { registerPlatformGuard } from './lib/platformGuard.js';
import { recordSecurityEvent } from './lib/securityEvents.js';

export interface BuildOptions {
  logger?: boolean;
  /** Overrides the per-IP budget so tests can exercise the limiter. */
  rateLimitMax?: number;
}

const SERVICE_VERSION = '0.1.0';

export async function buildApp(options: BuildOptions = {}): Promise<FastifyInstance> {
  // PRD §37.4: stdout plus an optional collector, built once in lib/logger.
  const loggingOff = options.logger === false || config.logLevel === 'silent';
  const app = Fastify({
    // Fastify refuses both keys at once, so exactly one is passed.
    ...(loggingOff
      ? { logger: false as const }
      : { loggerInstance: buildLogger() as unknown as FastifyBaseLogger }),
    trustProxy: true,
    bodyLimit: 2 * 1024 * 1024,
    /**
     * PRD §50: every response carries an id, and every error repeats it, so a
     * reader who reports "it failed" can be matched to one log line.
     */
    genReqId: (req) => {
      const incoming = req.headers['x-request-id'];
      if (typeof incoming === 'string' && incoming.length > 0 && incoming.length <= 64) {
        return incoming;
      }
      return `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    },
    /**
     * PRD §37.2 API versioning. `/v1/stories` and `/stories` reach the same route:
     * the rewrite keeps one handler per endpoint while giving clients a stable
     * prefix to pin, so a future `/v2` can diverge without breaking shipped apps.
     */
    rewriteUrl: (req) => {
      const stripped = stripVersion(req.url ?? '/');
      if (stripped === null) return req.url ?? '/';
      markVersion(req);
      return stripped;
    },
  });

  // Captured before the first route is declared: the document, the docs page and
  // the contract test all read this list instead of a hand-kept copy.
  const apiRoutes = collectRoutes(app);
  app.decorate('apiRoutes', apiRoutes);

  app.setErrorHandler((error: FastifyError, req, reply) => {
    if (error instanceof AppError) {
      const details = (error as AppError & { payload?: Record<string, unknown> }).payload;
      reply.code(error.status).send({
        error: {
          code: error.code,
          message: error.message,
          requestId: req.id,
          ...(details ? { details } : {}),
        },
      });
      return;
    }
    if (error.validation) {
      reply.code(400).send({
        error: { code: 'validation_failed', message: error.message, requestId: req.id },
      });
      return;
    }
    // Plugins (rate limit, body parser) throw with their own 4xx status; keep it
    // instead of reporting every client mistake as a server failure.
    const status = typeof error.statusCode === 'number' ? error.statusCode : 0;
    if (status >= 400 && status < 500) {
      const details = (error as FastifyError & { payload?: Record<string, unknown> }).payload;
      reply.code(status).send({
        error: {
          code: status === 429 ? 'rate_limited' : (error.code ?? 'bad_request'),
          message: error.message,
          requestId: req.id,
          ...(details ? { details } : {}),
        },
      });
      return;
    }
    // 426 and 503 from the platform guard carry the same shape.
    if (status === 426 || status === 503) {
      const details = (error as FastifyError & { payload?: Record<string, unknown> }).payload;
      reply.code(status).send({
        error: {
          code: error.code ?? (status === 426 ? 'app_update_required' : 'service_unavailable'),
          message: error.message,
          requestId: req.id,
          ...(details ? { details } : {}),
        },
      });
      return;
    }
    // A lock/tx timeout is not a server fault: tell the client to retry instead of
    // dressing contention up as a 500 (a double tap used to produce five of them).
    if (isTransientDbError(error)) {
      reply.header('Retry-After', '1');
      reply.code(503).send({
        error: { code: 'db_busy', message: 'The server is busy right now. Try again in a moment.' },
      });
      return;
    }

    req.log.error({ err: error }, 'unhandled error');
    void captureError(error, { method: req.method, url: req.url });
    reply.code(500).send({
      error: {
        code: 'internal_error',
        message: config.exposeErrorDetails ? error.message : 'Something went wrong',
        requestId: req.id,
      },
    });
  });

  app.setNotFoundHandler((req, reply) => {
    reply.code(404).send({
      error: {
        code: 'not_found',
        message: `No route for ${req.method} ${req.url}`,
        requestId: req.id,
      },
    });
  });

  /**
   * PRD §37.4 monitoring. Latency is recorded per route pattern, not per URL, so a
   * popular story does not create one metric series per id.
   */
  app.addHook('onSend', async (req, reply, payload) => {
    reply.header('x-request-id', req.id);
    return payload;
  });

  app.addHook('onResponse', async (req, reply) => {
    const route = req.routeOptions?.url ?? 'unmatched';
    const labels = { method: req.method, route, status: reply.statusCode };
    increment('qisso_http_requests_total', labels);
    observe('qisso_http_request_duration_seconds', reply.elapsedTime / 1000, {
      method: req.method,
      route,
    });
    if (reply.statusCode >= 500) increment('qisso_http_server_errors_total', { route });

    /**
     * PRD §46 "slow APIs monitored". A route that crosses the budget is named in
     * the log with its duration, and counted, so a regression shows up as a rising
     * series rather than as a complaint from a reader.
     */
    const budget = config.observability.slowRequestMs;
    if (budget > 0 && reply.elapsedTime > budget) {
      increment('qisso_http_slow_requests_total', { route, method: req.method });
      req.log.warn(
        { route, method: req.method, durationMs: Math.round(reply.elapsedTime), budgetMs: budget },
        'slow request',
      );
    }
  });

  /**
   * Legacy unversioned paths keep working, but they answer with the headers a
   * client needs to discover that a versioned surface exists.
   */
  app.addHook('onSend', async (req, reply, payload) => {
    const infrastructural =
      req.url === '/health' || req.url.startsWith('/metrics') || req.url.startsWith('/uploads/');
    if (!versionOf(req) && !infrastructural) {
      reply.header('Deprecation', 'true');
      reply.header('Link', `<${CANONICAL_PREFIX}${req.url}>; rel="successor-version"`);
      reply.header('X-API-Version', '1');
    }
    return payload;
  });

  /** PRD §37.4: Prometheus text, scraped by whatever the deployment already runs. */
  app.get('/metrics', async (req, reply) => {
    const token = config.observability.metricsToken;
    if (token && req.headers.authorization !== `Bearer ${token}`) {
      throw new AppError(401, 'unauthorized', 'Metrics require a bearer token');
    }
    const [pending, running, failed] = await Promise.all([
      prisma.job.count({ where: { status: 'PENDING' } }),
      prisma.job.count({ where: { status: 'RUNNING' } }),
      prisma.job.count({ where: { status: 'FAILED' } }),
    ]);
    const gauges = [
      `qisso_jobs_pending ${pending}`,
      `qisso_jobs_running ${running}`,
      `qisso_jobs_failed ${failed}`,
      `qisso_realtime_connections ${realtime.connectionCount}`,
      `qisso_process_resident_memory_bytes ${process.memoryUsage().rss}`,
      `qisso_process_uptime_seconds ${Math.round(process.uptime())}`,
    ].join('\n');
    reply.type('text/plain; version=0.0.4; charset=utf-8');
    return `${renderMetrics()}${gauges}\n`;
  });


  // Keep the raw JSON so the Razorpay webhook can be verified byte-for-byte.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    (req as FastifyRequest & { rawBody?: string }).rawBody = body as string;
    if (!body) return done(null, {});
    try {
      done(null, JSON.parse(body as string));
    } catch {
      done(new AppError(400, 'invalid_json', 'Request body is not valid JSON'), undefined);
    }
  });

  await app.register(cors, {
    origin: config.corsOrigin === '*' ? true : config.corsOrigin.split(','),
    credentials: true,
  });

  await app.register(rateLimit, {
    max: options.rateLimitMax ?? (config.isTest ? 10_000 : 600),
    timeWindow: '1 minute',
    errorResponseBuilder: (_req, context) =>
      new AppError(
        429,
        'rate_limited',
        `Too many requests. Please slow down and retry in ${context.after}.`,
      ),
    /**
     * PRD §43 audit trail: a flood is worth recording once per window, not once
     * per rejected request, so the event carries no per-request detail.
     */
    onExceeded: (req) => {
      void recordSecurityEvent({
        kind: 'RATE_LIMITED',
        ip: req.ip,
        userAgent: req.headers['user-agent'] ?? null,
        metadata: { method: req.method, url: req.url.split('?')[0] },
      });
    },
  });

  // PRD §43: headers, HTTPS and the origin check run before any route sees the body.
  registerSecurity(app);
  registerPlatformGuard(app);


  registerAuth(app);

  /** Liveness plus the integrations that matter, so a bad deploy fails the probe. */
  app.get('/health', async () => {
    let database = 'ok';
    try {
      await prisma.$queryRaw`SELECT 1`;
    } catch {
      database = 'down';
    }
    const integrations = {
      oauth: Boolean(config.oauth.google.clientId || config.oauth.facebook.appId),
      sms: config.sms.provider !== 'none',
      mail: config.mail.provider !== 'log' || config.isProduction,
      payouts: Boolean(config.payouts.razorpayx.keyId && !config.payouts.razorpayx.keyId.endsWith('_dev')),
      translation: config.translate.provider !== 'none',
      observability: Boolean(config.observability.sentryDsn),
    };
    return {
      status: database === 'ok' ? 'ok' : 'degraded',
      service: 'qisso-api',
      version: SERVICE_VERSION,
      database,
      integrations,
    };
  });

  for (const entry of modules) await app.register(entry.plugin);

  /** PRD §40: the spec is generated from the table above, so it cannot go stale. */
  const spec = { current: null as OpenApiDocument | null };
  app.get('/openapi.json', async (_req, reply) => {
    reply.header('Cache-Control', 'public, max-age=300');
    spec.current ??= buildOpenApiDocument(apiRoutes, SERVICE_VERSION);
    return spec.current;
  });
  app.get('/docs', async (_req, reply) => reply.type('text/html; charset=utf-8').send(docsHtml()));

  return app;
}

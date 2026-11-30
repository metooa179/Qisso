import Fastify, { type FastifyError, type FastifyInstance, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { config } from './config.js';
import { registerAuth } from './lib/auth.js';
import { AppError } from './lib/errors.js';
import { prisma } from './lib/db.js';
import { captureError } from './lib/observability.js';
import { isTransientDbError } from './lib/retry.js';
import { authRoutes } from './routes/auth.js';
import { storyRoutes } from './routes/stories.js';
import { categoryRoutes } from './routes/categories.js';
import { profileRoutes } from './routes/profiles.js';
import { chapterRoutes } from './routes/chapters.js';
import { readingListRoutes } from './routes/readingLists.js';
import { readingRoutes } from './routes/reading.js';
import { engagementRoutes } from './routes/engagement.js';
import { commerceRoutes } from './routes/commerce.js';
import { authorRoutes } from './routes/authors.js';
import { moderationRoutes } from './routes/moderation.js';
import { supportRoutes } from './routes/support.js';
import { adminRoutes } from './routes/admin.js';
import { adminSupportRoutes } from './routes/adminSupport.js';
import { adminWalletRoutes } from './routes/adminWallet.js';
import { adminFinanceRoutes } from './routes/adminFinance.js';
import { adminContentRoutes } from './routes/adminContent.js';
import { analyticsRoutes } from './routes/analytics.js';
import { adRoutes } from './routes/ads.js';
import { postRoutes } from './routes/posts.js';
import { homeRoutes } from './routes/home.js';
import { chatRoutes } from './routes/chat.js';
import { callRoutes } from './routes/calls.js';
import { realtimeRoutes } from './routes/realtime.js';
import { notificationRoutes } from './routes/notifications.js';
import { membershipRoutes } from './routes/membership.js';
import { languageRoutes } from './routes/languages.js';
import { storeBillingRoutes } from './routes/storeBilling.js';
import { uploadRoutes } from './routes/uploads.js';

export interface BuildOptions {
  logger?: boolean;
  /** Overrides the per-IP budget so tests can exercise the limiter. */
  rateLimitMax?: number;
}

export async function buildApp(options: BuildOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger:
      options.logger === false || config.logLevel === 'silent'
        ? false
        : { level: config.logLevel },
    trustProxy: true,
    bodyLimit: 2 * 1024 * 1024,
  });

  app.setErrorHandler((error: FastifyError, req, reply) => {
    if (error instanceof AppError) {
      reply.code(error.status).send({ error: { code: error.code, message: error.message } });
      return;
    }
    if (error.validation) {
      reply
        .code(400)
        .send({ error: { code: 'validation_failed', message: error.message } });
      return;
    }
    // Plugins (rate limit, body parser) throw with their own 4xx status; keep it
    // instead of reporting every client mistake as a server failure.
    const status = typeof error.statusCode === 'number' ? error.statusCode : 0;
    if (status >= 400 && status < 500) {
      reply.code(status).send({
        error: {
          code: status === 429 ? 'rate_limited' : (error.code ?? 'bad_request'),
          message: error.message,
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
      },
    });
  });

  app.setNotFoundHandler((req, reply) => {
    reply.code(404).send({
      error: { code: 'not_found', message: `No route for ${req.method} ${req.url}` },
    });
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
  });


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
      version: '0.1.0',
      database,
      integrations,
    };
  });

  await app.register(authRoutes);
  await app.register(storyRoutes);
  await app.register(categoryRoutes);
  await app.register(profileRoutes);
  await app.register(chapterRoutes);
  await app.register(readingRoutes);
  await app.register(readingListRoutes);
  await app.register(engagementRoutes);
  await app.register(commerceRoutes);
  await app.register(authorRoutes);
  await app.register(moderationRoutes);
  await app.register(supportRoutes);
  await app.register(postRoutes);
  await app.register(homeRoutes);
  await app.register(chatRoutes);
  await app.register(realtimeRoutes);
  await app.register(callRoutes);
  await app.register(notificationRoutes);
  await app.register(membershipRoutes);
  await app.register(storeBillingRoutes);
  await app.register(languageRoutes);
  await app.register(uploadRoutes);
  await app.register(analyticsRoutes);
  await app.register(adRoutes);
  await app.register(adminRoutes);
  await app.register(adminSupportRoutes);
  await app.register(adminWalletRoutes);
  await app.register(adminFinanceRoutes);
  await app.register(adminContentRoutes);

  return app;
}

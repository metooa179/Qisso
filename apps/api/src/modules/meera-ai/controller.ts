import type { FastifyInstance } from 'fastify';
import { BOT_LOCALES, supportChatSchema, type BotLocale } from '@qisso/shared';
import { consumeDailyQuota } from '../../lib/cache.js';
import { requireFeature } from '../../lib/features.js';
import { loadUserFromRequest } from '../../lib/auth.js';
import { serviceUnavailable, tooManyRequests } from '../../lib/errors.js';
import { parse } from '../../lib/http.js';
import { getPlatformSettings } from '../../lib/platformSettings.js';
import { answerSupport, supportTopics } from './service.js';

function asBotLocale(value: unknown): BotLocale | undefined {
  return typeof value === 'string' && (BOT_LOCALES as string[]).includes(value)
    ? (value as BotLocale)
    : undefined;
}

export async function supportRoutes(app: FastifyInstance): Promise<void> {
  app.get('/support/faq', async (req) => {
    const locale = asBotLocale((req.query as Record<string, unknown>).locale);
    return { topics: supportTopics(locale) };
  });

  app.post(
    '/support/chat',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req) => {
      // PRD §48 switches the assistant off; §49 caps how much of it one caller gets.
      await requireFeature(app, req, 'meera');
      const settings = await getPlatformSettings();
      if (settings.ai.dailyMessagesPerUser <= 0) {
        throw serviceUnavailable('ai_disabled', 'Meera is not available right now.');
      }

      const viewer = await loadUserFromRequest(req).catch(() => null);
      const quota = await consumeDailyQuota(
        'meera',
        viewer?.id ?? `ip:${req.ip}`,
        settings.ai.dailyMessagesPerUser,
      );
      if (!quota.allowed) {
        throw tooManyRequests(
          `Meera has answered ${quota.limit} times today. Please try again tomorrow.`,
        );
      }

      const input = parse(supportChatSchema, req.body);
      return answerSupport(input.message, input.locale as BotLocale | undefined);
    },
  );
}

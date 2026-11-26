import type { FastifyInstance } from 'fastify';
import { BOT_LOCALES, supportChatSchema, type BotLocale } from '@qisso/shared';
import { parse } from '../lib/http.js';
import { answerSupport, supportTopics } from '../services/support.js';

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
      const input = parse(supportChatSchema, req.body);
      return answerSupport(input.message, input.locale as BotLocale | undefined);
    },
  );
}

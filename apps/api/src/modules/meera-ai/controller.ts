import type { FastifyInstance } from 'fastify';
import { BOT_LOCALES, supportChatSchema, type BotLocale } from '@qisso/shared';
import { consumeDailyQuota } from '../../lib/cache.js';
import { requireFeature } from '../../lib/features.js';
import { loadUserFromRequest } from '../../lib/auth.js';
import { serviceUnavailable, tooManyRequests } from '../../lib/errors.js';
import { parse } from '../../lib/http.js';
import { getPlatformSettings } from '../../lib/platformSettings.js';
import { prisma } from '../../lib/db.js';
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
      const answer = answerSupport(input.message, input.locale as BotLocale | undefined);
      if (viewer) {
        // §26/§48: the transcript is the reader's own; it reopens where it stopped.
        await prisma.meeraTurn.create({
          data: {
            userId: viewer.id,
            locale: answer.locale,
            question: input.message.slice(0, 1000),
            answer: answer.reply,
            intent: answer.intent,
            escalate: answer.escalate,
          },
        });
      }
      return answer;
    },
  );

  /** The saved transcript, oldest first, so the panel can render it as one thread. */
  app.get('/support/history', async (req) => {
    const auth = await app.authenticate(req);
    const raw = Number((req.query as Record<string, unknown>).limit ?? 50);
    const limit = Math.min(200, Math.max(1, Number.isFinite(raw) ? Math.trunc(raw) : 50));
    const turns = await prisma.meeraTurn.findMany({
      where: { userId: auth.id },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return {
      turns: turns.reverse().map((turn) => ({
        id: turn.id,
        locale: turn.locale,
        question: turn.question,
        answer: turn.answer,
        intent: turn.intent,
        escalate: turn.escalate,
        createdAt: turn.createdAt.toISOString(),
      })),
    };
  });

  app.delete('/support/history', async (req) => {
    const auth = await app.authenticate(req);
    const { count } = await prisma.meeraTurn.deleteMany({ where: { userId: auth.id } });
    return { removed: count };
  });
}

import type { FastifyInstance } from 'fastify';
import { supportChatSchema } from '@qisso/shared';
import { parse } from '../lib/http.js';
import { answerSupport, SUPPORT_INTENTS } from '../services/support.js';

export async function supportRoutes(app: FastifyInstance): Promise<void> {
  app.get('/support/faq', async () => ({
    topics: SUPPORT_INTENTS.filter((intent) => intent.id !== 'greeting').map((intent) => ({
      id: intent.id,
      question: intent.question,
    })),
  }));

  app.post(
    '/support/chat',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req) => {
      const input = parse(supportChatSchema, req.body);
      return answerSupport(input.message);
    },
  );
}

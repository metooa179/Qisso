import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { prisma } from '../src/lib/db.js';
import { makeApp } from './helpers.js';

let app: FastifyInstance;

beforeAll(async () => {
  app = await makeApp();
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

async function ask(message: string) {
  const response = await app.inject({
    method: 'POST',
    url: '/support/chat',
    payload: { message },
  });
  expect(response.statusCode).toBe(200);
  return response.json() as {
    intent: string;
    reply: string;
    actions: Array<{ label: string; href: string }>;
    suggestions: string[];
    escalate: boolean;
  };
}

describe('support bot', () => {
  it('routes a coin question to the coin pack answer', async () => {
    const answer = await ask('मुझे कॉइन कैसे खरीदने हैं?');
    expect(answer.intent).toBe('coins');
    expect(answer.reply).toContain('120 कॉइन');
    expect(answer.actions[0]?.href).toBe('/wallet');
    expect(answer.escalate).toBe(false);
  });

  it('answers english payout questions', async () => {
    const answer = await ask('When will I get my payout to bank?');
    expect(answer.intent).toBe('payout');
    expect(answer.reply).toContain('70%');
  });

  it('explains premium chapters', async () => {
    const answer = await ask('premium अध्याय कैसे unlock करूँ?');
    expect(answer.intent).toBe('unlock');
    expect(answer.reply).toContain('दोबारा भुगतान नहीं');
  });

  it('escalates when nothing matches', async () => {
    const answer = await ask('मेरी बिल्ली ने मेरा खाना खा लिया');
    expect(answer.intent).toBe('unknown');
    expect(answer.escalate).toBe(true);
    expect(answer.suggestions.length).toBeGreaterThan(0);
    expect(answer.actions[0]?.href).toContain('mailto:');
  });

  it('rejects empty messages', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/support/chat',
      payload: { message: '   ' },
    });
    expect(response.statusCode).toBe(400);
  });

  it('lists faq topics', async () => {
    const response = await app.inject({ method: 'GET', url: '/support/faq' });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { topics: Array<{ id: string; question: string }> };
    expect(body.topics.length).toBeGreaterThanOrEqual(8);
    expect(body.topics.some((topic) => topic.id === 'kyc')).toBe(true);
  });
});

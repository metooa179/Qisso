import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { BOT_LOCALES, MEMBERSHIP_PLANS } from '@qisso/shared';
import { prisma } from '../src/lib/db.js';
import { BOT_SCRIPTS } from '../src/modules/meera-ai/supportCopy.js';
import { makeApp } from './helpers.js';

let app: FastifyInstance;

beforeAll(async () => {
  app = await makeApp();
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

/** Eleven Indian scripts write their own digits; the prices must still be readable. */
function asciiDigits(text: string): string {
  const zeroes = [0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0b66, 0x0be6, 0x0c66, 0x0ce6, 0x0d66];
  return [...text]
    .map((char) => {
      const code = char.codePointAt(0) ?? 0;
      const zero = zeroes.find((base) => code >= base && code <= base + 9);
      return zero ? String(code - zero) : char;
    })
    .join('');
}

interface Answer {
  intent: string;
  locale: string;
  reply: string;
  actions: Array<{ label: string; href: string }>;
  suggestions: string[];
  escalate: boolean;
}

async function ask(message: string, locale?: string): Promise<Answer> {
  const response = await app.inject({
    method: 'POST',
    url: '/support/chat',
    payload: locale ? { message, locale } : { message },
  });
  expect(response.statusCode).toBe(200);
  return response.json() as Answer;
}

describe('support bot', () => {
  it('routes a coin question to the coin pack answer', async () => {
    const answer = await ask('मुझे कॉइन कैसे खरीदने हैं?');
    expect(answer.intent).toBe('coins');
    expect(answer.reply).toContain('120');
    expect(answer.reply).toContain('₹99');
    expect(answer.actions[0]?.href).toBe('/wallet');
    expect(answer.escalate).toBe(false);
  });

  it('answers english payout questions', async () => {
    const answer = await ask('When will I get my payout to bank?', 'en');
    expect(answer.intent).toBe('payout');
    expect(answer.reply).toContain('70%');
  });

  it('explains premium chapters', async () => {
    const answer = await ask('premium अध्याय कैसे unlock करूँ?');
    expect(answer.intent).toBe('unlock');
    expect(answer.reply).toContain('500');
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

describe('bot languages', () => {
  it('answers in the requested language', async () => {
    const tamil = await ask(BOT_SCRIPTS.ta.questions.coins, 'ta');
    expect(tamil.locale).toBe('ta');
    expect(tamil.intent).toBe('coins');
    expect(tamil.reply).toContain('பேக்குகள்');
    expect(tamil.reply).toContain('120');

    const marathi = await ask('मला कॉइन कसे खरेदी करायचे?', 'mr');
    expect(marathi.locale).toBe('mr');
    expect(marathi.reply).toContain('पाकिट');
    expect(marathi.actions[0]?.label).toBe(BOT_SCRIPTS.mr.actions.wallet);

    const english = await ask('how do I buy coins?', 'en');
    expect(english.reply).toContain('Coins are bought from the wallet');
  });

  it('matches every language chip Meera offers', async () => {
    for (const locale of BOT_LOCALES) {
      const script = BOT_SCRIPTS[locale];
      const answer = await ask(script.questions.membership, locale);
      expect(answer.intent).toBe('membership');
      expect(answer.locale).toBe(locale);
    }
  });

  it('quotes the current membership prices in every language', () => {
    const prices = MEMBERSHIP_PLANS.map((plan) => String(plan.priceInPaise / 100));
    for (const locale of BOT_LOCALES) {
      const reply = asciiDigits(BOT_SCRIPTS[locale].replies.membership);
      for (const price of prices) expect(reply).toContain(price);
    }
  });

  it('falls back to Hindi copy for an unknown language but keeps the answer', async () => {
    const answer = await ask('कॉइन कैसे खरीदें?');
    expect(answer.locale).toBe('en');
    expect(answer.intent).toBe('coins');
  });

  it('rejects a language outside the writing list', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/support/chat',
      payload: { message: 'hi', locale: 'sa' },
    });
    expect(response.statusCode).toBe(400);
  });

  it('serves faq topics in the requested language', async () => {
    const response = await app.inject({ method: 'GET', url: '/support/faq?locale=pa' });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { topics: Array<{ id: string; question: string }> };
    expect(body.topics.find((topic) => topic.id === 'kyc')?.question).toBe(
      BOT_SCRIPTS.pa.questions.kyc,
    );
  });
});

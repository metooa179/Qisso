import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { prisma } from '../src/lib/db.js';
import type { MeeraTurnView } from '@qisso/shared';
import { makeApp, registerUser, resetDb, type TestUser } from './helpers.js';

/** §26: Meera's transcript is saved, so reopening the panel resumes the thread. */

let app: FastifyInstance;

beforeAll(async () => {
  app = await makeApp();
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb();
});

async function ask(user: TestUser | null, message: string, locale = 'hi') {
  return app.inject({
    method: 'POST',
    url: '/support/chat',
    headers: user ? user.auth : {},
    payload: { message, locale },
  });
}

async function history(user: TestUser, limit?: number): Promise<MeeraTurnView[]> {
  const response = await app.inject({
    method: 'GET',
    url: limit ? `/support/history?limit=${limit}` : '/support/history',
    headers: user.auth,
  });
  expect(response.statusCode).toBe(200);
  return (response.json() as { turns: MeeraTurnView[] }).turns;
}

describe('Meera conversation history', () => {
  it('saves each exchange for the signed-in reader', async () => {
    const reader = await registerUser(app);
    await ask(reader, 'कॉइन कैसे खरीदूँ?');
    await ask(reader, 'How do I unlock a premium chapter?', 'en');

    const turns = await history(reader);
    expect(turns).toHaveLength(2);
    const [first, second] = turns as [MeeraTurnView, MeeraTurnView];
    expect(first.question).toBe('कॉइन कैसे खरीदूँ?');
    expect(first.intent).toBe('coins');
    expect(first.locale).toBe('hi');
    expect(first.answer.length).toBeGreaterThan(0);
    expect(second.intent).toBe('unlock');
    expect(second.locale).toBe('en');
    expect(second.createdAt).toBeTruthy();
  });

  it('says nothing back to a signed-out caller, and saves nothing', async () => {
    const response = await ask(null, 'refund चाहिए');
    expect(response.statusCode).toBe(200);
    expect(await prisma.meeraTurn.count()).toBe(0);
  });

  it('keeps one reader out of another transcript', async () => {
    const reader = await registerUser(app);
    const other = await registerUser(app);
    await ask(reader, 'payout कब आएगा?');
    await ask(other, 'password कैसे बदलूँ?');

    const mine = await history(reader);
    expect(mine).toHaveLength(1);
    expect((mine as [MeeraTurnView])[0].intent).toBe('payout');
  });

  it('honours the limit and returns the newest turns oldest-first', async () => {
    const reader = await registerUser(app);
    for (const message of ['कॉइन', 'अनलॉक', 'payout', 'kyc']) {
      await ask(reader, message);
    }
    const recent = await history(reader, 2);
    expect(recent).toHaveLength(2);
    const [older, newer] = recent as [MeeraTurnView, MeeraTurnView];
    expect(older.intent).toBe('payout');
    expect(newer.intent).toBe('kyc');
  });

  it('clears the transcript on request', async () => {
    const reader = await registerUser(app);
    await ask(reader, 'कॉइन');
    const cleared = await app.inject({
      method: 'DELETE',
      url: '/support/history',
      headers: reader.auth,
    });
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json().removed).toBe(1);
    expect(await history(reader)).toEqual([]);
  });

  it('requires a signed-in reader to read the transcript', async () => {
    const response = await app.inject({ method: 'GET', url: '/support/history' });
    expect(response.statusCode).toBe(401);
  });
});

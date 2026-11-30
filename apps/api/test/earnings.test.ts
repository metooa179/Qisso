import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { KYC } from '@qisso/shared';
import { prisma } from '../src/lib/db.js';
import { makeApp, registerUser, resetDb, seedStoryWithPremiumChapter, topUp } from './helpers.js';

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

async function earnCoins(writerId: string, coins: number): Promise<void> {
  const authorCoins = Math.floor(coins * 0.7);
  await prisma.authorEarning.create({
    data: {
      authorId: writerId,
      source: 'UNLOCK',
      grossCoins: coins,
      authorCoins,
      platformCoins: coins - authorCoins,
      netCoins: authorCoins,
      status: 'APPROVED',
      approvedAt: new Date(),
      referenceId: 'test-ref',
    },
  });
}

describe('writer KYC', () => {
  it('validates PAN format before storing anything', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    const response = await app.inject({
      method: 'POST',
      url: '/kyc',
      headers: writer.auth,
      payload: { pan: 'NOTAPAN123' },
    });
    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe('invalid_pan');
  });

  it('stores the PAN encrypted and only exposes the last four digits', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    const response = await app.inject({
      method: 'POST',
      url: '/kyc',
      headers: writer.auth,
      payload: { pan: 'ABCDE1234F' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: 'VERIFIED', panLast4: '234F' });
    expect(response.body).not.toContain('ABCDE1234F');

    const stored = await prisma.kyc.findUniqueOrThrow({ where: { userId: writer.id } });
    expect(stored.panCiphertext).not.toContain('ABCDE1234F');
    expect(stored.panHash).toHaveLength(64);
  });

  it('refuses the same PAN on a second account', async () => {
    const first = await registerUser(app, { role: 'WRITER' });
    const second = await registerUser(app, { role: 'WRITER' });
    await app.inject({ method: 'POST', url: '/kyc', headers: first.auth, payload: { pan: 'ABCDE1234F' } });

    const response = await app.inject({
      method: 'POST',
      url: '/kyc',
      headers: second.auth,
      payload: { pan: 'ABCDE1234F' },
    });
    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe('pan_in_use');
  });

  it('locks KYC after too many attempts', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    await prisma.kyc.create({
      data: {
        userId: writer.id,
        panHash: 'x'.repeat(64),
        panCiphertext: 'cipher',
        panIv: 'iv',
        panAuthTag: 'tag',
        panLast4: '9999',
        status: 'PENDING',
        attempts: KYC.maxAttempts,
        lastAttemptAt: new Date(),
      },
    });

    const response = await app.inject({
      method: 'POST',
      url: '/kyc',
      headers: writer.auth,
      payload: { pan: 'ZZZZZ9999Z' },
    });
    expect(response.statusCode).toBe(429);
  });

  it('keeps KYC away from readers', async () => {
    const reader = await registerUser(app);
    const response = await app.inject({
      method: 'POST',
      url: '/kyc',
      headers: reader.auth,
      payload: { pan: 'ABCDE1234F' },
    });
    expect(response.statusCode).toBe(403);
  });
});

describe('payouts', () => {
  it('holds a fresh sale as pending until the refund window passes', async () => {
    const { writer } = await seedStoryWithPremiumChapter(app, 50);
    const reader = await registerUser(app);
    await topUp(app, reader, 'pack-120');
    const chapter = await prisma.chapter.findFirstOrThrow({
      where: { story: { authorId: writer.id }, isPremium: true },
    });
    await app.inject({ method: 'POST', url: `/chapters/${chapter.id}/unlock`, headers: reader.auth });

    const earnings = await app.inject({ method: 'GET', url: '/earnings', headers: writer.auth });
    expect(earnings.statusCode).toBe(200);
    // ₹50 − 2.36% gateway fee = ₹48.82 distributable; 70% of that is ₹34.
    expect(earnings.json()).toMatchObject({
      totalAuthorCoins: 34,
      pendingCoins: 34,
      approvedCoins: 0,
      availableCoins: 0,
      kycStatus: 'NOT_STARTED',
    });
  });

  it('blocks a payout until KYC is verified', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    await earnCoins(writer.id, 1000);

    const response = await app.inject({
      method: 'POST',
      url: '/payouts',
      headers: writer.auth,
      payload: {
        coins: 200,
        bankAccount: '123456789012',
        ifsc: 'HDFC0001234',
        accountHolderName: 'लेखक जी',
      },
    });
    expect(response.statusCode).toBe(403);
  });

  it('enforces the minimum and the available balance', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    await app.inject({ method: 'POST', url: '/kyc', headers: writer.auth, payload: { pan: 'ABCDE1234F' } });
    await earnCoins(writer.id, 1000);

    const tooSmall = await app.inject({
      method: 'POST',
      url: '/payouts',
      headers: writer.auth,
      payload: { coins: 10, bankAccount: '123456789012', ifsc: 'HDFC0001234', accountHolderName: 'लेखक जी' },
    });
    expect(tooSmall.statusCode).toBe(409);

    const tooBig = await app.inject({
      method: 'POST',
      url: '/payouts',
      headers: writer.auth,
      payload: { coins: 5000, bankAccount: '123456789012', ifsc: 'HDFC0001234', accountHolderName: 'लेखक जी' },
    });
    expect(tooBig.json().error.code).toBe('insufficient_earnings');

    const ok = await app.inject({
      method: 'POST',
      url: '/payouts',
      headers: writer.auth,
      payload: { coins: 500, bankAccount: '123456789012', ifsc: 'HDFC0001234', accountHolderName: 'लेखक जी' },
    });
    expect(ok.statusCode).toBe(201);
    expect(ok.json()).toMatchObject({ coins: 500, status: 'REQUESTED', bankAccountMasked: '••••9012' });

    const after = await app.inject({ method: 'GET', url: '/earnings', headers: writer.auth });
    expect(after.json().availableCoins).toBe(200);
    expect(after.json().pendingPayoutCoins).toBe(500);
  });

  it('validates the IFSC code', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    await app.inject({ method: 'POST', url: '/kyc', headers: writer.auth, payload: { pan: 'ABCDE1234F' } });
    const response = await app.inject({
      method: 'POST',
      url: '/payouts',
      headers: writer.auth,
      payload: { coins: 200, bankAccount: '123456789012', ifsc: 'BADIFSC', accountHolderName: 'लेखक' },
    });
    expect(response.statusCode).toBe(400);
  });
});

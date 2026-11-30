import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { prisma } from '../src/lib/db.js';
import {
  makeApp,
  registerUser,
  resetDb,
  seedStoryWithPremiumChapter,
  topUp,
  type TestUser,
} from './helpers.js';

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
  await prisma.revenueSetting.deleteMany();
});

async function admin(): Promise<TestUser> {
  const user = await registerUser(app);
  await prisma.user.update({ where: { id: user.id }, data: { role: 'ADMIN' } });
  return user;
}

/** A writer with verified KYC, so a payout request reaches the money checks. */
async function readyWriter(): Promise<TestUser> {
  const writer = await registerUser(app, { role: 'WRITER' });
  await app.inject({
    method: 'POST',
    url: '/kyc',
    headers: writer.auth,
    payload: { pan: 'ABCDE1234F' },
  });
  return writer;
}

/** An earning row as the sale path would have written it, aged past the hold. */
async function earning(
  authorId: string,
  params: {
    coins: number;
    ageDays?: number;
    status?: string;
    storyId?: string;
    chapterId?: string;
    source?: string;
  },
): Promise<string> {
  const authorCoins = Math.floor(params.coins * 0.7);
  const row = await prisma.authorEarning.create({
    data: {
      authorId,
      source: params.source ?? 'UNLOCK',
      storyId: params.storyId ?? null,
      chapterId: params.chapterId ?? null,
      grossCoins: params.coins,
      authorCoins,
      platformCoins: params.coins - authorCoins,
      netCoins: authorCoins,
      status: params.status ?? 'APPROVED',
      approvedAt: params.status === 'PENDING' ? null : new Date(),
      referenceId: `ref-${Math.random().toString(36).slice(2)}`,
      createdAt: new Date(Date.now() - (params.ageDays ?? 30) * 86_400_000),
    },
  });
  return row.id;
}

describe('revenue share', () => {
  it('shows the split with the gateway fee taken off the top, and says it is only an example', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    const response = await app.inject({
      method: 'GET',
      url: '/revenue-share',
      headers: writer.auth,
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body).toMatchObject({
      premiumShareBps: 7000,
      gatewayFeeBps: 236,
      holdDays: 7,
      minPayoutCoins: 100,
      // ₹100 − ₹2.36 fee = ₹97.64 → 70% = ₹68.36 → 68 coins, platform 29, fee 2.
      example: { grossCoins: 100, gatewayFeeCoins: 2, distributableCoins: 98, authorCoins: 68, platformCoins: 30 },
    });
    // The example must not read as a promise.
    expect(body.example.authorCoins + body.example.platformCoins).toBe(
      body.example.distributableCoins,
    );
  });

  it('lets finance change the terms and audits both sides of the change', async () => {
    const staff = await admin();
    const response = await app.inject({
      method: 'PATCH',
      url: '/admin/revenue-settings',
      headers: staff.auth,
      payload: {
        premiumShareBps: 5000,
        giftShareBps: 5000,
        adShareBps: 4000,
        gatewayFeeBps: 300,
        holdDays: 3,
        minPayoutCoins: 250,
        note: '2027 के अनुबंध के अनुसार',
      },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ premiumShareBps: 5000, minPayoutCoins: 250 });

    const log = await prisma.auditLog.findFirst({
      where: { action: 'REVENUE_SETTINGS_UPDATED' },
      orderBy: { createdAt: 'desc' },
    });
    expect(log).not.toBeNull();
    expect(log?.metadata).toContain('7000');
    expect(log?.metadata).toContain('5000');
  });

  it('keeps the rate a past sale was written with when the platform rate changes', async () => {
    const { writer } = await seedStoryWithPremiumChapter(app, 50);
    const reader = await registerUser(app);
    await topUp(app, reader, 'pack-120');
    const chapter = await prisma.chapter.findFirstOrThrow({
      where: { story: { authorId: writer.id }, isPremium: true },
    });
    await app.inject({
      method: 'POST',
      url: `/chapters/${chapter.id}/unlock`,
      headers: reader.auth,
    });

    const staff = await admin();
    await app.inject({
      method: 'PATCH',
      url: '/admin/revenue-settings',
      headers: staff.auth,
      payload: {
        premiumShareBps: 5000,
        giftShareBps: 5000,
        adShareBps: 4000,
        gatewayFeeBps: 236,
        holdDays: 7,
        minPayoutCoins: 100,
      },
    });

    const stored = await prisma.authorEarning.findFirstOrThrow({
      where: { authorId: writer.id },
    });
    expect(stored.shareBps).toBe(7000);
    expect(stored.authorCoins).toBe(34);
  });

  it('keeps the terms away from writers who are not finance', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    const read = await app.inject({
      method: 'GET',
      url: '/admin/revenue-settings',
      headers: writer.auth,
    });
    expect(read.statusCode).toBe(403);
    const write = await app.inject({
      method: 'PATCH',
      url: '/admin/revenue-settings',
      headers: writer.auth,
      payload: {
        premiumShareBps: 9000,
        giftShareBps: 9000,
        adShareBps: 9000,
        gatewayFeeBps: 0,
        holdDays: 0,
        minPayoutCoins: 1,
      },
    });
    expect(write.statusCode).toBe(403);
  });
});

describe('earning lifecycle', () => {
  it('moves an aged earning from pending to approved on its own', async () => {
    const writer = await readyWriter();
    const pending = await earning(writer.id, { coins: 100, ageDays: 0, status: 'PENDING' });
    const aged = await earning(writer.id, { coins: 200, ageDays: 10, status: 'PENDING' });

    const response = await app.inject({
      method: 'GET',
      url: '/earnings',
      headers: writer.auth,
    });
    const body = response.json();
    expect(body).toMatchObject({
      pendingCoins: 70,
      approvedCoins: 140,
      availableCoins: 140,
    });

    const rows = await prisma.authorEarning.findMany({ where: { id: { in: [pending, aged] } } });
    expect(rows.find((row) => row.id === pending)?.status).toBe('PENDING');
    expect(rows.find((row) => row.id === aged)?.status).toBe('APPROVED');
  });

  it('refuses a withdrawal while the money is still pending', async () => {
    const writer = await readyWriter();
    await earning(writer.id, { coins: 1000, ageDays: 0, status: 'PENDING' });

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
    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe('insufficient_earnings');
    expect(response.json().error.message).toContain('pending');
  });

  it('lets finance approve pending earnings early', async () => {
    const staff = await admin();
    const writer = await readyWriter();
    await earning(writer.id, { coins: 500, ageDays: 0, status: 'PENDING' });

    const response = await app.inject({
      method: 'POST',
      url: '/admin/earnings/approve',
      headers: staff.auth,
      payload: { authorId: writer.id, olderThanDays: 0 },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ approved: 1, coins: 350 });
  });

  it('splits revenue by chapter, by story and by source', async () => {
    const { writer, story, premiumChapterId } = await seedStoryWithPremiumChapter(app, 50);
    await earning(writer.id, { coins: 50, chapterId: premiumChapterId, storyId: story.id });
    await earning(writer.id, { coins: 20, storyId: story.id, source: 'GIFT' });

    const response = await app.inject({
      method: 'GET',
      url: '/earnings/breakdown',
      headers: writer.auth,
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();

    expect(body.byChapter).toHaveLength(1);
    expect(body.byChapter[0]).toMatchObject({ chapterId: premiumChapterId, netCoins: 35 });
    expect(body.byStory).toHaveLength(1);
    expect(body.byStory[0]).toMatchObject({ storyId: story.id, netCoins: 49 });
    expect(body.bySource.map((row: { key: string }) => row.key).sort()).toEqual([
      'GIFT',
      'UNLOCK',
    ]);
    expect(body.deductions).toMatchObject({ refundCoins: 0 });
  });

  it('reports advertising eligibility from the admin switch', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    await prisma.adSettings.upsert({
      where: { id: 'global' },
      create: { id: 'global', writerEligibility: false },
      update: { writerEligibility: false },
    });
    await prisma.adRevenueDay.create({
      data: { day: new Date(), network: 'adsense', country: 'IN', revenuePaise: 100_000 },
    });

    const off = await app.inject({
      method: 'GET',
      url: '/earnings/breakdown',
      headers: writer.auth,
    });
    expect(off.json().ads).toMatchObject({
      eligible: false,
      reason: 'ad_writer_eligibility_off',
      writerCoins: 0,
    });

    await prisma.adSettings.update({ where: { id: 'global' }, data: { writerEligibility: true } });
    const on = await app.inject({
      method: 'GET',
      url: '/earnings/breakdown',
      headers: writer.auth,
    });
    expect(on.json().ads).toMatchObject({ eligible: true, poolCoins: 1000, writerCoins: 600 });
  });
});

describe('payout decisions', () => {
  it('uses the admin minimum instead of a constant', async () => {
    const staff = await admin();
    await app.inject({
      method: 'PATCH',
      url: '/admin/revenue-settings',
      headers: staff.auth,
      payload: {
        premiumShareBps: 7000,
        giftShareBps: 7000,
        adShareBps: 6000,
        gatewayFeeBps: 236,
        holdDays: 7,
        minPayoutCoins: 400,
      },
    });
    const writer = await readyWriter();
    await earning(writer.id, { coins: 1000 });

    const tooSmall = await app.inject({
      method: 'POST',
      url: '/payouts',
      headers: writer.auth,
      payload: {
        coins: 300,
        bankAccount: '123456789012',
        ifsc: 'HDFC0001234',
        accountHolderName: 'लेखक जी',
      },
    });
    expect(tooSmall.json().error.code).toBe('payout_too_small');

    const ok = await app.inject({
      method: 'POST',
      url: '/payouts',
      headers: writer.auth,
      payload: {
        coins: 400,
        bankAccount: '123456789012',
        ifsc: 'HDFC0001234',
        accountHolderName: 'लेखक जी',
      },
    });
    expect(ok.statusCode).toBe(201);
  });

  it('reserves the earnings it pays, so the same rupees cannot be requested twice', async () => {
    const writer = await readyWriter();
    await earning(writer.id, { coins: 1000 });

    await app.inject({
      method: 'POST',
      url: '/payouts',
      headers: writer.auth,
      payload: {
        coins: 500,
        bankAccount: '123456789012',
        ifsc: 'HDFC0001234',
        accountHolderName: 'लेखक जी',
      },
    });

    const second = await app.inject({
      method: 'POST',
      url: '/payouts',
      headers: writer.auth,
      payload: {
        coins: 300,
        bankAccount: '123456789012',
        ifsc: 'HDFC0001234',
        accountHolderName: 'लेखक जी',
      },
    });
    // 700 earned, 500 reserved: only 200 is left.
    expect(second.statusCode).toBe(409);
    expect(second.json().error.code).toBe('insufficient_earnings');
  });

  it('returns rejected money to the writer and records the reason', async () => {
    const staff = await admin();
    const writer = await readyWriter();
    await earning(writer.id, { coins: 1000 });

    const created = await app.inject({
      method: 'POST',
      url: '/payouts',
      headers: writer.auth,
      payload: {
        coins: 500,
        bankAccount: '123456789012',
        ifsc: 'HDFC0001234',
        accountHolderName: 'लेखक जी',
      },
    });
    const payoutId = created.json().id as string;

    const rejected = await app.inject({
      method: 'PATCH',
      url: `/admin/payouts/${payoutId}`,
      headers: staff.auth,
      payload: { status: 'REJECTED', note: 'IFSC बैंक से मेल नहीं खाता' },
    });
    expect(rejected.statusCode).toBe(200);

    const view = await app.inject({
      method: 'GET',
      url: `/payouts/${payoutId}`,
      headers: writer.auth,
    });
    expect(view.json()).toMatchObject({
      status: 'REJECTED',
      reviewNote: 'IFSC बैंक से मेल नहीं खाता',
    });

    const earnings = await app.inject({
      method: 'GET',
      url: '/earnings',
      headers: writer.auth,
    });
    expect(earnings.json().availableCoins).toBe(700);

    const log = await prisma.auditLog.findFirst({
      where: { action: 'PAYOUT_REJECTED', targetId: payoutId },
    });
    expect(log).not.toBeNull();
  });

  it('marks the covered earnings paid once the transfer is recorded', async () => {
    const staff = await admin();
    const writer = await readyWriter();
    await earning(writer.id, { coins: 1000 });

    const created = await app.inject({
      method: 'POST',
      url: '/payouts',
      headers: writer.auth,
      payload: {
        coins: 700,
        bankAccount: '123456789012',
        ifsc: 'HDFC0001234',
        accountHolderName: 'लेखक जी',
      },
    });
    const payoutId = created.json().id as string;

    const paid = await app.inject({
      method: 'POST',
      url: `/admin/payouts/${payoutId}/pay`,
      headers: staff.auth,
      payload: { utr: 'HDFC0000123456' },
    });
    expect(paid.statusCode).toBe(200);

    const rows = await prisma.authorEarning.findMany({ where: { authorId: writer.id } });
    expect(rows.every((row) => row.status === 'PAID')).toBe(true);
    expect(rows.every((row) => row.paidAt !== null)).toBe(true);

    const earnings = await app.inject({
      method: 'GET',
      url: '/earnings',
      headers: writer.auth,
    });
    expect(earnings.json()).toMatchObject({ paidOutCoins: 700, availableCoins: 0 });
  });
});

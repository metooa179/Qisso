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

/**
 * PRD §15: the wallet is a ledger. These tests hold the two promises that make it
 * one — the balance only moves with a row beside it, and replaying a request moves
 * coins once.
 */
let app: FastifyInstance;

beforeAll(async () => {
  app = await makeApp();
});

afterAll(async () => {
  await app.close();
});

beforeEach(async () => {
  await resetDb();
});

/** Registration only mints readers and writers, so staff roles are promoted directly. */
async function staff(role: 'ADMIN' | 'FINANCE' | 'SUPPORT'): Promise<TestUser> {
  const user = await registerUser(app);
  await prisma.user.update({ where: { id: user.id }, data: { role } });
  return user;
}

async function walletOf(user: TestUser) {
  const response = await app.inject({ method: 'GET', url: '/wallet', headers: user.auth });
  expect(response.statusCode).toBe(200);
  return response.json() as {
    coinBalance: number;
    lifetimePurchased: number;
    lifetimeSpent: number;
    expiryPolicy: { expires: boolean; months: number };
  };
}

async function history(user: TestUser, query = '') {
  const response = await app.inject({
    method: 'GET',
    url: `/wallet/transactions${query}`,
    headers: user.auth,
  });
  expect(response.statusCode).toBe(200);
  return response.json() as {
    rows: Array<{
      id: string;
      type: string;
      delta: number;
      balanceAfter: number;
      reference: string | null;
      createdAt: string;
      review: { verdict: string; note: string | null } | null;
    }>;
    nextCursor: string | null;
  };
}

describe('coin wallet ledger', () => {
  it('records a purchase as one row that explains the new balance', async () => {
    const reader = await registerUser(app);
    const balance = await topUp(app, reader, 'pack-50');
    expect(balance).toBe(50);

    const page = await history(reader);
    expect(page.rows).toHaveLength(1);
    const [row] = page.rows;
    expect(row?.type).toBe('PURCHASE');
    expect(row?.delta).toBe(50);
    expect(row?.balanceAfter).toBe(50);
    expect(row?.id).toMatch(/\w+/);
    expect(row?.review).toBeNull();

    const wallet = await walletOf(reader);
    expect(wallet.coinBalance).toBe(50);
    expect(wallet.lifetimePurchased).toBe(50);
    expect(wallet.expiryPolicy).toEqual({ expires: false, months: 0 });
  });

  it('never lets the balance drift from the ledger', async () => {
    const reader = await registerUser(app);
    await topUp(app, reader, 'pack-120');
    const { premiumChapterId } = await seedStoryWithPremiumChapter(app, 30);
    const unlock = await app.inject({
      method: 'POST',
      url: `/chapters/${premiumChapterId}/unlock`,
      headers: reader.auth,
    });
    expect(unlock.statusCode).toBe(200);

    const wallet = await walletOf(reader);
    const rows = await prisma.coinTransaction.findMany({ where: { userId: reader.id } });
    const sum = rows.reduce((total, row) => total + row.delta, 0);
    expect(sum).toBe(wallet.coinBalance);

    // Walking the history in order reproduces every intermediate balance.
    const ordered = [...rows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    let running = 0;
    for (const row of ordered) {
      running += row.delta;
      expect(row.balanceAfter).toBe(running);
    }
  });

  it('charges an unlock once even when the reader taps twice', async () => {
    const reader = await registerUser(app);
    await topUp(app, reader, 'pack-120');
    const { premiumChapterId } = await seedStoryWithPremiumChapter(app, 40);

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await app.inject({
        method: 'POST',
        url: `/chapters/${premiumChapterId}/unlock`,
        headers: reader.auth,
      });
      expect(response.statusCode).toBe(200);
    }

    const rows = await prisma.coinTransaction.findMany({
      where: { userId: reader.id, type: 'UNLOCK' },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.delta).toBe(-40);
    const wallet = await walletOf(reader);
    expect(wallet.coinBalance).toBe(80);
    expect(wallet.lifetimeSpent).toBe(40);
  });

  it('refuses a spend the balance cannot cover and writes nothing', async () => {
    const reader = await registerUser(app);
    await topUp(app, reader, 'pack-50');
    const { premiumChapterId } = await seedStoryWithPremiumChapter(app, 500);

    const response = await app.inject({
      method: 'POST',
      url: `/chapters/${premiumChapterId}/unlock`,
      headers: reader.auth,
    });
    expect(response.statusCode).toBe(402);
    expect(response.json()).toMatchObject({ error: { code: 'insufficient_coins' } });

    const rows = await prisma.coinTransaction.findMany({
      where: { userId: reader.id, type: 'UNLOCK' },
    });
    expect(rows).toHaveLength(0);
    expect((await walletOf(reader)).coinBalance).toBe(50);
  });

  it('pages the history by cursor and filters by type', async () => {
    const reader = await registerUser(app);
    for (const pack of ['pack-50', 'pack-120', 'pack-300']) {
      await topUp(app, reader, pack);
    }

    const first = await history(reader, '?limit=2');
    expect(first.rows).toHaveLength(2);
    expect(first.nextCursor).toBe(first.rows[1]?.id);

    const second = await history(reader, `?limit=2&cursor=${first.nextCursor}`);
    expect(second.rows).toHaveLength(1);
    expect(second.nextCursor).toBeNull();

    const seen = [...first.rows, ...second.rows].map((row) => row.id);
    expect(new Set(seen).size).toBe(3);

    const onlyBonuses = await history(reader, '?type=PROMO_BONUS');
    expect(onlyBonuses.rows).toHaveLength(0);
  });

  it('sends one gift when the same idempotency key is retried', async () => {
    const reader = await registerUser(app);
    await topUp(app, reader, 'pack-120');
    const writer = await registerUser(app, { role: 'WRITER' });
    const story = await app.inject({
      method: 'POST',
      url: '/stories',
      headers: writer.auth,
      payload: {
        title: 'भेंट की कहानी',
        description: 'एक कहानी जिसे पाठक भेंट भेजते हैं।',
        language: 'hi',
        categories: ['drama', 'social', 'life'],
      },
    });
    const storyId = (story.json() as { id: string }).id;

    const key = 'gift-retry-key-1';
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await app.inject({
        method: 'POST',
        url: `/stories/${storyId}/gift`,
        headers: reader.auth,
        payload: { coins: 10, idempotencyKey: key },
      });
      expect(response.statusCode).toBe(200);
    }

    const gifts = await prisma.gift.findMany({ where: { fromUserId: reader.id } });
    expect(gifts).toHaveLength(1);
    const rows = await prisma.coinTransaction.findMany({
      where: { userId: reader.id, type: 'GIFT' },
    });
    expect(rows).toHaveLength(1);
    expect((await walletOf(reader)).coinBalance).toBe(110);
  });
});

describe('admin coin operations', () => {
  it('credits promotional coins with an audit row in the same breath', async () => {
    const admin = await staff('ADMIN');
    const reader = await registerUser(app);

    const response = await app.inject({
      method: 'POST',
      url: `/admin/users/${reader.id}/coins/bonus`,
      headers: admin.auth,
      payload: { coins: 25, reason: 'दिवाली अभियान' },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { coinBalance: number; transactionId: string };
    expect(body.coinBalance).toBe(25);

    const row = await prisma.coinTransaction.findUniqueOrThrow({
      where: { id: body.transactionId },
    });
    expect(row.type).toBe('PROMO_BONUS');
    expect(row.delta).toBe(25);
    expect(row.reference).toBe('दिवाली अभियान');

    const audit = await prisma.auditLog.findMany({
      where: { action: 'WALLET_BONUS_GRANTED', targetId: reader.id },
    });
    expect(audit).toHaveLength(1);
    expect(JSON.parse(audit[0]!.metadata ?? '{}')).toMatchObject({
      coins: 25,
      transactionId: body.transactionId,
    });
  });

  it('applies an adjustment once when the key is replayed', async () => {
    const admin = await staff('ADMIN');
    const reader = await registerUser(app);
    const key = 'adjust-key-1234';

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await app.inject({
        method: 'POST',
        url: `/admin/users/${reader.id}/coins`,
        headers: admin.auth,
        payload: { delta: 15, reason: 'गलत कटौती की भरपाई', idempotencyKey: key },
      });
      expect(response.statusCode).toBe(200);
    }

    const rows = await prisma.coinTransaction.findMany({
      where: { userId: reader.id, type: 'ADMIN_ADJUSTMENT' },
    });
    expect(rows).toHaveLength(1);
    expect((await walletOf(reader)).coinBalance).toBe(15);
    expect(
      await prisma.auditLog.count({ where: { action: 'WALLET_ADJUSTED', targetId: reader.id } }),
    ).toBe(1);
  });

  it('refuses a correction that would take the wallet negative', async () => {
    const admin = await staff('ADMIN');
    const reader = await registerUser(app);
    await topUp(app, reader, 'pack-50');

    const response = await app.inject({
      method: 'POST',
      url: `/admin/users/${reader.id}/coins`,
      headers: admin.auth,
      payload: { delta: -80, reason: 'बड़ी कटौती' },
    });
    expect(response.statusCode).toBe(409);
    expect((await walletOf(reader)).coinBalance).toBe(50);
    expect(await prisma.coinTransaction.count({ where: { userId: reader.id, delta: -80 } })).toBe(0);
  });

  it('shows support the ledger and records a finance verdict', async () => {
    const admin = await staff('ADMIN');
    const support = await staff('SUPPORT');
    const reader = await registerUser(app);
    await topUp(app, reader, 'pack-120');

    const list = await app.inject({
      method: 'GET',
      url: `/admin/wallet/transactions?q=${encodeURIComponent(reader.id)}`,
      headers: support.auth,
    });
    expect(list.statusCode).toBe(200);
    const page = list.json() as { rows: Array<{ id: string; user: { id: string } }>; total: number };
    expect(page.total).toBe(1);
    expect(page.rows[0]?.user.id).toBe(reader.id);
    const transactionId = page.rows[0]!.id;

    const detail = await app.inject({
      method: 'GET',
      url: `/admin/wallet/transactions/${transactionId}`,
      headers: support.auth,
    });
    expect(detail.statusCode).toBe(200);
    const body = detail.json() as {
      transaction: { id: string };
      order: { coins: number } | null;
      neighbours: unknown[];
    };
    expect(body.transaction.id).toBe(transactionId);
    expect(body.order?.coins).toBe(120);

    // Support reads, finance decides.
    const refused = await app.inject({
      method: 'POST',
      url: `/admin/wallet/transactions/${transactionId}/review`,
      headers: support.auth,
      payload: { verdict: 'OK' },
    });
    expect(refused.statusCode).toBe(403);

    const reviewed = await app.inject({
      method: 'POST',
      url: `/admin/wallet/transactions/${transactionId}/review`,
      headers: admin.auth,
      payload: { verdict: 'SUSPICIOUS', note: 'एक ही दिन में तीन खरीद' },
    });
    expect(reviewed.statusCode).toBe(200);
    expect((reviewed.json() as { review: { verdict: string } }).review.verdict).toBe('SUSPICIOUS');

    expect(
      await prisma.auditLog.count({
        where: { action: 'WALLET_TX_REVIEWED', targetId: transactionId },
      }),
    ).toBe(1);

    // The reader sees the same verdict on their own row.
    const readerPage = await history(reader);
    expect(readerPage.rows[0]?.review).toMatchObject({
      verdict: 'SUSPICIOUS',
      note: 'एक ही दिन में तीन खरीद',
    });
  });
});

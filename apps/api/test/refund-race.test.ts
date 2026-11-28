import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { prisma } from '../src/lib/db.js';
import { makeApp, registerUser, resetDb, type TestUser } from './helpers.js';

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

async function staff(role: 'ADMIN' | 'FINANCE'): Promise<TestUser> {
  const user = await registerUser(app);
  await prisma.user.update({ where: { id: user.id }, data: { role } });
  return user;
}

async function paidOrder(user: TestUser, packId = 'pack-120'): Promise<string> {
  const order = await app.inject({
    method: 'POST',
    url: '/payments/orders',
    headers: user.auth,
    payload: { packId },
  });
  expect(order.statusCode).toBe(201);
  const { orderId } = order.json() as { orderId: string };
  const capture = await app.inject({
    method: 'POST',
    url: '/payments/dev-capture',
    headers: user.auth,
    payload: { orderId },
  });
  expect(capture.statusCode).toBe(200);
  return orderId;
}

function refund(user: TestUser, orderId: string, reason = 'Duplicate purchase') {
  return app.inject({
    method: 'POST',
    url: `/admin/payments/${orderId}/refund`,
    headers: user.auth,
    payload: { reason },
  });
}

describe('refunding a paid order', () => {
  it('refunds twice over the same order only once, even when both land together', async () => {
    const finance = await staff('FINANCE');
    const reader = await registerUser(app);
    const orderId = await paidOrder(reader);

    const results = await Promise.all([refund(finance, orderId), refund(finance, orderId)]);
    const codes = results.map((r) => r.statusCode).sort();
    expect(codes).toEqual([200, 409]);

    const rejected = results.find((r) => r.statusCode === 409)!;
    expect(['already_refunded', 'refund_in_progress']).toContain(rejected.json().error.code);

    const order = await prisma.paymentOrder.findUniqueOrThrow({ where: { id: orderId } });
    expect(order.status).toBe('REFUNDED');

    const clawbacks = await prisma.coinTransaction.findMany({
      where: { userId: reader.id, type: 'REFUND' },
    });
    expect(clawbacks).toHaveLength(1);

    const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: reader.id } });
    expect(wallet.coinBalance).toBe(0);
  });

  it('a later click after the refund finished is refused without touching the wallet', async () => {
    const finance = await staff('FINANCE');
    const reader = await registerUser(app);
    const orderId = await paidOrder(reader);

    expect((await refund(finance, orderId)).statusCode).toBe(200);
    const again = await refund(finance, orderId);
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe('already_refunded');

    const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: reader.id } });
    expect(wallet.coinBalance).toBe(0);
    const clawbacks = await prisma.coinTransaction.count({
      where: { userId: reader.id, type: 'REFUND' },
    });
    expect(clawbacks).toBe(1);
  });

  it('refuses an order that was never paid', async () => {
    const finance = await staff('FINANCE');
    const reader = await registerUser(app);
    const order = await app.inject({
      method: 'POST',
      url: '/payments/orders',
      headers: reader.auth,
      payload: { packId: 'pack-120' },
    });
    const { orderId } = order.json() as { orderId: string };

    const attempt = await refund(finance, orderId);
    expect(attempt.statusCode).toBe(409);
    expect(attempt.json().error.code).toBe('not_refundable');

    const row = await prisma.paymentOrder.findUniqueOrThrow({ where: { id: orderId } });
    expect(row.status).toBe('CREATED');
  });

  it('leaves a stale claim retryable', async () => {
    const finance = await staff('FINANCE');
    const reader = await registerUser(app);
    const orderId = await paidOrder(reader);

    // Simulate a worker that claimed the refund and then died.
    await prisma.paymentOrder.update({
      where: { id: orderId },
      data: { status: 'REFUNDING', refundedAt: new Date(Date.now() - 30 * 60 * 1000) },
    });

    const retry = await refund(finance, orderId);
    expect(retry.statusCode).toBe(200);

    const row = await prisma.paymentOrder.findUniqueOrThrow({ where: { id: orderId } });
    expect(row.status).toBe('REFUNDED');
  });
});

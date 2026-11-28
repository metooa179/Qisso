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

const DAY = 24 * 60 * 60 * 1000;

function openMembershipOrder(user: TestUser, tier = 'DIAMOND') {
  return app.inject({
    method: 'POST',
    url: '/membership/orders',
    headers: user.auth,
    payload: { tier },
  });
}

describe('membership needs a payment', () => {
  it('opens an order for the plan price without activating anything', async () => {
    const reader = await registerUser(app);
    const order = await openMembershipOrder(reader);

    expect(order.statusCode).toBe(201);
    expect(order.json().amountInPaise).toBe(49900);
    expect(order.json().coins).toBe(0);

    const mine = await app.inject({ method: 'GET', url: '/membership', headers: reader.auth });
    expect(mine.json().tier).toBeNull();
  });

  it('refuses to activate an order that has not been paid', async () => {
    const reader = await registerUser(app);
    const order = (await openMembershipOrder(reader)).json() as { orderId: string };

    const activate = await app.inject({
      method: 'POST',
      url: '/membership',
      headers: reader.auth,
      payload: { tier: 'DIAMOND', orderId: order.orderId },
    });
    expect(activate.statusCode).toBe(402);
    expect(activate.json().error.code).toBe('payment_pending');

    const mine = await app.inject({ method: 'GET', url: '/membership', headers: reader.auth });
    expect(mine.json().tier).toBeNull();
  });

  it("will not spend another account's order", async () => {
    const owner = await registerUser(app, { email: 'owner@qisso.test' });
    const thief = await registerUser(app, { email: 'thief@qisso.test' });
    const order = (await openMembershipOrder(owner)).json() as { orderId: string };
    await app.inject({
      method: 'POST',
      url: '/payments/dev-capture',
      headers: owner.auth,
      payload: { orderId: order.orderId },
    });

    const steal = await app.inject({
      method: 'POST',
      url: '/membership',
      headers: thief.auth,
      payload: { tier: 'DIAMOND', orderId: order.orderId },
    });
    expect(steal.statusCode).toBe(403);
  });

  it('will not let dev-capture settle someone else’s order', async () => {
    const owner = await registerUser(app, { email: 'owner2@qisso.test' });
    const other = await registerUser(app, { email: 'other2@qisso.test' });
    const order = (await openMembershipOrder(owner)).json() as { orderId: string };

    const capture = await app.inject({
      method: 'POST',
      url: '/payments/dev-capture',
      headers: other.auth,
      payload: { orderId: order.orderId },
    });
    expect(capture.statusCode).toBe(403);
  });
});

describe('a paid membership order activates once', () => {
  it('activates the tier and grants the DIAMOND coins exactly once', async () => {
    const reader = await registerUser(app);
    const order = (await openMembershipOrder(reader)).json() as { orderId: string };

    const capture = await app.inject({
      method: 'POST',
      url: '/payments/dev-capture',
      headers: reader.auth,
      payload: { orderId: order.orderId },
    });
    expect(capture.statusCode).toBe(200);
    expect(capture.json().status).toBe('membership_activated');

    const wallet = await app.inject({ method: 'GET', url: '/wallet', headers: reader.auth });
    expect(wallet.json().coinBalance).toBe(100);

    const mine = await app.inject({ method: 'GET', url: '/membership', headers: reader.auth });
    expect(mine.json().tier).toBe('DIAMOND');
    expect(mine.json().status).toBe('ACTIVE');

    const replay = await app.inject({
      method: 'POST',
      url: '/payments/dev-capture',
      headers: reader.auth,
      payload: { orderId: order.orderId },
    });
    expect(replay.statusCode).toBe(409);

    const again = await app.inject({
      method: 'POST',
      url: '/membership',
      headers: reader.auth,
      payload: { tier: 'DIAMOND', orderId: order.orderId },
    });
    expect(again.statusCode).toBe(200);

    const walletAfter = await app.inject({ method: 'GET', url: '/wallet', headers: reader.auth });
    expect(walletAfter.json().coinBalance).toBe(100);

    const mineAfter = await app.inject({ method: 'GET', url: '/membership', headers: reader.auth });
    expect(mineAfter.json().expiresAt).toBe(mine.json().expiresAt);
  });

  it('stacks a renewal on the running period instead of resetting it', async () => {
    const reader = await registerUser(app);
    const first = (await openMembershipOrder(reader, 'GOLD')).json() as { orderId: string };
    await app.inject({
      method: 'POST',
      url: '/payments/dev-capture',
      headers: reader.auth,
      payload: { orderId: first.orderId },
    });

    const second = (await openMembershipOrder(reader, 'GOLD')).json() as { orderId: string };
    await app.inject({
      method: 'POST',
      url: '/payments/dev-capture',
      headers: reader.auth,
      payload: { orderId: second.orderId },
    });

    const row = await prisma.membership.findUniqueOrThrow({ where: { userId: reader.id } });
    const days = Math.round((row.expiresAt.getTime() - Date.now()) / DAY);
    expect(days).toBeGreaterThanOrEqual(59);
    expect(days).toBeLessThanOrEqual(60);
  });

  it('rejects an order bought for a different tier', async () => {
    const reader = await registerUser(app);
    const order = (await openMembershipOrder(reader, 'SILVER')).json() as { orderId: string };
    await app.inject({
      method: 'POST',
      url: '/payments/dev-capture',
      headers: reader.auth,
      payload: { orderId: order.orderId },
    });

    const mismatch = await app.inject({
      method: 'POST',
      url: '/membership',
      headers: reader.auth,
      payload: { tier: 'DIAMOND', orderId: order.orderId },
    });
    expect(mismatch.statusCode).toBe(400);
    expect(mismatch.json().error.code).toBe('order_mismatch');
  });
});

describe('the local dev shortcut stays one purchase per call', () => {
  it('activates through the normal fulfillment path', async () => {
    const reader = await registerUser(app);
    const activate = await app.inject({
      method: 'POST',
      url: '/membership',
      headers: reader.auth,
      payload: { tier: 'SILVER' },
    });

    expect(activate.statusCode).toBe(201);
    expect(activate.json().tier).toBe('SILVER');

    const wallet = await app.inject({ method: 'GET', url: '/wallet', headers: reader.auth });
    expect(wallet.json().coinBalance).toBe(0);

    const again = await app.inject({
      method: 'POST',
      url: '/membership',
      headers: reader.auth,
      payload: { tier: 'SILVER' },
    });
    expect(again.statusCode).toBe(200);

    const orders = await prisma.paymentOrder.findMany({ where: { userId: reader.id } });
    expect(orders).toHaveLength(2);
    for (const order of orders) expect(order.status).toBe('CONSUMED');
  });
});

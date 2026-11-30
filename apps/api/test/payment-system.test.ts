import { createHmac } from 'node:crypto';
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

async function newOrder(user: TestUser, payload: Record<string, unknown> = {}): Promise<{
  orderId: string;
  providerOrderId: string;
  provider: string;
}> {
  const response = await app.inject({
    method: 'POST',
    url: '/payments/orders',
    headers: user.auth,
    payload: { packId: 'pack-120', ...payload },
  });
  expect(response.statusCode).toBe(201);
  return response.json() as { orderId: string; providerOrderId: string; provider: string };
}

async function paidOrder(user: TestUser): Promise<string> {
  const order = await newOrder(user);
  const capture = await app.inject({
    method: 'POST',
    url: '/payments/dev-capture',
    headers: user.auth,
    payload: { orderId: order.orderId },
  });
  expect(capture.statusCode).toBe(200);
  return order.orderId;
}

function signed(body: unknown): { payload: string; signature: string } {
  const payload = JSON.stringify(body);
  return {
    payload,
    signature: createHmac('sha256', 'rzp_webhook_secret_dev').update(payload).digest('base64'),
  };
}

describe('payment methods by country and platform', () => {
  it('offers UPI, cards, netbanking and wallets in India', async () => {
    const response = await app.inject({ method: 'GET', url: '/payments/methods?country=IN' });
    expect(response.statusCode).toBe(200);
    const view = response.json();
    expect(view).toMatchObject({
      country: 'IN',
      currency: 'INR',
      provider: 'razorpay',
      storeRequired: false,
      configured: true,
      fallback: false,
    });
    expect(view.methods).toEqual(['UPI', 'CARD', 'NETBANKING', 'WALLET']);
  });

  it('routes an international buyer without a configured rail to the fallback', async () => {
    const response = await app.inject({ method: 'GET', url: '/payments/methods?country=US' });
    const view = response.json();
    expect(view.provider).toBe('razorpay');
    expect(view.fallback).toBe(true);
    expect(view.configured).toBe(true);
  });

  it('tells the native apps to sell through the store', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/payments/methods?country=IN&platform=android',
    });
    expect(response.json()).toMatchObject({
      provider: 'store',
      storeRequired: true,
      methods: ['STORE'],
    });
  });

  it('refuses a gateway order for a native platform', async () => {
    const reader = await registerUser(app);
    const response = await app.inject({
      method: 'POST',
      url: '/payments/orders',
      headers: reader.auth,
      payload: { packId: 'pack-120', platform: 'ios' },
    });
    expect(response.statusCode).toBe(400);
    expect((response.json() as { error: { code: string } }).error.code).toBe(
      'store_billing_required',
    );
  });

  it('stamps the routed country and provider on the order', async () => {
    const reader = await registerUser(app);
    const order = await newOrder(reader, { country: 'AE' });
    const stored = await prisma.paymentOrder.findUniqueOrThrow({ where: { id: order.orderId } });
    expect(stored.country).toBe('AE');
    expect(stored.currency).toBe('INR');
    expect(stored.provider).toBe('razorpay');
    expect(stored.status).toBe('CREATED');
  });
});

describe('pending and failed payments', () => {
  it('moves a created order to pending while the sheet is open', async () => {
    const reader = await registerUser(app);
    const order = await newOrder(reader);

    const pending = await app.inject({
      method: 'POST',
      url: `/payments/orders/${order.orderId}/pending`,
      headers: reader.auth,
    });
    expect(pending.statusCode).toBe(200);
    expect(pending.json().status).toBe('PENDING');

    const status = await app.inject({
      method: 'GET',
      url: `/payments/orders/${order.orderId}`,
      headers: reader.auth,
    });
    expect(status.json().status).toBe('PENDING');
  });

  it('records a failed attempt with the rail’s own reason', async () => {
    const reader = await registerUser(app);
    const order = await newOrder(reader);

    const failed = await app.inject({
      method: 'POST',
      url: `/payments/orders/${order.orderId}/failed`,
      headers: reader.auth,
      payload: { code: 'BAD_REQUEST_ERROR', reason: 'Card declined' },
    });
    expect(failed.json().status).toBe('FAILED');

    const stored = await prisma.paymentOrder.findUniqueOrThrow({ where: { id: order.orderId } });
    expect(stored.failureCode).toBe('BAD_REQUEST_ERROR');
    expect(stored.failureReason).toBe('Card declined');
    expect(stored.failedAt).not.toBeNull();

    const history = await app.inject({
      method: 'GET',
      url: '/payments/orders',
      headers: reader.auth,
    });
    expect(history.json().rows[0]).toMatchObject({
      id: order.orderId,
      status: 'FAILED',
      failureReason: 'Card declined',
    });
  });

  it('never downgrades a paid order when the browser reports a failure', async () => {
    const reader = await registerUser(app);
    const orderId = await paidOrder(reader);

    const failed = await app.inject({
      method: 'POST',
      url: `/payments/orders/${orderId}/failed`,
      headers: reader.auth,
      payload: { reason: 'late report' },
    });
    expect(failed.json().status).toBe('PAID');
    const wallet = await app.inject({ method: 'GET', url: '/wallet', headers: reader.auth });
    expect(wallet.json().coinBalance).toBe(120);
  });

  it('records a failure delivered by the signed webhook', async () => {
    const reader = await registerUser(app);
    const order = await newOrder(reader);
    const { payload, signature } = signed({
      event: 'payment.failed',
      payload: {
        payment: {
          entity: {
            id: 'pay_failed_1',
            order_id: order.providerOrderId,
            error_code: 'GATEWAY_ERROR',
            error_description: 'Bank declined',
          },
        },
      },
    });

    const response = await app.inject({
      method: 'POST',
      url: '/payments/webhook',
      headers: { 'content-type': 'application/json', 'x-razorpay-signature': signature },
      payload,
    });
    expect(response.json()).toMatchObject({ status: 'failed_recorded', orderStatus: 'FAILED' });

    const stored = await prisma.paymentOrder.findUniqueOrThrow({ where: { id: order.orderId } });
    expect(stored.failureCode).toBe('GATEWAY_ERROR');
    expect(stored.failureReason).toBe('Bank declined');
  });

  it('keeps the payment method the rail reported', async () => {
    const reader = await registerUser(app);
    const order = await newOrder(reader);
    const { payload, signature } = signed({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_upi_1',
            order_id: order.providerOrderId,
            amount: 9900,
            method: 'upi',
          },
        },
      },
    });
    await app.inject({
      method: 'POST',
      url: '/payments/webhook',
      headers: { 'content-type': 'application/json', 'x-razorpay-signature': signature },
      payload,
    });

    const stored = await prisma.paymentOrder.findUniqueOrThrow({ where: { id: order.orderId } });
    expect(stored.method).toBe('UPI');
    expect(stored.status).toBe('PAID');
  });
});

describe('refund requests', () => {
  it('lets a buyer ask for a refund once and shows it in the history', async () => {
    const reader = await registerUser(app);
    const orderId = await paidOrder(reader);

    const request = await app.inject({
      method: 'POST',
      url: `/payments/orders/${orderId}/refund`,
      headers: reader.auth,
      payload: { reason: 'Bought the wrong pack' },
    });
    expect(request.statusCode).toBe(200);
    expect(request.json()).toMatchObject({
      id: orderId,
      refundRequestStatus: 'REQUESTED',
      refundRequestReason: 'Bought the wrong pack',
      refundable: false,
    });

    const again = await app.inject({
      method: 'POST',
      url: `/payments/orders/${orderId}/refund`,
      headers: reader.auth,
      payload: { reason: 'Bought the wrong pack' },
    });
    expect(again.statusCode).toBe(409);
    expect((again.json() as { error: { code: string } }).error.code).toBe(
      'refund_request_open',
    );
  });

  it('refuses a request on an unpaid order', async () => {
    const reader = await registerUser(app);
    const order = await newOrder(reader);
    const response = await app.inject({
      method: 'POST',
      url: `/payments/orders/${order.orderId}/refund`,
      headers: reader.auth,
      payload: { reason: 'Changed my mind' },
    });
    expect(response.statusCode).toBe(409);
    expect((response.json() as { error: { code: string } }).error.code).toBe(
      'not_refundable',
    );
  });

  it('approves a request through the finance queue and claws the coins back', async () => {
    const reader = await registerUser(app);
    const finance = await staff('FINANCE');
    const orderId = await paidOrder(reader);

    await app.inject({
      method: 'POST',
      url: `/payments/orders/${orderId}/refund`,
      headers: reader.auth,
      payload: { reason: 'Duplicate charge' },
    });

    const queue = await app.inject({
      method: 'GET',
      url: '/admin/payments?refund=REQUESTED',
      headers: finance.auth,
    });
    expect(queue.json()).toHaveLength(1);
    expect(queue.json()[0].id).toBe(orderId);

    const approve = await app.inject({
      method: 'POST',
      url: `/admin/payments/${orderId}/refund-request/approve`,
      headers: finance.auth,
      payload: { note: 'Verified with the rail' },
    });
    expect(approve.statusCode).toBe(200);
    expect(approve.json()).toMatchObject({
      status: 'REFUNDED',
      refundRequestStatus: 'APPROVED',
      coinsClawedBack: 120,
      shortfallCoins: 0,
    });

    const wallet = await app.inject({ method: 'GET', url: '/wallet', headers: reader.auth });
    expect(wallet.json().coinBalance).toBe(0);

    const stored = await prisma.paymentOrder.findUniqueOrThrow({ where: { id: orderId } });
    expect(stored.refundDecidedBy).toBe(finance.id);
    expect(stored.refundDecisionNote).toBe('Verified with the rail');
  });

  it('rejects a request without moving money', async () => {
    const reader = await registerUser(app);
    const finance = await staff('FINANCE');
    const orderId = await paidOrder(reader);

    await app.inject({
      method: 'POST',
      url: `/payments/orders/${orderId}/refund`,
      headers: reader.auth,
      payload: { reason: 'Changed my mind' },
    });

    const reject = await app.inject({
      method: 'POST',
      url: `/admin/payments/${orderId}/refund-request/reject`,
      headers: finance.auth,
      payload: { note: 'Coins already spent' },
    });
    expect(reject.json()).toMatchObject({ status: 'PAID', refundRequestStatus: 'REJECTED' });

    const wallet = await app.inject({ method: 'GET', url: '/wallet', headers: reader.auth });
    expect(wallet.json().coinBalance).toBe(120);
  });

  it('closes the request with the same guard as a direct refund', async () => {
    const reader = await registerUser(app);
    const finance = await staff('FINANCE');
    const orderId = await paidOrder(reader);
    await app.inject({
      method: 'POST',
      url: `/payments/orders/${orderId}/refund`,
      headers: reader.auth,
      payload: { reason: 'Please refund' },
    });

    const direct = await app.inject({
      method: 'POST',
      url: `/admin/payments/${orderId}/refund`,
      headers: finance.auth,
      payload: { reason: 'Refunded directly' },
    });
    expect(direct.statusCode).toBe(200);

    const approve = await app.inject({
      method: 'POST',
      url: `/admin/payments/${orderId}/refund-request/approve`,
      headers: finance.auth,
      payload: {},
    });
    expect(approve.statusCode).toBe(409);
  });
});

describe('admin payment report', () => {
  it('totals collections, refunds and failures by rail and day', async () => {
    const finance = await staff('FINANCE');
    const reader = await registerUser(app);

    await paidOrder(reader);
    const refundedOrder = await paidOrder(reader);
    await app.inject({
      method: 'POST',
      url: `/admin/payments/${refundedOrder}/refund`,
      headers: finance.auth,
      payload: { reason: 'Customer asked' },
    });
    const failedOrder = await newOrder(reader);
    await app.inject({
      method: 'POST',
      url: `/payments/orders/${failedOrder.orderId}/failed`,
      headers: reader.auth,
      payload: { code: 'BAD_REQUEST_ERROR', reason: 'Card declined' },
    });

    const report = await app.inject({
      method: 'GET',
      url: '/admin/payments/report',
      headers: finance.auth,
    });
    expect(report.statusCode).toBe(200);
    const body = report.json();
    expect(body.collectedPaise).toBe(19800);
    expect(body.refundedPaise).toBe(9900);
    expect(body.netPaise).toBe(9900);
    expect(body.counts.FAILED).toBe(1);
    expect(body.counts.REFUNDED).toBe(1);
    expect(body.byProvider).toEqual([
      { provider: 'razorpay', count: 2, collectedPaise: 19800 },
    ]);
    expect(body.byDay).toHaveLength(1);
    expect(body.byDay[0]).toMatchObject({ collectedPaise: 19800, failed: 1 });
    expect(body.failureRate).toBeCloseTo(1 / 3, 3);
  });

  it('keeps the report away from non-finance staff', async () => {
    const reader = await registerUser(app);
    const response = await app.inject({
      method: 'GET',
      url: '/admin/payments/report',
      headers: reader.auth,
    });
    expect(response.statusCode).toBe(403);
  });
});

describe('payment data', () => {
  it('never stores card data: the schema has no card column and the payload is stripped', async () => {
    const reader = await registerUser(app);
    const response = await app.inject({
      method: 'POST',
      url: '/payments/orders',
      headers: reader.auth,
      payload: {
        packId: 'pack-50',
        cardNumber: '4111111111111111',
        cvv: '123',
        expiry: '12/29',
        cardHolder: 'Test Buyer',
      },
    });
    expect(response.statusCode).toBe(201);
    const orderId = response.json().orderId as string;

    const stored = await prisma.paymentOrder.findUniqueOrThrow({ where: { id: orderId } });
    const serialised = JSON.stringify(stored);
    expect(serialised).not.toContain('4111111111111111');
    expect(serialised).not.toContain('12/29');
    expect(serialised.toLowerCase()).not.toContain('cvv');

    const columns = Object.keys(stored).map((key) => key.toLowerCase());
    for (const forbidden of ['cardnumber', 'cvv', 'cardexpiry', 'cardholder']) {
      expect(columns).not.toContain(forbidden);
    }
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { prisma } from '../src/lib/db.js';
import {
  addChapter,
  createStory,
  makeApp,
  publishStory,
  registerUser,
  resetDb,
  topUp,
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
});

async function adminToken(): Promise<{ authorization: string }> {
  const admin = await registerUser(app);
  await prisma.user.update({ where: { id: admin.id }, data: { role: 'ADMIN' } });
  return admin.auth;
}

describe('admin panel api', () => {
  it('rejects readers', async () => {
    const reader = await registerUser(app);
    const response = await app.inject({
      method: 'GET',
      url: '/admin/overview',
      headers: reader.auth,
    });
    expect(response.statusCode).toBe(403);
  });

  it('summarises users, content and revenue', async () => {
    const admin = await adminToken();
    const writer = await registerUser(app, { role: 'WRITER' });
    const reader = await registerUser(app);
    const story = await createStory(app, writer);
    await addChapter(app, writer, story.id);
    await publishStory(app, writer, story.id);
    await topUp(app, reader, 'pack-120');

    const response = await app.inject({
      method: 'GET',
      url: '/admin/overview',
      headers: admin,
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.users.total).toBe(3);
    expect(body.users.writers).toBe(1);
    expect(body.content.publishedStories).toBe(1);
    expect(body.revenue.ordersPaid).toBe(1);
    expect(body.revenue.coinsSold).toBe(120);
    expect(body.revenue.grossPaise).toBe(9900);
    expect(body.series).toHaveLength(14);
  });

  it('lists users, stories and payments', async () => {
    const admin = await adminToken();
    const writer = await registerUser(app, { role: 'WRITER', displayName: 'Qisso Lekhak' });
    const story = await createStory(app, writer, { title: 'चाँद की गली' });
    await addChapter(app, writer, story.id);
    await publishStory(app, writer, story.id);

    const users = await app.inject({ method: 'GET', url: '/admin/users', headers: admin });
    expect(users.statusCode).toBe(200);
    expect(users.json().length).toBe(2);

    const stories = await app.inject({
      method: 'GET',
      url: '/admin/stories?status=PUBLISHED',
      headers: admin,
    });
    expect(stories.json()[0].title).toBe('चाँद की गली');

    const payments = await app.inject({ method: 'GET', url: '/admin/payments', headers: admin });
    expect(payments.statusCode).toBe(200);
  });

  it('bans a user and takes a story down', async () => {
    const admin = await adminToken();
    const writer = await registerUser(app, { role: 'WRITER' });
    const story = await createStory(app, writer);
    await addChapter(app, writer, story.id);
    await publishStory(app, writer, story.id);

    const ban = await app.inject({
      method: 'PATCH',
      url: `/admin/users/${writer.id}`,
      headers: admin,
      payload: { banned: true },
    });
    expect(ban.statusCode).toBe(200);
    expect(ban.json().banned).toBe(true);

    const takedown = await app.inject({
      method: 'PATCH',
      url: `/admin/stories/${story.id}`,
      headers: admin,
      payload: { status: 'ARCHIVED' },
    });
    expect(takedown.json().status).toBe('ARCHIVED');

    const discover = await app.inject({ method: 'GET', url: '/stories?limit=10' });
    expect(discover.json().items).toHaveLength(0);
  });

  it('moves a payout through processing to paid', async () => {
    const admin = await adminToken();
    const writer = await registerUser(app, { role: 'WRITER' });
    const payout = await prisma.payoutRequest.create({
      data: {
        authorId: writer.id,
        coins: 500,
        status: 'REQUESTED',
        bankAccountMasked: '****1234',
        ifsc: 'HDFC0001234',
        accountHolderName: 'Qisso Lekhak',
      },
    });

    const list = await app.inject({ method: 'GET', url: '/admin/payouts', headers: admin });
    expect(list.json()).toHaveLength(1);

    const processing = await app.inject({
      method: 'PATCH',
      url: `/admin/payouts/${payout.id}`,
      headers: admin,
      payload: { status: 'PROCESSING' },
    });
    expect(processing.json().status).toBe('PROCESSING');

    // Marking a payout paid now requires the bank reference that proves it landed.
    const missingUtr = await app.inject({
      method: 'PATCH',
      url: `/admin/payouts/${payout.id}`,
      headers: admin,
      payload: { status: 'PAID' },
    });
    expect(missingUtr.statusCode).toBe(409);

    const paid = await app.inject({
      method: 'POST',
      url: `/admin/payouts/${payout.id}/pay`,
      headers: admin,
      payload: { utr: 'HDFC0000123456' },
    });
    expect(paid.json().status).toBe('PAID');
    expect(paid.json().utr).toBe('HDFC0000123456');
    const stored = await prisma.payoutRequest.findUniqueOrThrow({ where: { id: payout.id } });
    expect(stored.processedAt).not.toBeNull();
  });
});

describe('password change', () => {
  it('updates the password and allows signing in with it', async () => {
    const user = await registerUser(app, { email: 'password@qisso.test', password: 'password123' });
    const response = await app.inject({
      method: 'POST',
      url: '/me/password',
      headers: user.auth,
      payload: { currentPassword: 'password123', newPassword: 'newpassword456' },
    });
    expect(response.statusCode).toBe(200);

    const login = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: 'password@qisso.test', password: 'newpassword456' },
    });
    expect(login.statusCode).toBe(200);
  });

  it('rejects a wrong current password', async () => {
    const user = await registerUser(app, { email: 'wrong@qisso.test', password: 'password123' });
    const response = await app.inject({
      method: 'POST',
      url: '/me/password',
      headers: user.auth,
      payload: { currentPassword: 'not-the-password', newPassword: 'newpassword456' },
    });
    expect(response.statusCode).toBe(401);
  });
});

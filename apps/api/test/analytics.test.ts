import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { config } from '../src/config.js';
import { prisma } from '../src/lib/db.js';
import { addChapter, makeApp, publishStory, registerUser, resetDb } from './helpers.js';

let app: FastifyInstance;

beforeAll(async () => {
  app = await makeApp();
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

async function publishedStory() {
  const writer = await registerUser(app, { role: 'WRITER', displayName: 'वेरिफ़ाइड लेखक' });
  const created = await app.inject({
    method: 'POST',
    url: '/stories',
    headers: writer.auth,
    payload: {
      title: 'साझा कहानी',
      description: 'एक कहानी जिसे पाठक साझा करते हैं।',
      language: 'hi',
      categories: ['drama', 'social', 'life'],
    },
  });
  const story = created.json() as { id: string; slug: string };
  await addChapter(app, writer, story.id);
  await publishStory(app, writer, story.id);
  return { writer, story };
}

describe('share counter', () => {
  it('counts a share by id and by slug and exposes it on the story', async () => {
    await resetDb();
    const { story } = await publishedStory();

    const byId = await app.inject({ method: 'POST', url: `/stories/${story.id}/share` });
    expect(byId.statusCode).toBe(200);
    expect(byId.json()).toEqual({ shareCount: 1 });

    const bySlug = await app.inject({
      method: 'POST',
      url: `/stories/${story.slug}/share`,
      payload: { channel: 'native' },
    });
    expect(bySlug.json()).toEqual({ shareCount: 2 });

    const detail = await app.inject({ method: 'GET', url: `/stories/${story.slug}` });
    expect((detail.json() as { shareCount: number }).shareCount).toBe(2);
  });

  it('404s for an unknown story', async () => {
    await resetDb();
    const response = await app.inject({ method: 'POST', url: '/stories/does-not-exist/share' });
    expect(response.statusCode).toBe(404);
  });
});

describe('comment counter', () => {
  it('increments the story comment count when a review is posted', async () => {
    await resetDb();
    const { story } = await publishedStory();
    const reader = await registerUser(app);

    await app.inject({
      method: 'POST',
      url: `/stories/${story.id}/comments`,
      headers: reader.auth,
      payload: { body: 'बहुत अच्छी कहानी है।' },
    });

    const detail = await app.inject({ method: 'GET', url: `/stories/${story.slug}` });
    expect((detail.json() as { commentCount: number }).commentCount).toBe(1);
  });
});

describe('blue tick', () => {
  it('lets an admin verify a writer and shows the tick publicly', async () => {
    await resetDb();
    const { writer, story } = await publishedStory();
    const adminUser = await registerUser(app);
    await prisma.user.update({ where: { id: adminUser.id }, data: { role: 'ADMIN' } });
    const admin = { auth: adminUser.auth };

    const before = await app.inject({ method: 'GET', url: `/stories/${story.slug}` });
    expect((before.json() as { author: { verified: boolean } }).author.verified).toBe(false);

    const grant = await app.inject({
      method: 'POST',
      url: `/admin/users/${writer.id}/verify`,
      headers: admin.auth,
      payload: { verified: true },
    });
    expect(grant.statusCode).toBe(200);
    expect(grant.json()).toEqual({ id: writer.id, verified: true, verifiedTier: 'SILVER' });

    const after = await app.inject({ method: 'GET', url: `/stories/${story.slug}` });
    expect((after.json() as { author: { verified: boolean } }).author.verified).toBe(true);

    const audit = await prisma.auditLog.findFirst({ where: { action: 'USER_VERIFIED' } });
    expect(audit?.targetId).toBe(writer.id);

    const revoke = await app.inject({
      method: 'POST',
      url: `/admin/users/${writer.id}/verify`,
      headers: admin.auth,
      payload: { verified: false },
    });
    expect(revoke.json()).toEqual({ id: writer.id, verified: false, verifiedTier: null });
  });

  it('rejects a non-admin', async () => {
    await resetDb();
    const { writer } = await publishedStory();
    const reader = await registerUser(app);
    const response = await app.inject({
      method: 'POST',
      url: `/admin/users/${writer.id}/verify`,
      headers: reader.auth,
      payload: { verified: true },
    });
    expect(response.statusCode).toBe(403);
  });
});

describe('ad impressions', () => {
  it('records an impression per placement and reports it to the author', async () => {
    await resetDb();
    const { writer, story } = await publishedStory();

    const recorded = await app.inject({
      method: 'POST',
      url: '/ads/impression',
      payload: { placement: 'chapter-end', storyId: story.id },
    });
    expect(recorded.statusCode).toBe(200);
    expect(recorded.json()).toEqual({ status: 'recorded' });

    await app.inject({
      method: 'POST',
      url: '/ads/impression',
      payload: { placement: 'explore' },
    });

    const analytics = await app.inject({
      method: 'GET',
      url: '/me/analytics',
      headers: writer.auth,
    });
    expect(analytics.statusCode).toBe(200);
    const body = analytics.json() as {
      totals: { adImpressions: number };
      adPlacements: Array<{ placement: string; impressions: number }>;
    };
    expect(body.totals.adImpressions).toBe(1);
    expect(body.adPlacements[0]).toEqual({ placement: 'chapter-end', impressions: 1 });
  });

  it('rejects an unknown placement', async () => {
    await resetDb();
    const response = await app.inject({
      method: 'POST',
      url: '/ads/impression',
      payload: { placement: 'billboard' },
    });
    expect(response.statusCode).toBe(400);
  });
});

describe('author analytics', () => {
  it('sums views, shares, comments and likes per story', async () => {
    await resetDb();
    const { writer, story } = await publishedStory();
    const reader = await registerUser(app);

    await app.inject({ method: 'POST', url: `/stories/${story.id}/share` });
    await app.inject({
      method: 'POST',
      url: `/stories/${story.id}/comments`,
      headers: reader.auth,
      payload: { body: 'शानदार!' },
    });
    await app.inject({
      method: 'POST',
      url: `/stories/${story.id}/like`,
      headers: reader.auth,
    });

    const response = await app.inject({
      method: 'GET',
      url: '/me/analytics',
      headers: writer.auth,
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as {
      totals: { stories: number; shares: number; comments: number; likes: number };
      stories: Array<{ storyId: string; shares: number; comments: number }>;
      daily: unknown[];
    };
    expect(body.totals.stories).toBe(1);
    expect(body.totals.shares).toBe(1);
    expect(body.totals.comments).toBe(1);
    expect(body.totals.likes).toBe(1);
    expect(body.stories[0]?.storyId).toBe(story.id);
    expect(body.daily).toHaveLength(14);
  });

  it('requires authentication', async () => {
    await resetDb();
    const response = await app.inject({ method: 'GET', url: '/me/analytics' });
    expect(response.statusCode).toBe(401);
  });
});

describe('razorpay verification', () => {
  function sign(orderId: string, paymentId: string): string {
    return createHmac('sha256', config.razorpay.keySecret)
      .update(`${orderId}|${paymentId}`)
      .digest('base64');
  }

  it('credits coins only for a matching signature', async () => {
    await resetDb();
    const reader = await registerUser(app);
    const order = await app.inject({
      method: 'POST',
      url: '/payments/orders',
      headers: reader.auth,
      payload: { packId: 'pack-120' },
    });
    expect(order.statusCode).toBe(201);
    const created = order.json() as {
      orderId: string;
      providerOrderId: string;
      coins: number;
    };

    const bad = await app.inject({
      method: 'POST',
      url: '/payments/verify',
      headers: reader.auth,
      payload: {
        orderId: created.orderId,
        paymentId: 'pay_test_1',
        signature: 'not-a-signature',
      },
    });
    expect(bad.statusCode).toBe(400);

    const good = await app.inject({
      method: 'POST',
      url: '/payments/verify',
      headers: reader.auth,
      payload: {
        orderId: created.orderId,
        paymentId: 'pay_test_1',
        signature: sign(created.providerOrderId, 'pay_test_1'),
      },
    });
    expect(good.statusCode).toBe(200);
    const body = good.json() as { status: string; coins: number; wallet: { coinBalance: number } };
    expect(body.status).toBe('credited');
    expect(body.coins).toBe(created.coins);
    expect(body.wallet.coinBalance).toBe(created.coins);

    const replay = await app.inject({
      method: 'POST',
      url: '/payments/verify',
      headers: reader.auth,
      payload: {
        orderId: created.orderId,
        paymentId: 'pay_test_1',
        signature: sign(created.providerOrderId, 'pay_test_1'),
      },
    });
    expect((replay.json() as { status: string }).status).toBe('already_paid');

    const status = await app.inject({
      method: 'GET',
      url: `/payments/orders/${created.orderId}`,
      headers: reader.auth,
    });
    expect((status.json() as { status: string }).status).toBe('PAID');
  });

  it("refuses to verify another user's order", async () => {
    await resetDb();
    const buyer = await registerUser(app);
    const other = await registerUser(app);
    const order = await app.inject({
      method: 'POST',
      url: '/payments/orders',
      headers: buyer.auth,
      payload: { packId: 'pack-120' },
    });
    const created = order.json() as { orderId: string; providerOrderId: string };

    const response = await app.inject({
      method: 'POST',
      url: '/payments/verify',
      headers: other.auth,
      payload: {
        orderId: created.orderId,
        paymentId: 'pay_test_2',
        signature: sign(created.providerOrderId, 'pay_test_2'),
      },
    });
    expect(response.statusCode).toBe(403);
  });
});

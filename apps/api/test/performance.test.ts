import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { prisma } from '../src/lib/db.js';
import { createStory, makeApp, publishStory, addChapter, registerUser, resetDb } from './helpers.js';

/**
 * PRD §46: the reads that every screen makes are served from a cache, a write drops
 * the entry it invalidates, and no public list can be asked for an unbounded page.
 */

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

describe('cached reference data (PRD §46)', () => {
  it('builds the signed-out home feed once for every visitor', async () => {
    const author = await registerUser(app);
    const story = await createStory(app, author);
    await addChapter(app, author, story.id);
    await publishStory(app, author, story.id);

    const first = await app.inject({ method: 'GET', url: '/home' });
    expect(first.statusCode).toBe(200);

    // A work published a moment later is not on the shelf yet: the second visitor
    // is served the copy the first one paid for.
    const later = await createStory(app, author, { title: 'देर से आई कहानी' });
    await addChapter(app, author, later.id);
    await publishStory(app, author, later.id);

    const second = await app.inject({ method: 'GET', url: '/home' });
    expect(second.statusCode).toBe(200);
    expect(second.json()).toEqual(first.json());
  });

  it('never hands the shared copy to a signed-in reader', async () => {
    const reader = await registerUser(app);
    await app.inject({ method: 'GET', url: '/home' });
    await app.inject({
      method: 'PATCH',
      url: '/me/home',
      headers: reader.auth,
      payload: { hiddenSections: ['communityPosts'] },
    });

    const mine = await app.inject({ method: 'GET', url: '/home', headers: reader.auth });
    if (mine.statusCode !== 200) {
      // surface the server-side cause, which the client body hides
      const direct = await app.inject({ method: 'GET', url: '/me/home', headers: reader.auth });
      throw new Error(`home failed: ${mine.body} | prefs: ${direct.body}`);
    }
    expect(mine.statusCode).toBe(200);
    expect(mine.json().hiddenSections).toContain('communityPosts');
  });

  it('serves the shelf catalogue from the cache and drops it when a shelf changes', async () => {
    const before = await app.inject({ method: 'GET', url: '/categories' });
    expect(before.statusCode).toBe(200);
    const slug = before.json().all[0].slug as string;

    const admin = await registerUser(app);
    await prisma.user.update({ where: { id: admin.id }, data: { role: 'ADMIN' } });

    const renamed = await app.inject({
      method: 'PATCH',
      url: `/admin/categories/${slug}`,
      headers: admin.auth,
      payload: { label: 'नया नाम' },
    });
    expect(renamed.statusCode).toBe(200);

    const after = await app.inject({ method: 'GET', url: '/categories' });
    const row = after.json().all.find((item: { slug: string }) => item.slug === slug);
    expect(row.label).toBe('नया नाम');
  });

  it('serves coin packs from the cache', async () => {
    const first = await app.inject({ method: 'GET', url: '/coin-packs' });
    expect(first.statusCode).toBe(200);

    await prisma.coinPack.create({
      data: { id: 'pack-late', coins: 999, priceInPaise: 99900, label: 'Late pack', active: true },
    });

    const second = await app.inject({ method: 'GET', url: '/coin-packs' });
    expect(second.json()).toEqual(first.json());
    expect(second.json().some((pack: { id: string }) => pack.id === 'pack-late')).toBe(false);
  });
});

describe('page size is bounded (PRD §46)', () => {
  it('refuses a recommendation page larger than the rail size', async () => {
    const res = await app.inject({ method: 'GET', url: '/recommendations?limit=5000' });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('validation_failed');
  });

  it('caps a search page', async () => {
    const res = await app.inject({ method: 'GET', url: '/search?q=कहानी&limit=5000' });
    expect(res.statusCode).toBe(400);
  });

  it('clamps the notification list instead of trusting the caller', async () => {
    const user = await registerUser(app);
    await prisma.notification.createMany({
      data: Array.from({ length: 120 }, (_, index) => ({
        userId: user.id,
        type: 'SYSTEM',
        title: `row ${index}`,
        titleKey: 'notifTest',
      })),
    });

    const res = await app.inject({
      method: 'GET',
      url: '/notifications?limit=5000',
      headers: user.auth,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().length).toBe(100);
  });
});

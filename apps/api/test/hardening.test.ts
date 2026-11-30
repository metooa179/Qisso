import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { config } from '../src/config.js';
import { prisma } from '../src/lib/db.js';
import {
  createStory,
  makeApp,
  registerUser,
  resetDb,
  seedStoryWithPremiumChapter,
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

describe('failure reporting', () => {
  it('keeps exception text out of a 500 even when NODE_ENV is not production', async () => {
    expect(config.isProduction).toBe(false);
    expect(config.exposeErrorDetails).toBe(false);

    const probe = await buildApp({ logger: false });
    probe.get('/__boom', async () => {
      throw new Error('Invalid `prisma.story.findMany()` at /srv/qisso/dev.db: SELECT * FROM "Story"');
    });
    await probe.ready();
    try {
      const res = await probe.inject({ method: 'GET', url: '/__boom' });
      expect(res.statusCode).toBe(500);
      const body = res.json();
      expect(body.error).toMatchObject({
        code: 'internal_error',
        message: 'Something went wrong',
      });
      // The id is the only extra field: it lets support find the log line.
      expect(Object.keys(body.error).sort()).toEqual(['code', 'message', 'requestId']);
      expect(res.body).not.toContain('SELECT');
      expect(res.body).not.toContain('/srv/qisso');
    } finally {
      await probe.close();
    }
  });
});

async function staff(role: 'ADMIN' | 'MODERATOR'): Promise<{ id: string; auth: { authorization: string } }> {
  const user = await registerUser(app);
  await prisma.user.update({ where: { id: user.id }, data: { role } });
  return user;
}

describe('concurrent chapter unlocks', () => {
  it('survives a double tap without a 500 and charges once', async () => {
    const { premiumChapterId } = await seedStoryWithPremiumChapter(app, 20);
    const reader = await registerUser(app);
    await topUp(app, reader, 'pack-120');

    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        app.inject({
          method: 'POST',
          url: `/chapters/${premiumChapterId}/unlock`,
          headers: reader.auth,
        }),
      ),
    );
    const codes = results.map((r) => r.statusCode);
    expect(codes).not.toContain(500);
    expect(codes.filter((code) => code === 200).length).toBeGreaterThan(0);

    const unlocks = await prisma.unlock.count({
      where: { userId: reader.id, chapterId: premiumChapterId },
    });
    expect(unlocks).toBe(1);

    const spent = await prisma.coinTransaction.findMany({
      where: { userId: reader.id, type: 'UNLOCK' },
    });
    expect(spent).toHaveLength(1);
    expect(spent.at(0)?.delta).toBe(-20);
  });
});

describe('verified badges', () => {
  it('lets a moderator hand out a silver tick but not a diamond one', async () => {
    const moderator = await staff('MODERATOR');
    const author = await registerUser(app, { role: 'WRITER' });

    const silver = await app.inject({
      method: 'POST',
      url: `/admin/users/${author.id}/verify`,
      headers: moderator.auth,
      payload: { verified: true, tier: 'SILVER' },
    });
    expect(silver.statusCode).toBe(200);
    expect((silver.json() as { verifiedTier: string }).verifiedTier).toBe('SILVER');

    const diamond = await app.inject({
      method: 'POST',
      url: `/admin/users/${author.id}/verify`,
      headers: moderator.auth,
      payload: { verified: true, tier: 'DIAMOND' },
    });
    expect(diamond.statusCode).toBe(403);

    const patch = await app.inject({
      method: 'PATCH',
      url: `/admin/users/${author.id}`,
      headers: moderator.auth,
      payload: { verifiedTier: 'GOLD' },
    });
    expect(patch.statusCode).toBe(403);

    const row = await prisma.user.findUniqueOrThrow({ where: { id: author.id } });
    expect(row.verifiedTier).toBe('SILVER');
  });

  it('lets an admin hand out a premium tier', async () => {
    const admin = await staff('ADMIN');
    const author = await registerUser(app, { role: 'WRITER' });

    const diamond = await app.inject({
      method: 'POST',
      url: `/admin/users/${author.id}/verify`,
      headers: admin.auth,
      payload: { verified: true, tier: 'DIAMOND' },
    });
    expect(diamond.statusCode).toBe(200);

    const patch = await app.inject({
      method: 'PATCH',
      url: `/admin/users/${author.id}`,
      headers: admin.auth,
      payload: { verifiedTier: 'GOLD' },
    });
    expect(patch.statusCode).toBe(200);
    expect((patch.json() as { verifiedTier: string }).verifiedTier).toBe('GOLD');
  });
});

describe('bounded reads', () => {
  it('pages the writer shelf instead of loading every story', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    for (let index = 0; index < 3; index += 1) {
      await createStory(app, writer, { title: `कहानी ${index + 1}` });
    }

    const first = await app.inject({
      method: 'GET',
      url: '/me/stories?limit=2',
      headers: writer.auth,
    });
    expect(first.statusCode).toBe(200);
    const page = first.json() as Array<{ id: string }>;
    expect(page).toHaveLength(2);
    const cursor = page.at(1)?.id ?? '';

    const next = await app.inject({
      method: 'GET',
      url: `/me/stories?limit=2&cursor=${cursor}`,
      headers: writer.auth,
    });
    const rest = next.json() as Array<{ id: string }>;
    expect(rest).toHaveLength(1);
    expect(rest.at(0)?.id).not.toBe(page.at(0)?.id);
  });

  it('keeps the fourteen day analytics series bounded and exact', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    const story = await createStory(app, writer);
    const reader = await registerUser(app);

    await app.inject({
      method: 'POST',
      url: `/stories/${story.id}/comments`,
      headers: reader.auth,
      payload: { body: 'बहुत अच्छी कहानी' },
    });

    const response = await app.inject({ method: 'GET', url: '/me/analytics', headers: writer.auth });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { daily: Array<{ day: string; comments: number }> };
    expect(body.daily).toHaveLength(14);
    const today = body.daily.at(-1);
    expect(today?.comments).toBe(1);
    expect(body.daily.reduce((sum, row) => sum + row.comments, 0)).toBe(1);
  });
});

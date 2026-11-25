import { afterAll, beforeEach, describe, expect, it } from 'vitest';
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

beforeEach(async () => {
  app = await makeApp();
  await resetDb();
});

afterAll(async () => {
  await prisma.$disconnect();
});

async function profileOf(user: { auth: { authorization: string } }) {
  const response = await app.inject({ method: 'GET', url: '/me/profile', headers: user.auth });
  expect(response.statusCode).toBe(200);
  return response.json() as {
    followerCount: number;
    followingCount: number;
    publishedStoryCount: number;
    draftStoryCount: number;
    postCount: number;
    totalReads: number;
    readStoryCount: number;
    weekReads: number;
    coinBalance: number;
    supportCoins: number;
    membership: { tier: string | null; status: string | null };
  };
}

describe('my profile', () => {
  it('counts followers, published works, posts and reads for the signed-in author', async () => {
    const writer = await registerUser(app, { role: 'WRITER', displayName: 'लेखक' });
    const reader = await registerUser(app, { displayName: 'पाठक' });

    const story = await createStory(app, writer);
    await createStory(app, writer, { title: 'दूसरी कहानी, अभी अधूरी' });
    await addChapter(app, writer, story.id);
    await publishStory(app, writer, story.id);

    await app.inject({
      method: 'POST',
      url: `/writers/${writer.id}/follow`,
      headers: reader.auth,
    });
    await app.inject({
      method: 'POST',
      url: '/posts',
      headers: writer.auth,
      payload: { body: 'आज नया अध्याय लिखा।' },
    });
    await app.inject({ method: 'GET', url: `/stories/${story.id}/chapters/1`, headers: reader.auth });

    const writerProfile = await profileOf(writer);
    expect(writerProfile.followerCount).toBe(1);
    expect(writerProfile.publishedStoryCount).toBe(1);
    expect(writerProfile.draftStoryCount).toBe(1);
    expect(writerProfile.postCount).toBe(1);
    expect(writerProfile.totalReads).toBe(1);
    expect(writerProfile.membership).toEqual({
      tier: null,
      status: null,
      daysRemaining: null,
      expiresAt: null,
    });

    const readerProfile = await profileOf(reader);
    expect(readerProfile.followingCount).toBe(1);
    expect(readerProfile.readStoryCount).toBe(1);
    expect(readerProfile.weekReads).toBe(1);
    expect(readerProfile.totalReads).toBe(0);
  });

  it('lists supporters across stories and exposes the membership snapshot', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    const reader = await registerUser(app);
    const story = await createStory(app, writer);
    await addChapter(app, writer, story.id);
    await publishStory(app, writer, story.id);
    await topUp(app, reader);

    const gift = await app.inject({
      method: 'POST',
      url: `/stories/${story.id}/gift`,
      headers: reader.auth,
      payload: { coins: 20, message: 'शानदार अध्याय' },
    });
    expect(gift.statusCode).toBe(200);

    await app.inject({
      method: 'POST',
      url: '/membership',
      headers: writer.auth,
      payload: { tier: 'GOLD' },
    });

    const supporters = await app.inject({
      method: 'GET',
      url: '/me/supporters',
      headers: writer.auth,
    });
    expect(supporters.statusCode).toBe(200);
    const rows = supporters.json() as Array<{ userId: string; coins: number }>;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.userId).toBe(reader.id);
    expect(rows[0]!.coins).toBe(20);

    const profile = await profileOf(writer);
    expect(profile.supportCoins).toBe(20);
    expect(profile.membership.tier).toBe('GOLD');
    expect(profile.membership.status).toBe('ACTIVE');
  });

  it('filters the feed by author for the profile tab', async () => {
    const writer = await registerUser(app);
    const other = await registerUser(app);
    await app.inject({
      method: 'POST',
      url: '/posts',
      headers: writer.auth,
      payload: { body: 'मेरी पोस्ट' },
    });
    await app.inject({
      method: 'POST',
      url: '/posts',
      headers: other.auth,
      payload: { body: 'दूसरे की पोस्ट' },
    });

    const mine = await app.inject({
      method: 'GET',
      url: `/posts?authorId=${writer.id}`,
      headers: writer.auth,
    });
    const rows = mine.json() as Array<{ body: string }>;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.body).toBe('मेरी पोस्ट');
  });
});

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

describe('reactions', () => {
  it('toggles a like and keeps the counter honest', async () => {
    const { story } = await seedStoryWithPremiumChapter(app);
    const reader = await registerUser(app);

    const like = await app.inject({ method: 'POST', url: `/stories/${story.id}/like`, headers: reader.auth });
    expect(like.json()).toEqual({ liked: true, likeCount: 1 });

    const unlike = await app.inject({ method: 'POST', url: `/stories/${story.id}/like`, headers: reader.auth });
    expect(unlike.json()).toEqual({ liked: false, likeCount: 0 });
  });

  it('averages ratings and updates an existing one without double counting', async () => {
    const { story } = await seedStoryWithPremiumChapter(app);
    const a = await registerUser(app);
    const b = await registerUser(app);

    await app.inject({ method: 'POST', url: `/stories/${story.id}/rating`, headers: a.auth, payload: { stars: 5 } });
    const second = await app.inject({
      method: 'POST',
      url: `/stories/${story.id}/rating`,
      headers: b.auth,
      payload: { stars: 3 },
    });
    expect(second.json()).toMatchObject({ ratingAverage: 4, ratingCount: 2 });

    const changed = await app.inject({
      method: 'POST',
      url: `/stories/${story.id}/rating`,
      headers: b.auth,
      payload: { stars: 5 },
    });
    expect(changed.json()).toMatchObject({ ratingAverage: 5, ratingCount: 2 });
  });

  it('rejects a rating outside 1..5', async () => {
    const { story } = await seedStoryWithPremiumChapter(app);
    const reader = await registerUser(app);
    const response = await app.inject({
      method: 'POST',
      url: `/stories/${story.id}/rating`,
      headers: reader.auth,
      payload: { stars: 9 },
    });
    expect(response.statusCode).toBe(400);
  });

  it('posts and lists comments newest first', async () => {
    const { story } = await seedStoryWithPremiumChapter(app);
    const reader = await registerUser(app);

    await app.inject({
      method: 'POST',
      url: `/stories/${story.id}/comments`,
      headers: reader.auth,
      payload: { body: 'पहली टिप्पणी' },
    });
    await app.inject({
      method: 'POST',
      url: `/stories/${story.id}/comments`,
      headers: reader.auth,
      payload: { body: 'दूसरी टिप्पणी' },
    });

    const list = await app.inject({ method: 'GET', url: `/stories/${story.id}/comments` });
    const items = list.json().items as Array<{ body: string }>;
    expect(items.map((c) => c.body)).toEqual(['दूसरी टिप्पणी', 'पहली टिप्पणी']);
  });

  it('follows and unfollows a writer', async () => {
    const { writer } = await seedStoryWithPremiumChapter(app);
    const reader = await registerUser(app);

    const follow = await app.inject({
      method: 'POST',
      url: `/writers/${writer.id}/follow`,
      headers: reader.auth,
    });
    expect(follow.json()).toEqual({ following: true, followerCount: 1 });

    const unfollow = await app.inject({
      method: 'POST',
      url: `/writers/${writer.id}/follow`,
      headers: reader.auth,
    });
    expect(unfollow.json()).toEqual({ following: false, followerCount: 0 });
  });

  it('refuses self-follow', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    const response = await app.inject({
      method: 'POST',
      url: `/writers/${writer.id}/follow`,
      headers: writer.auth,
    });
    expect(response.statusCode).toBe(409);
  });

  it('gifts coins to a writer and splits them 70/30', async () => {
    const { writer, story } = await seedStoryWithPremiumChapter(app);
    const reader = await registerUser(app);
    await topUp(app, reader, 'pack-120');

    const gift = await app.inject({
      method: 'POST',
      url: `/stories/${story.id}/gift`,
      headers: reader.auth,
      payload: { coins: 10, message: 'बहुत सुंदर कहानी' },
    });
    expect(gift.statusCode).toBe(200);
    expect(gift.json().wallet.coinBalance).toBe(110);

    const earning = await prisma.authorEarning.findFirst({ where: { authorId: writer.id, source: 'GIFT' } });
    expect(earning?.authorCoins).toBe(7);
    expect(earning?.platformCoins).toBe(3);
  });

  it('prices a sticker on the server and records it for the supporters wall', async () => {
    const { story } = await seedStoryWithPremiumChapter(app);
    const reader = await registerUser(app);
    await topUp(app, reader, 'pack-120');

    const gift = await app.inject({
      method: 'POST',
      url: `/stories/${story.id}/gift`,
      headers: reader.auth,
      payload: { giftId: 'best-seller', coins: 1 },
    });
    expect(gift.statusCode).toBe(200);
    expect(gift.json().wallet.coinBalance).toBe(100);

    const stickers = await app.inject({
      method: 'GET',
      url: `/stories/${story.id}/gifters`,
      headers: reader.auth,
    });
    expect(stickers.statusCode).toBe(200);
    const [entry] = stickers.json() as Array<{ coins: number; giftId: string; art: string; supporter: { displayName: string } }>;
    expect(entry?.coins).toBe(20);
    expect(entry?.giftId).toBe('best-seller');
    expect(entry?.art).toBe('crown');
    expect(entry?.supporter.displayName).toBeTruthy();
  });

  it('rejects an unknown sticker and any single gift above the Rs 1000 ceiling', async () => {
    const { story } = await seedStoryWithPremiumChapter(app);
    const reader = await registerUser(app);
    await topUp(app, reader, 'pack-700');

    const unknown = await app.inject({
      method: 'POST',
      url: `/stories/${story.id}/gift`,
      headers: reader.auth,
      payload: { giftId: 'does-not-exist' },
    });
    expect(unknown.statusCode).toBe(400);

    const tooBig = await app.inject({
      method: 'POST',
      url: `/stories/${story.id}/gift`,
      headers: reader.auth,
      payload: { coins: 1001 },
    });
    expect(tooBig.statusCode).toBe(400);
  });

  it('will not gift more coins than the reader owns', async () => {
    const { story } = await seedStoryWithPremiumChapter(app);
    const reader = await registerUser(app);
    const response = await app.inject({
      method: 'POST',
      url: `/stories/${story.id}/gift`,
      headers: reader.auth,
      payload: { coins: 50 },
    });
    expect(response.statusCode).toBe(402);
  });
});

describe('library', () => {
  it('remembers the last chapter a reader opened', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    const story = await createStory(app, writer);
    await addChapter(app, writer, story.id, { title: 'एक' });
    await addChapter(app, writer, story.id, { title: 'दो' });
    await publishStory(app, writer, story.id);

    const reader = await registerUser(app);
    await app.inject({ method: 'GET', url: `/stories/${story.id}/chapters/2`, headers: reader.auth });

    const library = await app.inject({ method: 'GET', url: '/me/library', headers: reader.auth });
    const items = library.json() as Array<{ lastChapter: { index: number } }>;
    expect(items).toHaveLength(1);
    expect(items[0]?.lastChapter.index).toBe(2);
  });
});

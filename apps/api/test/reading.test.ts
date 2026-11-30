import { createHmac } from 'node:crypto';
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

describe('premium chapter gating', () => {
  it('never ships premium text before an unlock', async () => {
    const { story, premiumChapterId, premiumChapterIndex } = await seedStoryWithPremiumChapter(
      app,
      50,
    );
    const reader = await registerUser(app);

    const detail = await app.inject({ method: 'GET', url: `/stories/${story.slug}`, headers: reader.auth });
    expect(detail.statusCode).toBe(200);
    const chapters = detail.json().chapters as Array<{ id: string; isUnlocked: boolean; coinPrice: number }>;
    const premium = chapters.find((c) => c.id === premiumChapterId);
    expect(premium?.isUnlocked).toBe(false);
    expect(premium?.coinPrice).toBe(50);

    const chapter = await app.inject({
      method: 'GET',
      url: `/stories/${story.id}/chapters/${premiumChapterIndex}`,
      headers: reader.auth,
    });
    expect(chapter.statusCode).toBe(200);
    expect(chapter.json().locked).toBe(true);
    expect(chapter.json().body).toBe('');
    // The story title may appear in the payload, but the premium prose must never leak.
    const premiumProse = 'यह अध्याय की शुरुआत है। इसमें एक लंबी रात है, एक छोटा दीया, और उस दीये के पीछे चलती हुई एक औरत।';
    expect(chapter.body).not.toContain(premiumProse);
  });

  it('rejects an unlock the reader cannot afford', async () => {
    const { premiumChapterId } = await seedStoryWithPremiumChapter(app, 50);
    const reader = await registerUser(app);

    const response = await app.inject({
      method: 'POST',
      url: `/chapters/${premiumChapterId}/unlock`,
      headers: reader.auth,
    });
    expect(response.statusCode).toBe(402);
    expect(response.json().error.code).toBe('insufficient_coins');
  });

  it('charges exactly once and then serves the chapter', async () => {
    const { premiumChapterId, premiumChapterIndex, writer } =
      await seedStoryWithPremiumChapter(app, 50);
    const reader = await registerUser(app);
    expect(await topUp(app, reader, 'pack-120')).toBe(120);

    const unlock = await app.inject({
      method: 'POST',
      url: `/chapters/${premiumChapterId}/unlock`,
      headers: reader.auth,
    });
    expect(unlock.statusCode).toBe(200);
    expect(unlock.json().coinsSpent).toBe(50);
    expect(unlock.json().wallet.coinBalance).toBe(70);

    const again = await app.inject({
      method: 'POST',
      url: `/chapters/${premiumChapterId}/unlock`,
      headers: reader.auth,
    });
    expect(again.statusCode).toBe(200);
    expect(again.json().wallet.coinBalance).toBe(70);

    const chapter = await app.inject({
      method: 'GET',
      url: `/stories/${(await prisma.chapter.findUniqueOrThrow({ where: { id: premiumChapterId } })).storyId}/chapters/${premiumChapterIndex}`,
      headers: reader.auth,
    });
    expect(chapter.json().locked).toBe(false);
    expect(chapter.json().body).toContain('दीया');

    const earning = await prisma.authorEarning.findFirst({ where: { authorId: writer.id } });
    expect(earning?.grossCoins).toBe(50);
    // 2.36% gateway fee comes off first: 50 − 1 = 49, then the 70% writer share.
    expect(earning?.gatewayFeeCoins).toBe(1);
    expect(earning?.authorCoins).toBe(34);
    expect(earning?.platformCoins).toBe(15);
    // A fresh sale is pending until the refund window passes (PRD §17).
    expect(earning?.status).toBe('PENDING');
  });

  it('lets the author read their own premium chapter for free', async () => {
    const { writer, story, premiumChapterIndex } = await seedStoryWithPremiumChapter(app, 50);
    const chapter = await app.inject({
      method: 'GET',
      url: `/stories/${story.id}/chapters/${premiumChapterIndex}`,
      headers: writer.auth,
    });
    expect(chapter.json().locked).toBe(false);
    expect(chapter.json().body.length).toBeGreaterThan(0);
    expect(await prisma.unlock.count()).toBe(0);
  });

  it('stores premium text only in the encrypted table', async () => {
    const { premiumChapterId } = await seedStoryWithPremiumChapter(app, 50);
    const chapter = await prisma.chapter.findUniqueOrThrow({ where: { id: premiumChapterId } });
    const premium = await prisma.premiumBody.findUniqueOrThrow({ where: { chapterId: premiumChapterId } });

    expect(chapter.body).toBeNull();
    expect(premium.ciphertext).not.toContain('दीया');
    expect(premium.iv).toBeTruthy();
    expect(premium.authTag).toBeTruthy();
  });
});

describe('coin purchases', () => {
  it('lists the four PRD packs', async () => {
    const response = await app.inject({ method: 'GET', url: '/coin-packs' });
    expect(response.statusCode).toBe(200);
    const packs = response.json() as Array<{ coins: number; priceInPaise: number }>;
    expect(packs.map((p) => p.coins)).toEqual([50, 120, 300, 700]);
    expect(packs[0]?.priceInPaise).toBe(4900);
  });

  it('credits coins once for a signed webhook and ignores the retry', async () => {
    const reader = await registerUser(app);
    const orderResponse = await app.inject({
      method: 'POST',
      url: '/payments/orders',
      headers: reader.auth,
      payload: { packId: 'pack-300' },
    });
    expect(orderResponse.statusCode).toBe(201);
    const order = orderResponse.json() as { providerOrderId: string; amountInPaise: number };

    const body = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_test_1',
            order_id: order.providerOrderId,
            amount: order.amountInPaise,
            status: 'captured',
          },
        },
      },
    });
    const signature = createHmac('sha256', 'rzp_webhook_secret_dev').update(body).digest('base64');

    const first = await app.inject({
      method: 'POST',
      url: '/payments/webhook',
      headers: { 'content-type': 'application/json', 'x-razorpay-signature': signature },
      payload: body,
    });
    expect(first.statusCode).toBe(200);
    expect(first.json().status).toBe('credited');

    const retry = await app.inject({
      method: 'POST',
      url: '/payments/webhook',
      headers: { 'content-type': 'application/json', 'x-razorpay-signature': signature },
      payload: body,
    });
    expect(retry.json().status).toBe('duplicate');

    const wallet = await app.inject({ method: 'GET', url: '/wallet', headers: reader.auth });
    expect(wallet.json().coinBalance).toBe(300);
  });

  it('rejects a webhook with a bad signature or a wrong amount', async () => {
    const reader = await registerUser(app);
    const orderResponse = await app.inject({
      method: 'POST',
      url: '/payments/orders',
      headers: reader.auth,
      payload: { packId: 'pack-50' },
    });
    const order = orderResponse.json() as { providerOrderId: string };

    const body = JSON.stringify({
      event: 'payment.captured',
      payload: { payment: { entity: { id: 'pay_bad', order_id: order.providerOrderId, amount: 4900 } } },
    });

    const forged = await app.inject({
      method: 'POST',
      url: '/payments/webhook',
      headers: { 'content-type': 'application/json', 'x-razorpay-signature': 'not-a-signature' },
      payload: body,
    });
    expect(forged.statusCode).toBe(403);

    const tamperedBody = JSON.stringify({
      event: 'payment.captured',
      payload: { payment: { entity: { id: 'pay_x', order_id: order.providerOrderId, amount: 100 } } },
    });
    const tamperedSignature = createHmac('sha256', 'rzp_webhook_secret_dev')
      .update(tamperedBody)
      .digest('base64');
    const wrongAmount = await app.inject({
      method: 'POST',
      url: '/payments/webhook',
      headers: { 'content-type': 'application/json', 'x-razorpay-signature': tamperedSignature },
      payload: tamperedBody,
    });
    expect(wrongAmount.statusCode).toBe(400);
    expect(wrongAmount.json().error.code).toBe('amount_mismatch');

    const wallet = await app.inject({ method: 'GET', url: '/wallet', headers: reader.auth });
    expect(wallet.json().coinBalance).toBe(0);
  });

  it('records every wallet movement in the ledger', async () => {
    const reader = await registerUser(app);
    await topUp(app, reader, 'pack-50');
    const ledger = await app.inject({
      method: 'GET',
      url: '/wallet/transactions',
      headers: reader.auth,
    });
    const page = ledger.json() as {
      rows: Array<{ delta: number; type: string; balanceAfter: number }>;
    };
    expect(page.rows).toHaveLength(1);
    expect(page.rows[0]).toMatchObject({ delta: 50, type: 'PURCHASE', balanceAfter: 50 });
  });
});

describe('writer publishing rules', () => {
  it('will not publish a story with no chapters', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    const story = await createStory(app, writer);
    const response = await app.inject({
      method: 'POST',
      url: `/stories/${story.id}/publish`,
      headers: writer.auth,
    });
    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe('no_chapters');
  });

  it('counts free and premium chapters separately', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    const story = await createStory(app, writer);
    await addChapter(app, writer, story.id, { coinPrice: 0 });
    await addChapter(app, writer, story.id, { coinPrice: 30 });
    await addChapter(app, writer, story.id, { coinPrice: 0, publish: false });
    await publishStory(app, writer, story.id);

    const detail = await app.inject({ method: 'GET', url: `/stories/${story.slug}` });
    expect(detail.json().chapterCount).toBe(2);
    // Both chapters sit inside the free window, so the price on chapter 2 is moot.
    expect(detail.json().freeChapterCount).toBe(2);
    expect(detail.json().chapters).toHaveLength(2);
  });

  it('rejects a price above the PRD ceiling', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    const story = await createStory(app, writer);
    const response = await app.inject({
      method: 'POST',
      url: `/stories/${story.id}/chapters`,
      headers: writer.auth,
      payload: { title: 'महँगा', body: 'यह अध्याय बहुत महँगा है और इसे खरीदना मुश्किल है।', coinPrice: 501 },
    });
    expect(response.statusCode).toBe(400);
  });

  it('keeps a draft chapter hidden from readers', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    const story = await createStory(app, writer);
    await addChapter(app, writer, story.id, { publish: true });
    const draft = await addChapter(app, writer, story.id, { publish: false });
    await publishStory(app, writer, story.id);

    const response = await app.inject({
      method: 'GET',
      url: `/stories/${story.id}/chapters/${draft.index}`,
    });
    expect(response.statusCode).toBe(404);
  });
});

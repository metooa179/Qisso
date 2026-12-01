import { generateKeyPairSync, sign } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { config } from '../src/config.js';
import { prisma } from '../src/lib/db.js';
import { parseSsvQuery, setSsvKeysForTests } from '../src/lib/admobSsv.js';
import { addChapter, makeApp, registerUser, resetDb, seedStoryWithPremiumChapter } from './helpers.js';

/**
 * §31 "rewarded ad" security. The reward is granted by AdMob's signed
 * server-side verification callback, not by the client saying it watched.
 */

const KEY_ID = 42;
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const pem = publicKey.export({ type: 'spki', format: 'pem' }) as string;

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
  // Signed with the key below, so the test never needs Google's endpoint.
  setSsvKeysForTests([{ keyId: KEY_ID, pem }]);
});
afterEach(() => {
  setSsvKeysForTests(null);
  config.ads.ssv.required = false;
});

interface SsvOverrides {
  nonce?: string;
  userId?: string;
  transactionId?: string;
  timestamp?: number;
  keyId?: number;
  tamper?: boolean;
}

function ssvUrl(overrides: SsvOverrides = {}): string {
  const params = new URLSearchParams({
    ad_network: '5450213213286189855',
    ad_unit: '1234567890',
    custom_data: overrides.nonce ?? '',
    reward_amount: '1',
    reward_item: 'chapter',
    timestamp: String(overrides.timestamp ?? Date.now()),
    transaction_id: overrides.transactionId ?? 'tx-1',
    user_id: overrides.userId ?? '',
    key_id: String(overrides.keyId ?? KEY_ID),
  });
  const signed = params.toString();
  const signature = sign('sha256', Buffer.from(signed), {
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
    dsaEncoding: 'der',
  }).toString('base64url');
  const value = overrides.tamper ? 'chapter-999' : 'chapter';
  return `/ads/ssv?${signed.replace('reward_item=chapter', `reward_item=${value}`)}&signature=${signature}`;
}

async function claim(user: { auth: { authorization: string } }, chapterId: string) {
  const response = await app.inject({
    method: 'POST',
    url: '/ads/reward/claim',
    headers: user.auth,
    payload: { chapterId },
  });
  expect(response.statusCode).toBe(200);
  return response.json() as { claimId: string; nonce: string; expiresAt: string };
}

async function unlock(user: { auth: { authorization: string } }, chapterId: string) {
  return app.inject({
    method: 'POST',
    url: `/chapters/${chapterId}/unlock/ad`,
    headers: user.auth,
  });
}

describe('rewarded ad server-side verification', () => {
  it('grants the chapter when the network signs the claim', async () => {
    const { premiumChapterId } = await seedStoryWithPremiumChapter(app);
    const reader = await registerUser(app);
    const { nonce } = await claim(reader, premiumChapterId);

    const callback = await app.inject({
      method: 'GET',
      url: ssvUrl({ nonce, userId: reader.id }),
    });
    expect(callback.statusCode).toBe(200);
    expect(callback.json()).toEqual({ verified: true, granted: true });

    const stored = await prisma.adRewardClaim.findFirstOrThrow({
      where: { userId: reader.id, chapterId: premiumChapterId },
    });
    expect(stored.verified).toBe(true);
    expect(stored.transactionId).toBe('tx-1');

    const unlocked = await unlock(reader, premiumChapterId);
    expect(unlocked.statusCode).toBe(200);
    expect(unlocked.json().unlockedWith).toBe('AD');
  });

  it('refuses a forged signature and records the attempt', async () => {
    const { premiumChapterId } = await seedStoryWithPremiumChapter(app);
    const reader = await registerUser(app);
    const { nonce } = await claim(reader, premiumChapterId);

    const forged = await app.inject({ method: 'GET', url: ssvUrl({ nonce, tamper: true }) });
    expect(forged.statusCode).toBe(403);
    expect(forged.json().error.code).toBe('bad_signature');

    const event = await prisma.securityEvent.findFirst({
      where: { kind: 'AD_SSV_REJECTED' },
    });
    expect(event).not.toBeNull();

    const stored = await prisma.adRewardClaim.findFirstOrThrow({
      where: { userId: reader.id, chapterId: premiumChapterId },
    });
    expect(stored.verified).toBe(false);
  });

  it('refuses a callback that names somebody else', async () => {
    const { premiumChapterId } = await seedStoryWithPremiumChapter(app);
    const reader = await registerUser(app);
    const other = await registerUser(app);
    const { nonce } = await claim(reader, premiumChapterId);

    const response = await app.inject({ method: 'GET', url: ssvUrl({ nonce, userId: other.id }) });
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('user_mismatch');
  });

  it('refuses a stale callback and an unknown claim', async () => {
    const { premiumChapterId } = await seedStoryWithPremiumChapter(app);
    const reader = await registerUser(app);
    const { nonce } = await claim(reader, premiumChapterId);

    const stale = await app.inject({
      method: 'GET',
      url: ssvUrl({ nonce, timestamp: Date.now() - 2 * 60 * 60 * 1000 }),
    });
    expect(stale.statusCode).toBe(403);
    expect(stale.json().error.code).toBe('stale');

    const unknown = await app.inject({ method: 'GET', url: ssvUrl({ nonce: 'not-a-claim' }) });
    expect(unknown.statusCode).toBe(403);
    expect(unknown.json().error.code).toBe('unknown_claim');
  });

  it('grants once when the same transaction is replayed', async () => {
    const { premiumChapterId } = await seedStoryWithPremiumChapter(app);
    const reader = await registerUser(app);
    const { nonce } = await claim(reader, premiumChapterId);

    const first = await app.inject({ method: 'GET', url: ssvUrl({ nonce, userId: reader.id }) });
    expect(first.json().granted).toBe(true);
    const second = await app.inject({ method: 'GET', url: ssvUrl({ nonce, userId: reader.id }) });
    expect(second.json()).toEqual({ verified: true, granted: true, replay: true });

    expect(
      await prisma.unlock.count({ where: { userId: reader.id, chapterId: premiumChapterId } }),
    ).toBe(1);
    expect(await prisma.adImpression.count({ where: { userId: reader.id } })).toBe(1);
  });

  it('will not take the client word for it once SSV is required', async () => {
    const { premiumChapterId } = await seedStoryWithPremiumChapter(app);
    const reader = await registerUser(app);
    config.ads.ssv.required = true;

    const claimed = await unlock(reader, premiumChapterId);
    expect(claimed.statusCode).toBe(409);
    expect(claimed.json().error.code).toBe('ad_verification_pending');
    expect(
      await prisma.unlock.count({ where: { userId: reader.id, chapterId: premiumChapterId } }),
    ).toBe(0);

    const { nonce } = await claim(reader, premiumChapterId);
    await app.inject({ method: 'GET', url: ssvUrl({ nonce, userId: reader.id }) });

    const verified = await unlock(reader, premiumChapterId);
    expect(verified.statusCode).toBe(200);
    expect(verified.json().unlockedWith).toBe('AD');
  });

  it('needs a claim before the ad plays, and only for premium chapters', async () => {
    const { premiumChapterId, story } = await seedStoryWithPremiumChapter(app);
    const reader = await registerUser(app);

    const free = await app.inject({
      method: 'GET',
      url: `/stories/${story.id}/chapters/1`,
      headers: reader.auth,
    });
    expect(free.statusCode).toBe(200);

    const missing = await app.inject({
      method: 'POST',
      url: '/ads/reward/claim',
      headers: reader.auth,
      payload: {},
    });
    expect(missing.statusCode).toBe(400);

    const ok = await app.inject({
      method: 'POST',
      url: '/ads/reward/claim',
      headers: reader.auth,
      payload: { chapterId: premiumChapterId },
    });
    expect(ok.statusCode).toBe(200);
  });

  it('will not hand out a claim for a chapter the reader already has', async () => {
    const { story } = await seedStoryWithPremiumChapter(app);
    const reader = await registerUser(app);
    const freeChapter = await prisma.chapter.findFirstOrThrow({
      where: { storyId: story.id, isPremium: false },
      orderBy: { index: 'asc' },
    });

    const eligibility = await app.inject({
      method: 'GET',
      url: `/ads/reward-eligibility/${freeChapter.id}`,
      headers: reader.auth,
    });
    expect(eligibility.json()).toMatchObject({ allowed: false, reason: 'chapter_is_free' });

    const claimed = await app.inject({
      method: 'POST',
      url: '/ads/reward/claim',
      headers: reader.auth,
      payload: { chapterId: freeChapter.id },
    });
    expect(claimed.statusCode).toBe(409);
    expect(claimed.json().error.code).toBe('chapter_is_free');
    expect(await prisma.adRewardClaim.count()).toBe(0);
  });

  it('does not spend the daily allowance on an ad the network never confirmed', async () => {
    const { writer, story, premiumChapterId } = await seedStoryWithPremiumChapter(app);
    const second = await addChapter(app, writer, story.id, { title: 'दूसरा प्रीमियम', coinPrice: 50, publish: true });
    await prisma.adSettings.upsert({
      where: { id: 'global' },
      update: { rewardedPerDay: 1 },
      create: { id: 'global', rewardedPerDay: 1 },
    });
    const reader = await registerUser(app);

    const abandoned = await claim(reader, premiumChapterId);
    expect(abandoned.nonce).toBeTruthy();

    const stillOpen = await app.inject({
      method: 'GET',
      url: `/ads/reward-eligibility/${second.id}`,
      headers: reader.auth,
    });
    expect(stillOpen.json()).toMatchObject({ allowed: true, grantedToday: 0, limitPerDay: 1 });

    await app.inject({ method: 'GET', url: ssvUrl({ nonce: abandoned.nonce, userId: reader.id }) });

    const spent = await app.inject({
      method: 'GET',
      url: `/ads/reward-eligibility/${second.id}`,
      headers: reader.auth,
    });
    expect(spent.json()).toMatchObject({ allowed: false, grantedToday: 1, reason: 'daily_limit' });
  });

  it('stops a client from piling up claims without watching anything', async () => {
    const { premiumChapterId } = await seedStoryWithPremiumChapter(app);
    const reader = await registerUser(app);

    for (let attempt = 0; attempt < 3; attempt += 1) await claim(reader, premiumChapterId);

    const extra = await app.inject({
      method: 'POST',
      url: '/ads/reward/claim',
      headers: reader.auth,
      payload: { chapterId: premiumChapterId },
    });
    expect(extra.statusCode).toBe(429);
    expect(extra.json().error.code).toBe('claim_in_progress');

    const eligibility = await app.inject({
      method: 'GET',
      url: `/ads/reward-eligibility/${premiumChapterId}`,
      headers: reader.auth,
    });
    expect(eligibility.json()).toMatchObject({ inFlightClaims: 3, reason: 'claim_in_progress' });
  });

  it('spends a transaction id on one chapter only', async () => {
    const { writer, story, premiumChapterId } = await seedStoryWithPremiumChapter(app);
    const second = await addChapter(app, writer, story.id, { title: 'दूसरा प्रीमियम', coinPrice: 50, publish: true });
    const reader = await registerUser(app);

    const firstClaim = await claim(reader, premiumChapterId);
    const opened = await app.inject({
      method: 'GET',
      url: ssvUrl({ nonce: firstClaim.nonce, userId: reader.id, transactionId: 'tx-shared' }),
    });
    expect(opened.json()).toEqual({ verified: true, granted: true });

    const secondClaim = await claim(reader, second.id);
    const reused = await app.inject({
      method: 'GET',
      url: ssvUrl({ nonce: secondClaim.nonce, userId: reader.id, transactionId: 'tx-shared' }),
    });
    expect(reused.json()).toMatchObject({ verified: true, granted: false });

    expect(await prisma.unlock.count({ where: { chapterId: second.id } })).toBe(0);
  });
});

describe('signature parsing', () => {
  it('keeps a plus sign instead of turning it into a space', () => {
    const parsed = parseSsvQuery('a=1&signature=ab+cd%2Fef');
    expect(parsed?.signature).toBe('ab+cd/ef');
    expect(parsed?.signed).toBe('a=1');
  });
});

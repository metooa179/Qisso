import type { FastifyInstance } from 'fastify';
import { CHAPTER_ACCESS } from '@qisso/shared';
import { buildApp } from '../src/app.js';
import { closeCache, setCacheForTests } from '../src/lib/cache.js';
import { prisma } from '../src/lib/db.js';
import { invalidateFlags } from '../src/lib/features.js';
import { invalidatePlatformSettings } from '../src/lib/platformSettings.js';
import { resetCategoryCache } from '../src/modules/stories/categories.js';

export async function makeApp(): Promise<FastifyInstance> {
  const app = await buildApp({ logger: false });
  await app.ready();
  return app;
}

/** Delete every row in FK-safe order so each test starts from an empty platform. */
export async function resetDb(): Promise<void> {
  await prisma.job.deleteMany();
  await prisma.category.deleteMany();
  await prisma.categoryFollow.deleteMany();
  // The shipped shelves are re-inserted on the next call that needs them.
  resetCategoryCache();
  await prisma.notificationPreference.deleteMany();
  await prisma.notification.deleteMany();
  await prisma.callSession.deleteMany();
  await prisma.chatMessage.deleteMany();
  await prisma.chatMember.deleteMany();
  await prisma.chatRoom.deleteMany();
  await prisma.postComment.deleteMany();
  await prisma.postLike.deleteMany();
  await prisma.post.deleteMany();
  await prisma.membership.deleteMany();
  await prisma.follow.deleteMany();
  await prisma.block.deleteMany();
  await prisma.premiumBody.deleteMany();
  await prisma.unlock.deleteMany();
  await prisma.chapterUnlockWait.deleteMany();
  await prisma.like.deleteMany();
  await prisma.rating.deleteMany();
  await prisma.comment.deleteMany();
  await prisma.gift.deleteMany();
  await prisma.authorEarning.deleteMany();
  await prisma.payoutRequest.deleteMany();
  await prisma.payoutAccount.deleteMany();
  await prisma.kyc.deleteMany();
  await prisma.readProgress.deleteMany();
  await prisma.chapterBookmark.deleteMany();
  await prisma.chapterFeedback.deleteMany();
  await prisma.readingHistory.deleteMany();
  await prisma.savedStory.deleteMany();
  await prisma.readingListItem.deleteMany();
  await prisma.readingList.deleteMany();
  await prisma.searchHistory.deleteMany();
  await prisma.searchQueryLog.deleteMany();
  await prisma.searchRanking.deleteMany();
  await prisma.searchSynonym.deleteMany();
  await prisma.recommendationImpression.deleteMany();
  await prisma.recommendationRule.deleteMany();
  await prisma.homePreference.deleteMany();
  await prisma.report.deleteMany();
  await prisma.adImpression.deleteMany();
  await prisma.adRewardClaim.deleteMany();
  await prisma.meeraTurn.deleteMany();
  await prisma.adRevenueDay.deleteMany();
  await prisma.adUnit.deleteMany();
  await prisma.adPlacement.deleteMany();
  await prisma.adNetwork.deleteMany();
  await prisma.adSettings.deleteMany();
  await prisma.auditLog.deleteMany();
  await prisma.securityEvent.deleteMany();
  await prisma.broadcast.deleteMany();
  await prisma.settlementRun.deleteMany();
  await prisma.chapter.deleteMany();
  await prisma.story.deleteMany();
  await prisma.paymentOrder.deleteMany();
  await prisma.coinTransaction.deleteMany();
  await prisma.wallet.deleteMany();
  await prisma.coinPack.deleteMany();
  await prisma.user.deleteMany();
  await prisma.featureFlag.deleteMany();
  await prisma.platformSetting.deleteMany();
  // Both read through a short-lived cache; a test must never inherit a flag.
  invalidateFlags();
  invalidatePlatformSettings();
  await closeCache();
  setCacheForTests(null);
}

export interface TestUser {
  token: string;
  id: string;
  auth: { authorization: string };
}

let counter = 0;

export async function registerUser(
  app: FastifyInstance,
  overrides: Partial<{ email: string; password: string; displayName: string; role: string }> = {},
): Promise<TestUser> {
  counter += 1;
  const payload = {
    email: overrides.email ?? `user${counter}@qisso.test`,
    password: overrides.password ?? 'password123',
    displayName: overrides.displayName ?? `User ${counter}`,
    role: overrides.role ?? 'READER',
    locale: 'hi',
  };
  const response = await app.inject({ method: 'POST', url: '/auth/register', payload });
  if (response.statusCode !== 201) {
    throw new Error(`register failed: ${response.statusCode} ${response.body}`);
  }
  const body = response.json() as { token: string; user: { id: string } };
  return {
    token: body.token,
    id: body.user.id,
    auth: { authorization: `Bearer ${body.token}` },
  };
}

export async function createStory(
  app: FastifyInstance,
  user: TestUser,
  overrides: Partial<{
    title: string;
    description: string;
    language: string;
    category: string;
    categories: string[];
  }> = {},
): Promise<{ id: string; slug: string }> {
  const response = await app.inject({
    method: 'POST',
    url: '/stories',
    headers: user.auth,
    payload: {
      title: overrides.title ?? 'अंधेरे में एक दीया',
      description: overrides.description ?? 'एक छोटी कहानी जो रोशनी की तलाश में निकलती है।',
      language: overrides.language ?? 'hi',
      // A story needs at least one shelf; callers that only care about the
      // primary one get two fillers that no assertion looks at.
      categories:
        overrides.categories ??
        [
          overrides.category ?? 'drama',
          ...['social', 'life', 'novel'].filter((slug) => slug !== (overrides.category ?? 'drama')),
        ].slice(0, 3),
    },
  });
  if (response.statusCode !== 201) throw new Error(`story failed: ${response.body}`);
  return response.json() as { id: string; slug: string };
}

export async function addChapter(
  app: FastifyInstance,
  user: TestUser,
  storyId: string,
  overrides: Partial<{ title: string; body: string; coinPrice: number; publish: boolean }> = {},
): Promise<{ id: string; index: number }> {
  const response = await app.inject({
    method: 'POST',
    url: `/stories/${storyId}/chapters`,
    headers: user.auth,
    payload: {
      title: overrides.title ?? 'पहला अध्याय',
      body:
        overrides.body ??
        'यह अध्याय की शुरुआत है। इसमें एक लंबी रात है, एक छोटा दीया, और उस दीये के पीछे चलती हुई एक औरत।',
      coinPrice: overrides.coinPrice ?? 0,
      publish: overrides.publish ?? true,
    },
  });
  if (response.statusCode !== 201) throw new Error(`chapter failed: ${response.body}`);
  return response.json() as { id: string; index: number };
}

export async function publishStory(
  app: FastifyInstance,
  user: TestUser,
  storyId: string,
): Promise<void> {
  const response = await app.inject({
    method: 'POST',
    url: `/stories/${storyId}/publish`,
    headers: user.auth,
  });
  if (response.statusCode !== 200) throw new Error(`publish failed: ${response.body}`);
}

export async function topUp(
  app: FastifyInstance,
  user: TestUser,
  packId = 'pack-120',
): Promise<number> {
  const order = await app.inject({
    method: 'POST',
    url: '/payments/orders',
    headers: user.auth,
    payload: { packId },
  });
  if (order.statusCode !== 201) throw new Error(`order failed: ${order.body}`);
  const { orderId } = order.json() as { orderId: string };

  const capture = await app.inject({
    method: 'POST',
    url: '/payments/dev-capture',
    headers: user.auth,
    payload: { orderId },
  });
  if (capture.statusCode !== 200) throw new Error(`capture failed: ${capture.body}`);
  return (capture.json() as { wallet: { coinBalance: number } }).wallet.coinBalance;
}

/**
 * A published story whose free window is used up, so the last chapter really is
 * premium. Chapters 1-10 are free by rule, hence the ten filler chapters.
 */
export async function seedStoryWithPremiumChapter(
  app: FastifyInstance,
  coinPrice = 50,
): Promise<{
  writer: TestUser;
  story: { id: string; slug: string };
  premiumChapterId: string;
  premiumChapterIndex: number;
}> {
  const writer = await registerUser(app, { role: 'WRITER', displayName: 'लेखक जी' });
  const story = await createStory(app, writer);
  for (let index = 0; index < CHAPTER_ACCESS.freeChapters; index += 1) {
    await addChapter(app, writer, story.id, { title: `मुफ़्त अध्याय ${index + 1}`, publish: true });
  }
  const premium = await addChapter(app, writer, story.id, {
    title: 'प्रीमियम अध्याय',
    coinPrice,
    publish: true,
  });
  await publishStory(app, writer, story.id);
  return {
    writer,
    story,
    premiumChapterId: premium.id,
    premiumChapterIndex: premium.index,
  };
}

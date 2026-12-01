import type { FastifyInstance } from 'fastify';
import { CHAPTER_ACCESS, COIN_PACKS, ECONOMY, findGiftSticker, giftSchema } from '@qisso/shared';
import { isUniqueViolation, prisma } from '../../lib/db.js';
import { config } from '../../config.js';
import { badRequest, conflict, forbidden, notFound, paymentRequired, tooManyRequests } from '../../lib/errors.js';
import { parse } from '../../lib/http.js';
import { toWalletView } from '../../lib/serialize.js';
import { requireFeature } from '../../lib/features.js';
import { REFERENCE_TTL_SECONDS, cacheRemember, referenceKeys } from '../../lib/cache.js';
import { debitCoins, recordAuthorEarning } from './service.js';


import { isFreeTierChapter } from '../chapters/chapterAccess.js';
import { hasWriterBatch } from '../writer-studio/writerBadge.js';
import { storyInclude } from '../stories/service.js';


export async function coinRoutes(app: FastifyInstance): Promise<void> {
  app.post('/stories/:id/gift', async (req) => {
    const auth = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const input = parse(giftSchema, req.body);

    const sticker = input.giftId ? findGiftSticker(input.giftId) : undefined;
    if (input.giftId && !sticker) throw badRequest('unknown_gift', 'Unknown sticker');
    const coins = sticker?.coins ?? input.coins;
    if (!coins) throw badRequest('gift_required', 'giftId or coins is required');
    if (coins > ECONOMY.maxGiftCoins) {
      throw badRequest('gift_too_large', 'A single gift can be up to ₹' + ECONOMY.maxGiftCoins);
    }

    const story = await prisma.story.findUnique({ where: { id }, include: storyInclude });
    if (!story) throw notFound('Story not found');
    if (story.authorId === auth.id) throw conflict('self_gift', 'You cannot gift your own story');

    const wallet = await prisma.$transaction(async (tx) => {
      const spend = await debitCoins(tx, {
        userId: auth.id,
        amount: coins,
        type: 'GIFT',
        reference: id,
        idempotencyKey:
          input.idempotencyKey ?? `gift:${auth.id}:${id}:${sticker?.id ?? coins}:${Date.now()}`,
      });
      // A retried tap replays the same key: the coins moved once, so the gift row
      // and the author's cut must not be written a second time.
      if (!spend.applied) return tx.wallet.findUniqueOrThrow({ where: { userId: auth.id } });
      await tx.gift.create({
        data: {
          fromUserId: auth.id,
          storyId: id,
          authorId: story.authorId,
          coins,
          giftId: sticker?.id ?? null,
          label: sticker?.label ?? null,
          art: sticker?.art ?? null,
          message: input.message ?? null,
        },
      });
      await recordAuthorEarning(tx, {
        authorId: story.authorId,
        source: 'GIFT',
        grossCoins: coins,
        referenceId: id,
        storyId: id,
      });
      return tx.wallet.findUniqueOrThrow({ where: { userId: auth.id } });
    });

    return { wallet: toWalletView(wallet, 0) };
  });

  /** Supporters wall: who sent which sticker, newest first. */
  app.get('/stories/:id/gifters', async (req) => {
    await app.authenticate(req);
    const { id } = req.params as { id: string };
    const gifts = await prisma.gift.findMany({
      where: { storyId: id },
      orderBy: { createdAt: 'desc' },
      take: 30,
      include: {
        fromUser: { select: { id: true, displayName: true, avatarUrl: true } },
      },
    });

    return gifts.map((gift) => ({
      id: gift.id,
      coins: gift.coins,
      giftId: gift.giftId,
      label: gift.label,
      art: gift.art,
      message: gift.message,
      createdAt: gift.createdAt.toISOString(),
      supporter: {
        id: gift.fromUser.id,
        displayName: gift.fromUser.displayName,
        avatarUrl: gift.fromUser.avatarUrl,
      },
    }));
  });

  app.post('/chapters/:id/unlock', async (req) => {
    await requireFeature(app, req, 'premium');
    const auth = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const chapter = await prisma.chapter.findUnique({
      where: { id },
      include: { story: { select: { authorId: true } } },
    });
    if (!chapter || chapter.status !== 'PUBLISHED') throw notFound('Chapter not found');
    if (!chapter.isPremium || isFreeTierChapter(chapter.index)) {
      throw conflict('chapter_is_free', 'This chapter is already free');
    }
    const existing = await prisma.unlock.findUnique({
      where: { userId_chapterId: { userId: auth.id, chapterId: id } },
    });
    if (existing) {
      const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: auth.id } });
      return {
        unlocked: true,
        coinsSpent: existing.coinsSpent,
        unlockedWith: existing.method,
        freeAt: null,
        wallet: walletView(wallet),
      };
    }
    if (chapter.story.authorId === auth.id) {
      const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: auth.id } });
      return { unlocked: true, coinsSpent: 0, unlockedWith: null, freeAt: null, wallet: walletView(wallet) };
    }
    const price = chapter.coinPrice;
    try {
      const wallet = await prisma.$transaction(async (tx) => {
        const debit = await tx.wallet.updateMany({
          where: { userId: auth.id, coinBalance: { gte: price } },
          data: { coinBalance: { decrement: price }, lifetimeSpent: { increment: price } },
        });
        if (debit.count === 0) {
          throw paymentRequired('insufficient_coins', `This chapter costs ${price} coins. Top up to continue.`);
        }
        const updatedWallet = await tx.wallet.findUniqueOrThrow({ where: { userId: auth.id } });
        await tx.unlock.create({
          data: { userId: auth.id, chapterId: id, coinsSpent: price, method: 'COINS' },
        });
        await tx.coinTransaction.create({
          data: {
            userId: auth.id,
            delta: -price,
            type: 'UNLOCK',
            balanceAfter: updatedWallet.coinBalance,
            reference: id,
            idempotencyKey: `unlock:${auth.id}:${id}`,
          },
        });
        await recordAuthorEarning(tx, {
          authorId: chapter.story.authorId,
          source: 'UNLOCK',
          grossCoins: price,
          referenceId: id,
        });
        return updatedWallet;
      });
      return {
        unlocked: true,
        coinsSpent: price,
        unlockedWith: 'COINS',
        freeAt: null,
        wallet: walletView(wallet),
      };
    } catch (error) {
      // Two taps racing each other: the unique unlock row wins, the second is a no-op.
      if (isUniqueViolation(error)) {
        const won = await prisma.unlock.findUnique({
          where: { userId_chapterId: { userId: auth.id, chapterId: id } },
        });
        if (!won) throw conflict('unlock_conflict', 'Unlock could not be completed. Try again.');
        const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: auth.id } });
        return {
          unlocked: true,
          coinsSpent: won.coinsSpent,
          unlockedWith: won.method,
          freeAt: null,
          wallet: walletView(wallet),
        };
      }
      throw error;
    }
  });

  /**
   * Rewarded-ad unlock. In production the unlock row already exists: AdMob's
   * signed server-side callback (see `/ads/ssv`) wrote it, and this call simply
   * reads it back. Without SSV enforcement (development, or a deployment that
   * has not mirrored the verifier keys) the client's claim is trusted and a
   * daily cap keeps the loop from being free money.
   */
  app.post('/chapters/:id/unlock/ad', async (req) => {
    const auth = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const chapter = await prisma.chapter.findUnique({
      where: { id },
      include: { story: { select: { authorId: true } } },
    });
    if (!chapter || chapter.status !== 'PUBLISHED') throw notFound('Chapter not found');
    if (!chapter.isPremium || isFreeTierChapter(chapter.index)) {
      throw conflict('chapter_is_free', 'This chapter is already free');
    }
    if (await hasWriterBatch(chapter.story.authorId)) {
      throw forbidden(
        'This writer holds the Qisso lekhak batch. Their chapters open with coins or the free wait.',
        'ad_unlock_disabled',
      );
    }
    const existing = await prisma.unlock.findUnique({
      where: { userId_chapterId: { userId: auth.id, chapterId: id } },
    });
    if (!existing) {
      if (config.ads.ssv.required) {
        // Production trusts only the network's signed callback, which has
        // already written the unlock row if it arrived. No row, no chapter.
        throw conflict(
          'ad_verification_pending',
          'The ad network has not confirmed this view yet.',
        );
      }
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const adUnlocks = await prisma.unlock.count({
        where: { userId: auth.id, method: 'AD', createdAt: { gte: since } },
      });
      if (adUnlocks >= CHAPTER_ACCESS.adUnlocksPerDay) {
        throw tooManyRequests('Daily ad unlocks are used up. Try again in 24 hours.');
      }
      try {
        await prisma.$transaction([
          prisma.adImpression.create({
            data: { placement: 'rewarded', storyId: chapter.storyId, userId: auth.id },
          }),
          prisma.unlock.create({
            data: { userId: auth.id, chapterId: id, coinsSpent: 0, method: 'AD' },
          }),
        ]);
      } catch (error) {
        // Two taps racing each other: the first unlock row wins.
        if (!isUniqueViolation(error)) throw error;
      }
    }
    const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: auth.id } });
    return {
      unlocked: true,
      coinsSpent: existing?.coinsSpent ?? 0,
      unlockedWith: existing?.method ?? 'AD',
      freeAt: null,
      wallet: walletView(wallet),
    };
  });

  app.get('/coin-packs', async () =>
    cacheRemember(referenceKeys.coinPacks, REFERENCE_TTL_SECONDS, () => loadCoinPacks()),
  );

  async function loadCoinPacks() {
    const packs = await prisma.coinPack.findMany({ where: { active: true } });
    if (packs.length > 0) {
      return packs.map((p) => ({
        id: p.id,
        coins: p.coins,
        priceInPaise: p.priceInPaise,
        label: p.label,
      }));
    }
    return COIN_PACKS.map((p) => ({ ...p }));
  }
}

function walletView(wallet: {
  coinBalance: number;
  lifetimePurchased: number;
  lifetimeSpent: number;
  lifetimeEarned: number;
}) {
  return {
    coinBalance: wallet.coinBalance,
    lifetimePurchased: wallet.lifetimePurchased,
    lifetimeSpent: wallet.lifetimeSpent,
    lifetimeEarned: wallet.lifetimeEarned,
    pendingPayoutCoins: 0,
  };

}

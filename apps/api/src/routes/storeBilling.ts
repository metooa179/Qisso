import type { FastifyInstance } from 'fastify';
import {
  COIN_PACKS,
  MEMBERSHIP_PLANS,
  storeProductId,
  storePurchaseSchema,
  type StoreBillingView,
  type StorePlatform,
} from '@qisso/shared';
import { prisma } from '../lib/db.js';
import { badRequest, forbidden, serviceUnavailable } from '../lib/errors.js';
import { parse } from '../lib/http.js';
import { toWalletView } from '../lib/serialize.js';
import { pendingPayoutCoins } from '../services/coins.js';
import { membershipPackId } from '../services/membership.js';
import { fulfillPaymentOrder } from '../services/orderFulfillment.js';
import { getStoreVerifier, platformBlocker } from '../services/storeBilling.js';
import { isUniqueViolation } from './chapters.js';

interface StorePack {
  packId: string;
  coins: number;
  amountInPaise: number;
}

/**
 * Every pack the stores must list, with the price the store charges. Coins come
 * from the database when an admin edited them, otherwise from the constants.
 */
async function storePacks(): Promise<StorePack[]> {
  const stored = await prisma.coinPack.findMany({ where: { active: true } });
  const coins =
    stored.length > 0
      ? stored.map((p) => ({ packId: p.id, coins: p.coins, amountInPaise: p.priceInPaise }))
      : COIN_PACKS.map((p) => ({ packId: p.id, coins: p.coins, amountInPaise: p.priceInPaise }));
  return [
    ...coins,
    ...MEMBERSHIP_PLANS.map((plan) => ({
      packId: membershipPackId(plan),
      coins: 0,
      amountInPaise: plan.priceInPaise,
    })),
  ];
}

/**
 * In-app purchases. Google Play and the App Store both forbid selling digital
 * goods through an outside gateway, so the native apps buy coins and membership
 * months here. The client never credits itself: it hands over the receipt and
 * waits for this route to verify it against the store's own API.
 */
export async function storeBillingRoutes(app: FastifyInstance): Promise<void> {
  /** Which packs this build must sell through the store, and under which ids. */
  app.get('/payments/store', async (req) => {
    const { platform } = req.query as { platform?: string };
    const wanted: StorePlatform = platform === 'ios' ? 'ios' : 'android';
    const blocker = platformBlocker(wanted);
    const view: StoreBillingView = {
      enabled: blocker === null,
      reason: blocker,
      products: (await storePacks()).map((pack) => ({
        packId: pack.packId,
        productId: storeProductId(pack.packId),
        coins: pack.coins,
        amountInPaise: pack.amountInPaise,
      })),
    };
    return view;
  });

  /**
   * Verifies a purchase the store already charged for, then credits it. The
   * store transaction id is the provider order id, so a retried request (or a
   * replayed receipt) finds the first order instead of paying twice.
   */
  app.post('/payments/store/verify', async (req) => {
    const auth = await app.authenticate(req);
    const input = parse(storePurchaseSchema, req.body);

    const blocker = platformBlocker(input.platform);
    if (blocker) {
      throw serviceUnavailable(blocker, 'In-app purchases are not available on this server');
    }

    const pack = (await storePacks()).find((row) => row.packId === input.packId);
    if (!pack) throw badRequest('unknown_pack', 'That pack does not exist');
    if (input.productId !== storeProductId(pack.packId)) {
      throw badRequest('product_mismatch', 'The purchased product does not match this pack');
    }

    const verifier = getStoreVerifier();
    const verified =
      input.platform === 'android'
        ? await verifier.verifyPlay(input.productId, input.token)
        : await verifier.verifyApple(input.token);

    if (verified.productId !== input.productId) {
      throw badRequest('product_mismatch', 'The store reported a different product');
    }

    const existing = await prisma.paymentOrder.findUnique({
      where: { providerOrderId: verified.transactionId },
    });
    if (existing) {
      if (existing.userId !== auth.id) {
        throw forbidden('This receipt belongs to another account', 'receipt_reused');
      }
      const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: auth.id } });
      const pending = await pendingPayoutCoins(auth.id);
      return {
        status: 'already_paid' as const,
        orderId: existing.id,
        coins: existing.coins,
        wallet: toWalletView(wallet, pending),
      };
    }

    let orderId: string;
    try {
      const order = await prisma.paymentOrder.create({
        data: {
          userId: auth.id,
          packId: pack.packId,
          coins: pack.coins,
          amountInPaise: pack.amountInPaise,
          provider: input.platform,
          providerOrderId: verified.transactionId,
          status: 'CREATED',
        },
      });
      orderId = order.id;
    } catch (error) {
      // Two taps, two requests: the unique provider order id decides the winner.
      if (!isUniqueViolation(error)) throw error;
      const raced = await prisma.paymentOrder.findUniqueOrThrow({
        where: { providerOrderId: verified.transactionId },
      });
      const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: auth.id } });
      const pending = await pendingPayoutCoins(auth.id);
      return {
        status: 'already_paid' as const,
        orderId: raced.id,
        coins: raced.coins,
        wallet: toWalletView(wallet, pending),
      };
    }

    const result = await fulfillPaymentOrder(orderId, verified.transactionId);

    // Coins are consumable: Play will not sell the pack again until it is spent.
    if (input.platform === 'android') {
      await verifier.consumePlay(input.productId, input.token).catch(() => undefined);
    }

    const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: auth.id } });
    const pending = await pendingPayoutCoins(auth.id);

    if (result.status === 'membership_activated') {
      return {
        status: 'membership_activated' as const,
        orderId,
        coins: 0,
        wallet: toWalletView(wallet, pending),
      };
    }
    if (result.status === 'duplicate' || result.status === 'unknown_order') {
      return {
        status: 'already_paid' as const,
        orderId,
        coins: pack.coins,
        wallet: toWalletView(wallet, pending),
      };
    }
    return {
      status: 'credited' as const,
      orderId,
      coins: pack.coins,
      wallet: toWalletView(wallet, pending),
    };
  });
}

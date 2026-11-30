import { revenueSplit, type CoinTxType } from '@qisso/shared';
import { prisma, type Tx } from '../../lib/db.js';
import { conflict, paymentRequired } from '../../lib/errors.js';
import { shareBpsFor, termsInTx } from '../earnings/service.js';

/**
 * Every coin movement in the product is written here (PRD §15). The wallet
 * balance is never set by a caller: a caller states an intent, this module moves
 * the balance and writes the ledger row in the same transaction, so a balance
 * without a matching row cannot exist.
 */

export interface LedgerEntry {
  userId: string;
  /** Signed: negative spends, positive credits. */
  delta: number;
  type: CoinTxType;
  /** What the movement points at: an order id, a chapter id, a campaign name. */
  reference?: string | null;
  /** Replaying the same key moves coins once; the second call is a no-op. */
  idempotencyKey: string;
  /** Lifetime counters that ride along with the balance. */
  countPurchased?: boolean;
  countSpent?: boolean;
}

export interface LedgerResult {
  coinBalance: number;
  transactionId: string;
  /** False when this key was already applied. */
  applied: boolean;
}

export async function postCoins(tx: Tx, entry: LedgerEntry): Promise<LedgerResult> {
  const already = await tx.coinTransaction.findUnique({
    where: { idempotencyKey: entry.idempotencyKey },
  });
  if (already) {
    const wallet = await tx.wallet.findUniqueOrThrow({ where: { userId: already.userId } });
    return { coinBalance: wallet.coinBalance, transactionId: already.id, applied: false };
  }

  const wallet = entry.delta < 0 ? await debit(tx, entry) : await credit(tx, entry);

  const row = await tx.coinTransaction.create({
    data: {
      userId: entry.userId,
      delta: entry.delta,
      type: entry.type,
      balanceAfter: wallet.coinBalance,
      reference: entry.reference ?? null,
      idempotencyKey: entry.idempotencyKey,
    },
  });
  return { coinBalance: wallet.coinBalance, transactionId: row.id, applied: true };
}

async function debit(tx: Tx, entry: LedgerEntry) {
  const amount = -entry.delta;
  const updated = await tx.wallet.updateMany({
    where: { userId: entry.userId, coinBalance: { gte: amount } },
    data: {
      coinBalance: { decrement: amount },
      ...(entry.countSpent ? { lifetimeSpent: { increment: amount } } : {}),
    },
  });
  if (updated.count === 0) {
    throw paymentRequired('insufficient_coins', `This needs ${amount} coins. Top up to continue.`);
  }
  return tx.wallet.findUniqueOrThrow({ where: { userId: entry.userId } });
}

async function credit(tx: Tx, entry: LedgerEntry) {
  return tx.wallet.update({
    where: { userId: entry.userId },
    data: {
      coinBalance: { increment: entry.delta },
      ...(entry.countPurchased ? { lifetimePurchased: { increment: entry.delta } } : {}),
    },
  });
}

export async function debitCoins(
  tx: Tx,
  params: {
    userId: string;
    amount: number;
    type: 'UNLOCK' | 'GIFT' | 'PAYOUT';
    reference: string;
    idempotencyKey: string;
  },
): Promise<{ coinBalance: number; applied: boolean }> {
  const result = await postCoins(tx, {
    userId: params.userId,
    delta: -params.amount,
    type: params.type,
    reference: params.reference,
    idempotencyKey: params.idempotencyKey,
    countSpent: true,
  });
  return { coinBalance: result.coinBalance, applied: result.applied };
}

export async function creditCoins(
  tx: Tx,
  params: {
    userId: string;
    amount: number;
    type: 'PURCHASE' | 'REFUND' | 'PROMO_BONUS';
    reference: string;
    idempotencyKey: string;
  },
): Promise<{ coinBalance: number; credited: boolean }> {
  const result = await postCoins(tx, {
    userId: params.userId,
    delta: params.amount,
    type: params.type,
    reference: params.reference,
    idempotencyKey: params.idempotencyKey,
    countPurchased: params.type === 'PURCHASE',
  });
  return { coinBalance: result.coinBalance, credited: result.applied };
}

/** Record the author's share of a reader spend. Coins stay as earnings, not spendable balance. */
export async function recordAuthorEarning(
  tx: Tx,
  params: {
    authorId: string;
    source: 'UNLOCK' | 'GIFT';
    grossCoins: number;
    referenceId: string;
    storyId?: string;
    chapterId?: string;
  },
): Promise<{ authorCoins: number; platformCoins: number }> {
  const terms = await termsInTx(tx);
  const shareBps = shareBpsFor(params.source, terms);
  const split = revenueSplit(params.grossCoins, { shareBps, gatewayFeeBps: terms.gatewayFeeBps });
  await tx.authorEarning.create({
    data: {
      authorId: params.authorId,
      source: params.source,
      storyId: params.storyId ?? null,
      chapterId: params.chapterId ?? null,
      grossCoins: split.grossCoins,
      gatewayFeeCoins: split.gatewayFeeCoins,
      shareBps,
      authorCoins: split.authorCoins,
      platformCoins: split.platformCoins,
      netCoins: split.authorCoins,
      status: 'PENDING',
      referenceId: params.referenceId,
    },
  });
  await tx.wallet.update({
    where: { userId: params.authorId },
    data: { lifetimeEarned: { increment: split.authorCoins } },
  });
  return { authorCoins: split.authorCoins, platformCoins: split.platformCoins };
}

/**
 * Wallet correction for support tickets. Unlike a spend it does not touch
 * `lifetimeSpent`, because the coins were never spent — they were mis-credited.
 * The audit row is written in the same transaction as the movement, so a balance
 * change without a trace is not representable (PRD §15).
 */
export async function adjustCoins(
  tx: Tx,
  params: {
    userId: string;
    delta: number;
    reason: string;
    idempotencyKey: string;
    actorId: string;
  },
): Promise<{ coinBalance: number; transactionId: string; applied: boolean }> {
  if (params.delta < 0) {
    const wallet = await tx.wallet.findUniqueOrThrow({ where: { userId: params.userId } });
    if (wallet.coinBalance + params.delta < 0) {
      throw conflict('negative_balance', 'This correction would take the wallet below zero');
    }
  }

  const result = await postCoins(tx, {
    userId: params.userId,
    delta: params.delta,
    type: 'ADMIN_ADJUSTMENT',
    reference: params.reason,
    idempotencyKey: params.idempotencyKey,
  });

  if (result.applied) {
    await tx.auditLog.create({
      data: {
        actorId: params.actorId,
        action: 'WALLET_ADJUSTED',
        targetType: 'USER',
        targetId: params.userId,
        metadata: JSON.stringify({
          delta: params.delta,
          reason: params.reason,
          transactionId: result.transactionId,
        }),
      },
    });
  }
  return result;
}

/** Promotional coins: a platform gift, credited with the campaign on the row. */
export async function grantPromoBonus(
  tx: Tx,
  params: {
    userId: string;
    coins: number;
    reason: string;
    idempotencyKey: string;
    actorId: string;
  },
): Promise<{ coinBalance: number; transactionId: string; applied: boolean }> {
  const result = await postCoins(tx, {
    userId: params.userId,
    delta: params.coins,
    type: 'PROMO_BONUS',
    reference: params.reason,
    idempotencyKey: params.idempotencyKey,
  });
  if (result.applied) {
    await tx.auditLog.create({
      data: {
        actorId: params.actorId,
        action: 'WALLET_BONUS_GRANTED',
        targetType: 'USER',
        targetId: params.userId,
        metadata: JSON.stringify({
          coins: params.coins,
          reason: params.reason,
          transactionId: result.transactionId,
        }),
      },
    });
  }
  return result;
}

export async function pendingPayoutCoins(authorId: string): Promise<number> {
  const result = await prisma.payoutRequest.aggregate({
    where: { authorId, status: { in: ['REQUESTED', 'PROCESSING', 'PAID'] } },
    _sum: { coins: true },
  });
  return result._sum.coins ?? 0;
}

/** Only approved money is withdrawable (PRD §17), so pending rows do not count. */
export async function availableAuthorCoins(authorId: string): Promise<number> {
  const approved = await prisma.authorEarning.aggregate({
    where: { authorId, status: 'APPROVED', payoutId: null },
    _sum: { netCoins: true },
  });
  return Math.max(0, approved._sum.netCoins ?? 0);
}

export async function getWalletOrThrow(userId: string) {
  const wallet = await prisma.wallet.findUnique({ where: { userId } });
  if (!wallet) throw conflict('wallet_missing', 'Wallet not initialised for this account');
  return wallet;
}

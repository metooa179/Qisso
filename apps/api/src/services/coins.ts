import { splitCoins } from '@qisso/shared';
import { prisma, type Tx } from '../lib/db.js';
import { conflict, paymentRequired } from '../lib/errors.js';

/**
 * Wallet mutations live here so every coin movement is one transaction with an
 * audit row. The client never sends a balance — only an intent.
 */
export async function debitCoins(
  tx: Tx,
  params: {
    userId: string;
    amount: number;
    type: 'UNLOCK' | 'GIFT' | 'PAYOUT';
    reference: string;
    idempotencyKey: string;
  },
): Promise<{ coinBalance: number }> {
  const { userId, amount, type, reference, idempotencyKey } = params;
  const alreadyApplied = await tx.coinTransaction.findUnique({ where: { idempotencyKey } });
  if (alreadyApplied) {
    const wallet = await tx.wallet.findUniqueOrThrow({ where: { userId } });
    return { coinBalance: wallet.coinBalance };
  }

  const updated = await tx.wallet.updateMany({
    where: { userId, coinBalance: { gte: amount } },
    data: { coinBalance: { decrement: amount }, lifetimeSpent: { increment: amount } },
  });
  if (updated.count === 0) {
    throw paymentRequired('insufficient_coins', `This needs ${amount} coins. Top up to continue.`);
  }

  const wallet = await tx.wallet.findUniqueOrThrow({ where: { userId } });
  await tx.coinTransaction.create({
    data: { userId, delta: -amount, type, balanceAfter: wallet.coinBalance, reference, idempotencyKey },
  });
  return { coinBalance: wallet.coinBalance };
}

export async function creditCoins(
  tx: Tx,
  params: {
    userId: string;
    amount: number;
    type: 'PURCHASE' | 'REFUND' | 'ADJUSTMENT';
    reference: string;
    idempotencyKey: string;
  },
): Promise<{ coinBalance: number; credited: boolean }> {
  const { userId, amount, type, reference, idempotencyKey } = params;
  const alreadyApplied = await tx.coinTransaction.findUnique({ where: { idempotencyKey } });
  if (alreadyApplied) {
    const wallet = await tx.wallet.findUniqueOrThrow({ where: { userId } });
    return { coinBalance: wallet.coinBalance, credited: false };
  }

  const wallet = await tx.wallet.update({
    where: { userId },
    data: {
      coinBalance: { increment: amount },
      ...(type === 'PURCHASE' ? { lifetimePurchased: { increment: amount } } : {}),
    },
  });
  await tx.coinTransaction.create({
    data: { userId, delta: amount, type, balanceAfter: wallet.coinBalance, reference, idempotencyKey },
  });
  return { coinBalance: wallet.coinBalance, credited: true };
}

/** Record the author's share of a reader spend. Coins stay as earnings, not spendable balance. */
export async function recordAuthorEarning(
  tx: Tx,
  params: {
    authorId: string;
    source: 'UNLOCK' | 'GIFT';
    grossCoins: number;
    referenceId: string;
  },
): Promise<{ authorCoins: number; platformCoins: number }> {
  const { authorCoins, platformCoins } = splitCoins(params.grossCoins);
  await tx.authorEarning.create({
    data: {
      authorId: params.authorId,
      source: params.source,
      grossCoins: params.grossCoins,
      authorCoins,
      platformCoins,
      referenceId: params.referenceId,
    },
  });
  await tx.wallet.update({
    where: { userId: params.authorId },
    data: { lifetimeEarned: { increment: authorCoins } },
  });
  return { authorCoins, platformCoins };
}

/**
 * Wallet correction for support tickets. Unlike a spend it does not touch
 * `lifetimeSpent`, because the coins were never spent — they were mis-credited.
 */
export async function adjustCoins(
  tx: Tx,
  params: {
    userId: string;
    delta: number;
    reason: string;
    idempotencyKey: string;
  },
): Promise<{ coinBalance: number }> {
  const { userId, delta, reason, idempotencyKey } = params;
  const alreadyApplied = await tx.coinTransaction.findUnique({ where: { idempotencyKey } });
  if (alreadyApplied) {
    const wallet = await tx.wallet.findUniqueOrThrow({ where: { userId } });
    return { coinBalance: wallet.coinBalance };
  }

  if (delta < 0) {
    const updated = await tx.wallet.updateMany({
      where: { userId, coinBalance: { gte: -delta } },
      data: { coinBalance: { increment: delta } },
    });
    if (updated.count === 0) {
      throw conflict('negative_balance', 'This correction would take the wallet below zero');
    }
  } else {
    await tx.wallet.update({ where: { userId }, data: { coinBalance: { increment: delta } } });
  }

  const wallet = await tx.wallet.findUniqueOrThrow({ where: { userId } });
  await tx.coinTransaction.create({
    data: {
      userId,
      delta,
      type: 'ADJUSTMENT',
      balanceAfter: wallet.coinBalance,
      reference: reason,
      idempotencyKey,
    },
  });
  return { coinBalance: wallet.coinBalance };
}

export async function pendingPayoutCoins(authorId: string): Promise<number> {
  const result = await prisma.payoutRequest.aggregate({
    where: { authorId, status: { in: ['REQUESTED', 'PROCESSING', 'PAID'] } },
    _sum: { coins: true },
  });
  return result._sum.coins ?? 0;
}

export async function availableAuthorCoins(authorId: string): Promise<number> {
  const earned = await prisma.authorEarning.aggregate({
    where: { authorId },
    _sum: { authorCoins: true },
  });
  const committed = await pendingPayoutCoins(authorId);
  return Math.max(0, (earned._sum.authorCoins ?? 0) - committed);
}

export async function getWalletOrThrow(userId: string) {
  const wallet = await prisma.wallet.findUnique({ where: { userId } });
  if (!wallet) throw conflict('wallet_missing', 'Wallet not initialised for this account');
  return wallet;
}

import { isPayoutDay } from '@qisso/shared';
import { bankAccountFingerprint, decrypt } from '../../lib/crypto.js';
import { prisma } from '../../lib/db.js';
import { conflict } from '../../lib/errors.js';
import { alert, captureError } from '../../lib/observability.js';
import { availableAuthorCoins } from '../coins/service.js';
import { notify } from '../notifications/service.js';
import { payoutRailConfigured, transferToBank } from './payoutTransfer.js';
import { approveMaturedEarnings, getRevenueSettings, reserveEarningsForPayout, settlePayoutEarnings } from '../earnings/service.js';
import { decideTds } from '../earnings/tds.js';

/** "2026-11" — the settlement period, unique per author. */
export function payoutPeriod(now: Date): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

export interface SettlementResult {
  period: string;
  paid: { authorId: string; gross: number; tds: number; net: number }[];
  skipped: { authorId: string; reason: 'no_bank' | 'below_minimum' }[];
}

/**
 * The monthly settlement: on the 30th (or the last day of a shorter month)
 * Qisso withdraws whatever a writer has earned above ₹100 and leaves the rest
 * in the balance. Runs once per author per month thanks to the `period` key.
 */
export async function runScheduledPayouts(
  options: { now?: Date; force?: boolean; actorId?: string } = {},
): Promise<SettlementResult> {
  const now = options.now ?? new Date();
  const period = payoutPeriod(now);
  const result: SettlementResult = { period, paid: [], skipped: [] };

  if (!options.force && !isPayoutDay(now)) return result;

  const run = await prisma.settlementRun.create({
    data: { period, trigger: options.force ? 'MANUAL' : 'SCHEDULED', actorId: options.actorId ?? null },
  });

  /** Closes the run row with whatever it managed, so the log is never a half-truth. */
  const closeRun = async (failure?: string): Promise<void> => {
    await prisma.settlementRun.update({
      where: { id: run.id },
      data: {
        payoutCount: result.paid.length,
        grossCoins: result.paid.reduce((sum, row) => sum + row.gross, 0),
        tdsCoins: result.paid.reduce((sum, row) => sum + row.tds, 0),
        netCoins: result.paid.reduce((sum, row) => sum + row.net, 0),
        skipped: result.skipped.length,
        failure: failure ?? null,
        finishedAt: new Date(),
      },
    });
  };

  try {
    // Money inside its refund window is not paid out; the run clears it first.
    await approveMaturedEarnings();
    const terms = await getRevenueSettings();
    const earners = await prisma.authorEarning.groupBy({ by: ['authorId'] });
    if (earners.length === 0) {
      await closeRun();
      return result;
    }

    const authorIds = earners.map((row) => row.authorId);
    const accounts = await prisma.payoutAccount.findMany({ where: { authorId: { in: authorIds } } });
    const accountByAuthor = new Map(accounts.map((account) => [account.authorId, account]));

    const alreadyPaid = await prisma.payoutRequest.findMany({
      where: { period },
      select: { authorId: true },
    });
    const settled = new Set(alreadyPaid.map((row) => row.authorId));

    for (const authorId of authorIds) {
      if (settled.has(authorId)) continue;

      const account = accountByAuthor.get(authorId);
      if (!account) {
        result.skipped.push({ authorId, reason: 'no_bank' });
        continue;
      }

      const available = await availableAuthorCoins(authorId);
      if (available < terms.minPayoutCoins) {
        result.skipped.push({ authorId, reason: 'below_minimum' });
        continue;
      }

      const tds = await decideTds(authorId, available, now);
      try {
        await prisma.$transaction(async (tx) => {
          const created = await tx.payoutRequest.create({
            data: {
              authorId,
              coins: available,
              grossCoins: available,
              tdsCoins: tds.tdsCoins,
              netCoins: tds.netCoins,
              status: 'PROCESSING',
              mode: 'AUTO',
              period,
              bankAccountMasked: account.bankAccountMasked,
              ifsc: account.ifsc,
              accountHolderName: account.accountHolderName,
            },
          });
          await reserveEarningsForPayout(tx, { authorId, payoutId: created.id, coins: available });
        });
        result.paid.push({
          authorId,
          gross: available,
          tds: tds.tdsCoins,
          net: tds.netCoins,
        });
      } catch (error) {
        // The unique (authorId, period) key is the guard: a retry pays nobody twice.
        if (typeof error === 'object' && error !== null && (error as { code?: string }).code === 'P2002') {
          continue;
        }
        throw error;
      }
    }

    await closeRun();

    // With a live rail, settlement pays immediately; otherwise ops finish it by hand.
    if (payoutRailConfigured()) {
      for (const row of result.paid) {
        const pending = await prisma.payoutRequest.findUnique({
          where: { authorId_period: { authorId: row.authorId, period } },
        });
        if (pending) await executePayout(pending.id);
      }
    }
  } catch (error) {
    await closeRun(error instanceof Error ? error.message : 'settlement failed');
    throw error;
  }

  return result;
}

export interface ExecuteResult {
  id: string;
  status: string;
  utr?: string | null;
  provider: 'razorpayx' | 'manual';
  needsManualUtr: boolean;
}

/**
 * Releases one payout. With RazorpayX configured the money actually leaves;
 * without it the row is marked PROCESSING and ops must supply a UTR, which keeps
 * a dev box from pretending a transfer happened.
 */
export async function executePayout(payoutId: string): Promise<ExecuteResult> {
  const payout = await prisma.payoutRequest.findUnique({ where: { id: payoutId } });
  if (!payout) throw new Error('Payout not found');
  if (payout.status === 'PAID') {
    return { id: payout.id, status: payout.status, utr: payout.utr, provider: 'manual', needsManualUtr: false };
  }

  if (!payoutRailConfigured()) {
    await prisma.payoutRequest.update({
      where: { id: payout.id },
      data: { status: 'PROCESSING', provider: 'manual' },
    });
    return {
      id: payout.id,
      status: 'PROCESSING',
      provider: 'manual',
      needsManualUtr: true,
    };
  }

  const account = await prisma.payoutAccount.findUnique({ where: { authorId: payout.authorId } });
  const author = await prisma.user.findUnique({ where: { id: payout.authorId } });
  if (!account || !author) throw new Error('Payout account or author is missing');
  if (!account.bankAccountCiphertext || !account.bankAccountIv || !account.bankAccountAuthTag) {
    throw new Error('Bank account number is not on file; ask the author to re-enter it');
  }

  const accountNumber = decrypt({
    ciphertext: account.bankAccountCiphertext,
    iv: account.bankAccountIv,
    authTag: account.bankAccountAuthTag,
  });

  const fingerprint = bankAccountFingerprint(account.ifsc, accountNumber);

  try {
    const transfer = await transferToBank({
      authorId: payout.authorId,
      name: account.accountHolderName,
      email: author.email,
      phone: author.phone,
      accountNumber,
      ifsc: account.ifsc,
      amountInPaise: Math.round((payout.netCoins || payout.coins) * 100),
      reference: `payout-${payout.id}`,
      contactId: account.railContactId,
      fundAccountId: account.railBankFingerprint === fingerprint ? account.railFundAccountId : null,
    });

    // Saved before the payout row so a failed DB write cannot orphan the recipients
    // and make the next attempt create them again.
    await prisma.payoutAccount.update({
      where: { authorId: payout.authorId },
      data: {
        railContactId: transfer.contactId,
        railFundAccountId: transfer.fundAccountId,
        railBankFingerprint: fingerprint,
      },
    });

    const updated = await prisma.$transaction(async (tx) => {
      const row = await tx.payoutRequest.update({
        where: { id: payout.id },
        data: {
          status: 'PAID',
          provider: transfer.provider,
          providerRef: transfer.providerRef,
          utr: transfer.utr ?? null,
          processedAt: new Date(),
          failureReason: null,
        },
      });
      await settlePayoutEarnings(tx, row.id);
      return row;
    });
    void notify({
      userId: payout.authorId,
      type: 'PAYOUT',
      titleKey: 'notifPayoutPaidTitle',
      bodyKey: 'notifPayoutPaidBody',
      bodyParams: { amount: `₹${updated.netCoins || updated.coins}` },
      href: '/wallet',
    });
    return {
      id: updated.id,
      status: updated.status,
      utr: updated.utr,
      provider: 'razorpayx',
      needsManualUtr: false,
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'transfer failed';
    await prisma.payoutRequest.update({
      where: { id: payout.id },
      data: { status: 'PROCESSING', failureReason: reason },
    });
    await captureError(error, { scope: 'payout', payoutId: payout.id });
    await alert('Payout transfer failed', { payoutId: payout.id, authorId: payout.authorId, reason });
    void notify({
      userId: payout.authorId,
      type: 'PAYOUT',
      titleKey: 'notifPayoutFailedTitle',
      bodyKey: 'notifPayoutFailedBody',
      bodyParams: { reason },
      href: '/wallet',
    });
    return { id: payout.id, status: 'PROCESSING', provider: 'razorpayx', needsManualUtr: true };
  }
}

/**
 * Ops closes a manual transfer once the bank reference exists. The condition lives
 * in the UPDATE, so a second person closing the same payout cannot replace the UTR
 * that the bank is actually going to honour.
 */
export async function markPayoutPaid(payoutId: string, utr: string) {
  const row = await prisma.$transaction(async (tx) => {
    const claimed = await tx.payoutRequest.updateMany({
      where: { id: payoutId, status: { not: 'PAID' } },
      data: { status: 'PAID', utr, provider: 'manual', processedAt: new Date() },
    });
    if (claimed.count === 0) {
      throw conflict(
        'already_paid',
        'This payout is already marked paid, with a different reference',
      );
    }
    await settlePayoutEarnings(tx, payoutId);
    return tx.payoutRequest.findUniqueOrThrow({ where: { id: payoutId } });
  });

  // Ops closing a bank transfer by hand is still a payout the author should hear about.
  void notify({
    userId: row.authorId,
    type: 'PAYOUT',
    titleKey: 'notifPayoutPaidTitle',
    bodyKey: 'notifPayoutPaidBody',
    bodyParams: { amount: `₹${row.netCoins || row.coins}` },
    href: '/wallet',
  });
  return row;
}

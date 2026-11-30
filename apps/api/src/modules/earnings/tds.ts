import { config } from '../../config.js';
import { prisma } from '../../lib/db.js';

export type TdsReason = 'below_threshold' | 'withheld' | 'disabled' | 'no_pan';

export interface TdsDecision {
  tdsCoins: number;
  netCoins: number;
  section: string | null;
  reason: TdsReason;
  financialYear: string;
  /** Rupees already paid to this author in the running financial year. */
  paidThisYearCoins: number;
}

/** Indian financial year, April to March, labelled like "2026-27". */
export function financialYear(now = new Date()): { label: string; start: Date; end: Date } {
  const year = now.getMonth() + 1 >= 4 ? now.getFullYear() : now.getFullYear() - 1;
  return {
    label: `${year}-${String((year + 1) % 100).padStart(2, '0')}`,
    start: new Date(Date.UTC(year, 3, 1)),
    end: new Date(Date.UTC(year + 1, 2, 31, 23, 59, 59)),
  };
}

/**
 * Section 194J: 10% once the author has been paid more than ₹30,000 in the
 * financial year. Without a verified PAN the rate doubles to 20% (section 206AA).
 */
export async function decideTds(
  authorId: string,
  grossCoins: number,
  now = new Date(),
): Promise<TdsDecision> {
  const fy = financialYear(now);
  const paid = await prisma.payoutRequest.aggregate({
    where: { authorId, status: 'PAID', createdAt: { gte: fy.start, lte: fy.end } },
    _sum: { grossCoins: true, coins: true },
  });
  // Rows created before grossCoins existed only carry `coins`.
  const paidThisYearCoins = paid._sum.grossCoins || paid._sum.coins || 0;

  if (!config.payouts.tds.enabled) {
    return {
      tdsCoins: 0,
      netCoins: grossCoins,
      section: null,
      reason: 'disabled',
      financialYear: fy.label,
      paidThisYearCoins,
    };
  }

  const kyc = await prisma.kyc.findUnique({ where: { userId: authorId } });
  const rate = kyc?.status === 'VERIFIED' ? config.payouts.tds.rate : 0.2;
  const thresholdCoins = Math.round(config.payouts.tds.thresholdPaise / 100);

  if (paidThisYearCoins + grossCoins <= thresholdCoins) {
    return {
      tdsCoins: 0,
      netCoins: grossCoins,
      section: null,
      reason: kyc?.status === 'VERIFIED' ? 'below_threshold' : 'no_pan',
      financialYear: fy.label,
      paidThisYearCoins,
    };
  }

  const tdsCoins = Math.round(grossCoins * rate);
  return {
    tdsCoins,
    netCoins: grossCoins - tdsCoins,
    section: config.payouts.tds.section,
    reason: 'withheld',
    financialYear: fy.label,
    paidThisYearCoins,
  };
}

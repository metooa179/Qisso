import {
  REVENUE_DEFAULTS,
  revenueSplit,
  type RevenueBucket,
  type RevenueSettingView,
  type RevenueShareView,
  type WriterRevenueBreakdown,
} from '@qisso/shared';
import { prisma, type Tx } from '../lib/db.js';

/**
 * Writer earnings (PRD §17). Every split reads the admin-owned `RevenueSetting`
 * row, and the rate that was used is copied onto the earning itself, so a later
 * change never rewrites what a past sale was worth.
 */

const DAY = 24 * 60 * 60 * 1000;
const AD_WINDOW_DAYS = 30;
/** The chapter price used to show the split before it is applied, big enough that the fee is visible. */
const EXAMPLE_GROSS_COINS = 100;

type Terms = {
  premiumShareBps: number;
  giftShareBps: number;
  adShareBps: number;
  gatewayFeeBps: number;
  holdDays: number;
  minPayoutCoins: number;
  note: string | null;
  updatedBy: string | null;
  updatedAt: Date;
};

export async function getRevenueSettings(): Promise<Terms> {
  const row = await prisma.revenueSetting.upsert({
    where: { id: 'global' },
    create: { id: 'global', ...REVENUE_DEFAULTS },
    update: {},
  });
  return row;
}

/** Inside a transaction there is no lazy create: a missing row means the defaults. */
export async function termsInTx(tx: Tx): Promise<Terms> {
  const row = await tx.revenueSetting.findUnique({ where: { id: 'global' } });
  return row ?? { id: 'global', ...REVENUE_DEFAULTS, note: null, updatedBy: null, updatedAt: new Date() };
}

export function shareBpsFor(source: string, terms: Pick<Terms, 'premiumShareBps' | 'giftShareBps' | 'adShareBps'>): number {
  if (source === 'GIFT') return terms.giftShareBps;
  if (source === 'AD') return terms.adShareBps;
  return terms.premiumShareBps;
}

export function revenueShareView(terms: Terms): RevenueShareView {
  const example = revenueSplit(EXAMPLE_GROSS_COINS, {
    shareBps: terms.premiumShareBps,
    gatewayFeeBps: terms.gatewayFeeBps,
  });
  return {
    premiumShareBps: terms.premiumShareBps,
    giftShareBps: terms.giftShareBps,
    adShareBps: terms.adShareBps,
    gatewayFeeBps: terms.gatewayFeeBps,
    holdDays: terms.holdDays,
    minPayoutCoins: terms.minPayoutCoins,
    example,
    note: terms.note,
    updatedAt: terms.updatedAt.toISOString(),
  };
}

export function toRevenueSettingView(terms: Terms): RevenueSettingView {
  return {
    premiumShareBps: terms.premiumShareBps,
    giftShareBps: terms.giftShareBps,
    adShareBps: terms.adShareBps,
    gatewayFeeBps: terms.gatewayFeeBps,
    holdDays: terms.holdDays,
    minPayoutCoins: terms.minPayoutCoins,
    note: terms.note,
    updatedBy: terms.updatedBy,
    updatedAt: terms.updatedAt.toISOString(),
  };
}

/**
 * Money that has cleared the refund window. Runs on every read and from the
 * finance panel, so a writer never waits on an admin just to see their balance
 * move from pending to approved.
 */
export async function approveMaturedEarnings(
  options: { authorId?: string; olderThanDays?: number; limit?: number } = {},
): Promise<{ approved: number; coins: number }> {
  const terms = await getRevenueSettings();
  const days = options.olderThanDays ?? terms.holdDays;
  const cutoff = new Date(Date.now() - days * DAY);

  const rows = await prisma.authorEarning.findMany({
    where: {
      status: 'PENDING',
      createdAt: { lte: cutoff },
      ...(options.authorId ? { authorId: options.authorId } : {}),
    },
    orderBy: { createdAt: 'asc' },
    take: options.limit ?? 500,
    select: { id: true, netCoins: true },
  });
  if (rows.length === 0) return { approved: 0, coins: 0 };

  const now = new Date();
  await prisma.authorEarning.updateMany({
    where: { id: { in: rows.map((row) => row.id) } },
    data: { status: 'APPROVED', approvedAt: now },
  });
  return {
    approved: rows.length,
    coins: rows.reduce((sum, row) => sum + row.netCoins, 0),
  };
}

/** Approved, unclaimed money — the most a payout request can cover. */
export async function withdrawableCoins(authorId: string): Promise<number> {
  const result = await prisma.authorEarning.aggregate({
    where: { authorId, status: 'APPROVED', payoutId: null },
    _sum: { netCoins: true },
  });
  return result._sum.netCoins ?? 0;
}

/**
 * Ties approved earnings to a payout, oldest first. The last row is split when
 * the payout covers only part of it, so a withdrawal is backed by exactly the
 * rupees it pays and the remainder stays withdrawable later.
 */
export async function reserveEarningsForPayout(
  tx: Tx,
  params: { authorId: string; payoutId: string; coins: number },
): Promise<number> {
  const rows = await tx.authorEarning.findMany({
    where: { authorId: params.authorId, status: 'APPROVED', payoutId: null, netCoins: { gt: 0 } },
    orderBy: { createdAt: 'asc' },
  });

  const now = new Date();
  let remaining = params.coins;
  let covered = 0;

  for (const row of rows) {
    if (remaining <= 0) break;
    if (row.netCoins <= remaining) {
      await tx.authorEarning.update({
        where: { id: row.id },
        data: { payoutId: params.payoutId, reservedAt: now },
      });
      remaining -= row.netCoins;
      covered += row.netCoins;
      continue;
    }
    const taken = remaining;
    await tx.authorEarning.update({
      where: { id: row.id },
      data: { netCoins: row.netCoins - taken },
    });
    await tx.authorEarning.create({
      data: {
        authorId: row.authorId,
        source: row.source,
        storyId: row.storyId,
        chapterId: row.chapterId,
        grossCoins: 0,
        gatewayFeeCoins: 0,
        shareBps: row.shareBps,
        authorCoins: taken,
        platformCoins: 0,
        refundCoins: 0,
        netCoins: taken,
        status: 'APPROVED',
        approvedAt: row.approvedAt ?? now,
        payoutId: params.payoutId,
        reservedAt: now,
        referenceId: row.referenceId,
      },
    });
    remaining = 0;
    covered += taken;
  }

  return covered;
}

/** The payout was rejected or never went out: the money is withdrawable again. */
export async function releasePayoutEarnings(tx: Tx, payoutId: string): Promise<void> {
  await tx.authorEarning.updateMany({
    where: { payoutId },
    data: { payoutId: null, reservedAt: null },
  });
}

/** The money left the platform: those earnings are settled for good. */
export async function settlePayoutEarnings(tx: Tx, payoutId: string): Promise<void> {
  await tx.authorEarning.updateMany({
    where: { payoutId },
    data: { status: 'PAID', paidAt: new Date() },
  });
}

export interface EarningsTotals {
  totalCoins: number;
  pendingCoins: number;
  approvedCoins: number;
  paidCoins: number;
  availableCoins: number;
  inFlightCoins: number;
}

export async function earningsTotals(authorId: string): Promise<EarningsTotals> {
  const [byStatus, available, inFlight] = await Promise.all([
    prisma.authorEarning.groupBy({
      by: ['status'],
      where: { authorId },
      _sum: { netCoins: true },
    }),
    withdrawableCoins(authorId),
    prisma.authorEarning.aggregate({
      where: { authorId, status: 'APPROVED', payoutId: { not: null } },
      _sum: { netCoins: true },
    }),
  ]);

  const sum = (status: string) =>
    byStatus.find((row) => row.status === status)?._sum.netCoins ?? 0;

  return {
    totalCoins: byStatus.reduce((total, row) => total + (row._sum.netCoins ?? 0), 0),
    pendingCoins: sum('PENDING'),
    approvedCoins: sum('APPROVED'),
    paidCoins: sum('PAID'),
    availableCoins: available,
    inFlightCoins: inFlight._sum.netCoins ?? 0,
  };
}

export async function revenueBreakdown(authorId: string): Promise<WriterRevenueBreakdown> {
  const terms = await getRevenueSettings();
  const [byChapterRows, byStoryRows, bySourceRows, adSettings, revenueDays, deductions] =
    await Promise.all([
      prisma.authorEarning.groupBy({
        by: ['chapterId', 'storyId'],
        where: { authorId, chapterId: { not: null } },
        _sum: { grossCoins: true, authorCoins: true, refundCoins: true, netCoins: true },
        _count: { _all: true },
        orderBy: { _sum: { netCoins: 'desc' } },
        take: 20,
      }),
      prisma.authorEarning.groupBy({
        by: ['storyId'],
        where: { authorId, storyId: { not: null } },
        _sum: { grossCoins: true, authorCoins: true, refundCoins: true, netCoins: true },
        _count: { _all: true },
        orderBy: { _sum: { netCoins: 'desc' } },
        take: 20,
      }),
      prisma.authorEarning.groupBy({
        by: ['source'],
        where: { authorId },
        _sum: { grossCoins: true, authorCoins: true, refundCoins: true, netCoins: true },
        _count: { _all: true },
      }),
      prisma.adSettings.findUnique({ where: { id: 'global' } }),
      prisma.adRevenueDay.findMany({
        where: { day: { gte: new Date(Date.now() - AD_WINDOW_DAYS * DAY) } },
        select: { revenuePaise: true },
      }),
      prisma.authorEarning.aggregate({
        where: { authorId },
        _sum: { gatewayFeeCoins: true, refundCoins: true },
      }),
    ]);

  const storyIds = new Set<string>();
  const chapterIds: string[] = [];
  for (const row of byChapterRows) {
    if (row.storyId) storyIds.add(row.storyId);
    if (row.chapterId) chapterIds.push(row.chapterId);
  }
  for (const row of byStoryRows) if (row.storyId) storyIds.add(row.storyId);

  const [chapters, stories] = await Promise.all([
    chapterIds.length
      ? prisma.chapter.findMany({
          where: { id: { in: chapterIds } },
          select: { id: true, title: true, index: true, storyId: true },
        })
      : Promise.resolve([]),
    storyIds.size
      ? prisma.story.findMany({
          where: { id: { in: [...storyIds] } },
          select: { id: true, title: true },
        })
      : Promise.resolve([]),
  ]);
  const chapterById = new Map(chapters.map((chapter) => [chapter.id, chapter]));
  const storyById = new Map(stories.map((story) => [story.id, story]));

  const bucket = (
    row: {
      _sum: { grossCoins: number | null; authorCoins: number | null; refundCoins: number | null; netCoins: number | null };
      _count: { _all: number };
    },
    extra: Partial<RevenueBucket> & { key: string; label: string },
  ): RevenueBucket => ({
    grossCoins: row._sum.grossCoins ?? 0,
    authorCoins: row._sum.authorCoins ?? 0,
    refundCoins: row._sum.refundCoins ?? 0,
    netCoins: row._sum.netCoins ?? 0,
    sales: row._count._all,
    ...extra,
  });

  const adPoolCoins = Math.round(revenueDays.reduce((sum, row) => sum + row.revenuePaise, 0) / 100);
  const adShareBps = terms.adShareBps;
  const adEligible = Boolean(adSettings?.writerEligibility);
  const paidPayouts = await prisma.payoutRequest.aggregate({
    where: { authorId, status: 'PAID' },
    _sum: { tdsCoins: true, netCoins: true },
  });

  return {
    byChapter: byChapterRows.map((row) =>
      bucket(row, {
        key: row.chapterId ?? '',
        label: chapterById.get(row.chapterId ?? '')?.title ?? row.chapterId ?? '',
        chapterId: row.chapterId,
        storyId: row.storyId,
      }),
    ),
    byStory: byStoryRows.map((row) =>
      bucket(row, {
        key: row.storyId ?? '',
        label: storyById.get(row.storyId ?? '')?.title ?? row.storyId ?? '',
        storyId: row.storyId,
      }),
    ),
    bySource: bySourceRows.map((row) =>
      bucket(row, { key: row.source, label: row.source }),
    ),
    ads: {
      eligible: adEligible,
      reason: adEligible ? null : 'ad_writer_eligibility_off',
      shareBps: adShareBps,
      poolCoins: adPoolCoins,
      writerCoins: adEligible ? Math.round((adPoolCoins * adShareBps) / 10_000) : 0,
      windowDays: AD_WINDOW_DAYS,
    },
    deductions: {
      gatewayFeeCoins: deductions._sum.gatewayFeeCoins ?? 0,
      refundCoins: deductions._sum.refundCoins ?? 0,
      tdsCoins: paidPayouts._sum.tdsCoins ?? 0,
      netPaidCoins: paidPayouts._sum.netCoins ?? 0,
    },
  };
}

import type { FastifyInstance } from 'fastify';
import { KYC, STORY_READABLE_STATUS, kycSchema, nextPayoutDate } from '@qisso/shared';
import { config } from '../../config.js';
import { encrypt, hmacHex } from '../../lib/crypto.js';
import { prisma } from '../../lib/db.js';

import { conflict, tooManyRequests } from '../../lib/errors.js';
import { parse } from '../../lib/http.js';
import { pendingPayoutCoins } from '../coins/service.js';
import { approveMaturedEarnings, earningsTotals, getRevenueSettings, revenueBreakdown, revenueShareView } from './service.js';
import { decideTds } from './tds.js';
import { writerStanding } from '../writer-studio/writerBadge.js';



export async function authorRoutes(app: FastifyInstance): Promise<void> {
  app.get('/kyc', async (req) => {
    const auth = await app.authenticate(req);
    const kyc = await prisma.kyc.findUnique({ where: { userId: auth.id } });
    return toKycView(kyc);
  });

  app.post('/kyc', async (req) => {
    const auth = await app.requireRole(req, ['WRITER', 'ADMIN']);
    const input = parse(kycSchema, req.body);

    if (!KYC.panFormat.test(input.pan)) {
      throw conflict('invalid_pan', 'PAN must look like ABCDE1234F');
    }

    const existing = await prisma.kyc.findUnique({ where: { userId: auth.id } });
    if (existing?.status === 'VERIFIED') {
      throw conflict('kyc_verified', 'Your KYC is already verified');
    }

    const now = new Date();
    if (
      existing &&
      existing.attempts >= KYC.maxAttempts &&
      existing.lastAttemptAt &&
      now.getTime() - existing.lastAttemptAt.getTime() < KYC.attemptWindowMs
    ) {
      throw tooManyRequests('Too many KYC attempts. Try again after 24 hours.');
    }

    // One PAN, one account — enforced by a keyed hash so the raw PAN is never compared.
    const panHash = hmacHex(input.pan);
    const clash = await prisma.kyc.findUnique({ where: { panHash } });
    if (clash && clash.userId !== auth.id) {
      throw conflict('pan_in_use', 'This PAN is already linked to another account');
    }

    const encrypted = encrypt(input.pan);
    const verified = config.kycAutoVerify;
    const data = {
      panHash,
      panCiphertext: encrypted.ciphertext,
      panIv: encrypted.iv,
      panAuthTag: encrypted.authTag,
      panLast4: input.pan.slice(-4),
      status: verified ? 'VERIFIED' : 'PENDING',
      attempts: (existing?.attempts ?? 0) + 1,
      lastAttemptAt: now,
      digilockerVerified: input.digilockerVerified,
      verifiedAt: verified ? now : null,
    };

    const kyc = await prisma.kyc.upsert({
      where: { userId: auth.id },
      create: { userId: auth.id, ...data },
      update: data,
    });

    return toKycView(kyc);
  });

  /**
   * The writer's earning dashboard (PRD §17): what is still pending inside the
   * refund window, what is approved and withdrawable, what has been paid, and
   * the split that produced each number.
   */
  app.get('/earnings', async (req) => {
    const auth = await app.requireRole(req, ['WRITER', 'ADMIN']);
    await approveMaturedEarnings({ authorId: auth.id });

    const [totals, terms, kyc, recent, account, pendingPayout, paidOut] = await Promise.all([
      earningsTotals(auth.id),
      getRevenueSettings(),
      prisma.kyc.findUnique({ where: { userId: auth.id } }),
      prisma.authorEarning.findMany({
        where: { authorId: auth.id },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
      prisma.payoutAccount.findUnique({ where: { authorId: auth.id } }),
      pendingPayoutCoins(auth.id),
      prisma.payoutRequest.aggregate({
        where: { authorId: auth.id, status: 'PAID' },
        _sum: { coins: true },
      }),
    ]);

    return {
      totalAuthorCoins: totals.totalCoins,
      pendingCoins: totals.pendingCoins,
      approvedCoins: totals.approvedCoins,
      paidOutCoins: totals.paidCoins,
      availableCoins: totals.availableCoins,
      inFlightCoins: totals.inFlightCoins,
      pendingPayoutCoins: pendingPayout,
      paidPayoutCoins: paidOut._sum.coins ?? 0,
      kycStatus: kyc?.status ?? 'NOT_STARTED',
      minPayoutCoins: terms.minPayoutCoins,
      nextPayoutAt: nextPayoutDate(new Date()).toISOString(),
      bankOnFile: Boolean(account),
      revenueShare: revenueShareView(terms),
      recent: recent.map(toEarningView),
    };
  });

  /** Chapter-wise, story-wise and source-wise revenue, plus the ad eligibility state. */
  app.get('/earnings/breakdown', async (req) => {
    const auth = await app.requireRole(req, ['WRITER', 'ADMIN']);
    await approveMaturedEarnings({ authorId: auth.id });
    return revenueBreakdown(auth.id);
  });

  /** The commercial terms, shown before they are applied (PRD §17.1). */
  app.get('/revenue-share', async () => revenueShareView(await getRevenueSettings()));

  /** What the writer's TDS position looks like for the running financial year. */
  app.get('/earnings/tds', async (req) => {
    const auth = await app.requireRole(req, ['WRITER', 'ADMIN']);
    const kyc = await prisma.kyc.findUnique({ where: { userId: auth.id } });
    const decision = await decideTds(auth.id, 0);
    return {
      financialYear: decision.financialYear,
      section: config.payouts.tds.section,
      rate: kyc?.status === 'VERIFIED' ? config.payouts.tds.rate : 0.2,
      thresholdCoins: Math.round(config.payouts.tds.thresholdPaise / 100),
      paidThisYearCoins: decision.paidThisYearCoins,
      panOnFile: kyc?.status === 'VERIFIED',
    };
  });

  app.get('/me/profile', async (req) => {
    const auth = await app.authenticate(req);
    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

    const [
      followerCount,
      followingCount,
      publishedStoryCount,
      draftStoryCount,
      postCount,
      storyReads,
      readStoryCount,
      weekReads,
      wallet,
      membership,
      gifts,
    ] = await Promise.all([
      prisma.follow.count({ where: { followingId: auth.id, status: 'ACCEPTED' } }),
      prisma.follow.count({ where: { followerId: auth.id, status: 'ACCEPTED' } }),
      prisma.story.count({ where: { authorId: auth.id, status: { in: [...STORY_READABLE_STATUS] } } }),
      prisma.story.count({ where: { authorId: auth.id, status: 'DRAFT' } }),
      prisma.post.count({ where: { authorId: auth.id, deletedAt: null } }),
      prisma.story.aggregate({ where: { authorId: auth.id }, _sum: { readCount: true } }),
      prisma.readProgress.count({ where: { userId: auth.id } }),
      prisma.readProgress.count({ where: { userId: auth.id, updatedAt: { gte: weekAgo } } }),
      prisma.wallet.findUnique({ where: { userId: auth.id } }),
      prisma.membership.findUnique({ where: { userId: auth.id } }),
      prisma.gift.aggregate({ where: { authorId: auth.id }, _sum: { coins: true } }),
    ]);
    const standing = await writerStanding(auth.id);

    const daysRemaining = membership
      ? Math.max(0, Math.ceil((membership.expiresAt.getTime() - Date.now()) / 86_400_000))
      : null;

    return {
      followerCount,
      followingCount,
      publishedStoryCount,
      draftStoryCount,
      postCount,
      totalReads: storyReads._sum.readCount ?? 0,
      readStoryCount,
      weekReads,
      coinBalance: wallet?.coinBalance ?? 0,
      lifetimeEarned: wallet?.lifetimeEarned ?? 0,
      writerStanding: standing,
      supportCoins: gifts._sum.coins ?? 0,
      membership: membership
        ? {
            tier: membership.tier,
            status: membership.status,
            daysRemaining,
            expiresAt: membership.expiresAt.toISOString(),
          }
        : {
            tier: null,
            status: null,
            daysRemaining: null,
            expiresAt: null,
          },
    };
  });

  /** Supporters wall: everyone who backed this author with sticker coins. */
  app.get('/me/supporters', async (req) => {
    const auth = await app.authenticate(req);
    const rows = await prisma.gift.groupBy({
      by: ['fromUserId'],
      where: { authorId: auth.id },
      _sum: { coins: true },
      _max: { createdAt: true },
      orderBy: { _sum: { coins: 'desc' } },
      take: 20,
    });
    const users = await prisma.user.findMany({
      where: { id: { in: rows.map((row) => row.fromUserId) } },
      select: { id: true, displayName: true, avatarUrl: true, verifiedTier: true },
    });
    const byId = new Map(users.map((user) => [user.id, user]));

    return rows.flatMap((row) => {
      const user = byId.get(row.fromUserId);
      if (!user) return [];
      return [
        {
          userId: user.id,
          displayName: user.displayName,
          avatarUrl: user.avatarUrl,
          verifiedTier: user.verifiedTier,
          coins: row._sum.coins ?? 0,
          lastSupportAt: (row._max.createdAt ?? new Date()).toISOString(),
        },
      ];
    });
  });
}

function toKycView(
  kyc: {
    status: string;
    panLast4: string;
    attempts: number;
    verifiedAt: Date | null;
  } | null,
) {
  return {
    status: kyc?.status ?? 'NOT_STARTED',
    panLast4: kyc?.panLast4 ?? null,
    attemptsRemaining: Math.max(0, KYC.maxAttempts - (kyc?.attempts ?? 0)),
    verifiedAt: kyc?.verifiedAt?.toISOString() ?? null,
  };
}

function toEarningView(row: {
  id: string;
  source: string;
  storyId: string | null;
  chapterId: string | null;
  grossCoins: number;
  gatewayFeeCoins: number;
  shareBps: number;
  authorCoins: number;
  platformCoins: number;
  refundCoins: number;
  netCoins: number;
  status: string;
  createdAt: Date;
  approvedAt: Date | null;
  paidAt: Date | null;
}) {
  return {
    id: row.id,
    source: row.source as 'UNLOCK' | 'GIFT' | 'AD',
    storyId: row.storyId,
    chapterId: row.chapterId,
    grossCoins: row.grossCoins,
    gatewayFeeCoins: row.gatewayFeeCoins,
    shareBps: row.shareBps,
    authorCoins: row.authorCoins,
    platformCoins: row.platformCoins,
    refundCoins: row.refundCoins,
    netCoins: row.netCoins,
    status: row.status as 'PENDING' | 'APPROVED' | 'PAID',
    createdAt: row.createdAt.toISOString(),
    approvedAt: row.approvedAt?.toISOString() ?? null,
    paidAt: row.paidAt?.toISOString() ?? null,
  };
}

import type { Chapter, CoinTransaction, Membership, Story, User } from '@prisma/client';
import {
  COIN_EXPIRY_POLICY,
  type CoinTransactionView,
  type CoinTxType,
  type StorySummary,
} from '@qisso/shared';
import { isFreeTierChapter } from '../modules/chapters/chapterAccess.js';

export interface PublicUserView {
  id: string;
  email: string;
  displayName: string;
  username: string | null;
  bio: string | null;
  role: string;
  locale: string;
  contentLocale: string;
  avatarUrl: string | null;
  coverUrl: string | null;
  country: string | null;
  phone: string | null;
  birthDate: string | null;
  gender: string | null;
  verified: boolean;
  verifiedTier: string | null;
  messagePrivacy: string;
  profileVisibility: 'PUBLIC' | 'PRIVATE';
  adFree: boolean;
  /** False until the confirmation link is opened. */
  emailVerified: boolean;
  twoFactorEnabled: boolean;
  createdAt: string;
}

/** A paid tier only stops ads while it is both ACTIVE and unexpired. */
export function isAdFree(membership: Membership | null | undefined): boolean {
  return Boolean(
    membership && membership.status === 'ACTIVE' && membership.expiresAt.getTime() > Date.now(),
  );
}

/** A user row with the membership relation loaded, as the auth routes fetch it. */
export type UserWithMembership = User & { membership: Membership | null };

export function toPublicUser(
  user: User,
  membership?: Membership | null,
): PublicUserView {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    username: user.username,
    bio: user.bio,
    role: user.role,
    locale: user.locale,
    contentLocale: user.contentLocale,
    avatarUrl: user.avatarUrl,
    coverUrl: user.coverUrl,
    country: user.country,
    phone: user.phone,
    birthDate: user.birthDate,
    gender: user.gender,
    verified: user.verified,
    verifiedTier: user.verifiedTier ?? null,
    messagePrivacy: user.messagePrivacy ?? 'EVERYONE',
    profileVisibility: (user.profileVisibility ?? 'PUBLIC') as 'PUBLIC' | 'PRIVATE',
    adFree: isAdFree(membership),
    emailVerified: Boolean(user.emailVerifiedAt),
    twoFactorEnabled: Boolean(user.totpEnabledAt),
    createdAt: user.createdAt.toISOString(),
  };
}

export function ratingAverage(story: Pick<Story, 'ratingSum' | 'ratingCount'>): number | null {
  if (story.ratingCount === 0) return null;
  return Math.round((story.ratingSum / story.ratingCount) * 10) / 10;
}

export function toStorySummary(
  story: Story & {
    author: Pick<User, 'id' | 'displayName' | 'avatarUrl' | 'verified'>;
    authorWriterBadge?: boolean;
    categories?: { slug: string }[];
    tags?: { tag: string }[];
  },
): StorySummary {
  return {
    id: story.id,
    slug: story.slug,
    title: story.title,
    description: story.description,
    language: story.language as StorySummary['language'],
    category: story.category as StorySummary['category'],
    // Stories filed before the shelf catalogue only carry their primary one.
    categories: (story.categories?.length
      ? story.categories.map((row) => row.slug)
      : [story.category]) as StorySummary['categories'],
    tags: (story.tags ?? []).map((row) => row.tag),
    coverUrl: story.coverUrl,
    status: story.status as StorySummary['status'],
    chapterCount: story.chapterCount,
    freeChapterCount: story.freeChapterCount,
    // Premium is a derived fact: paid chapters make a story a premium story.
    isPremium: story.chapterCount > story.freeChapterCount,
    likeCount: story.likeCount,
    ratingAverage: ratingAverage(story),
    ratingCount: story.ratingCount,
    readCount: story.readCount,
    shareCount: story.shareCount,
    commentCount: story.commentCount,
    author: {
      id: story.author.id,
      displayName: story.author.displayName,
      avatarUrl: story.author.avatarUrl,
      verified: story.author.verified,
      writerBadge: story.authorWriterBadge ?? false,
    },
    sponsored: story.sponsored,
    sponsorName: story.sponsorName,
    publishedAt: story.publishedAt?.toISOString() ?? null,
    updatedAt: story.updatedAt.toISOString(),
  };
}

export function toChapterSummary(chapter: Chapter, isUnlocked: boolean) {
  const isFreeTier = isFreeTierChapter(chapter.index);
  return {
    id: chapter.id,
    index: chapter.index,
    title: chapter.title,
    isPremium: chapter.isPremium,
    coinPrice: chapter.coinPrice,
    status: chapter.status,
    isUnlocked: isFreeTier || !chapter.isPremium || isUnlocked,
    isFreeTier,
    adEligible: chapter.adEligible,
    wordCount: chapter.wordCount,
    publishedAt: chapter.publishedAt?.toISOString() ?? null,
    description: chapter.description,
    publishAt: chapter.publishAt?.toISOString() ?? null,
  };
}

export function toWalletView(wallet: {
  coinBalance: number;
  lifetimePurchased: number;
  lifetimeSpent: number;
  lifetimeEarned: number;
}, pendingPayoutCoins: number) {
  return {
    coinBalance: wallet.coinBalance,
    lifetimePurchased: wallet.lifetimePurchased,
    lifetimeSpent: wallet.lifetimeSpent,
    lifetimeEarned: wallet.lifetimeEarned,
    pendingPayoutCoins,
    // The declared policy travels with the balance so every client says the same thing.
    expiryPolicy: { ...COIN_EXPIRY_POLICY },
  };
}

/** One ledger row as every client reads it (PRD §15). */
export function toTransactionView(row: CoinTransaction): CoinTransactionView {
  return {
    id: row.id,
    type: row.type as CoinTxType,
    delta: row.delta,
    balanceAfter: row.balanceAfter,
    reference: row.reference,
    createdAt: row.createdAt.toISOString(),
    review:
      row.reviewedAt && row.reviewVerdict
        ? {
            verdict: row.reviewVerdict as 'OK' | 'SUSPICIOUS',
            note: row.reviewNote,
            at: row.reviewedAt.toISOString(),
          }
        : null,
  };
}

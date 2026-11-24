import type { Chapter, Story, User } from '@prisma/client';

export interface PublicUserView {
  id: string;
  email: string;
  displayName: string;
  role: string;
  locale: string;
  avatarUrl: string | null;
  phone: string | null;
  birthDate: string | null;
  gender: string | null;
  verified: boolean;
  verifiedTier: string | null;
  messagePrivacy: string;
  createdAt: string;
}

export function toPublicUser(user: User): PublicUserView {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    role: user.role,
    locale: user.locale,
    avatarUrl: user.avatarUrl,
    phone: user.phone,
    birthDate: user.birthDate,
    gender: user.gender,
    verified: user.verified,
    verifiedTier: user.verifiedTier ?? null,
    messagePrivacy: user.messagePrivacy ?? 'EVERYONE',
    createdAt: user.createdAt.toISOString(),
  };
}

export function ratingAverage(story: Pick<Story, 'ratingSum' | 'ratingCount'>): number | null {
  if (story.ratingCount === 0) return null;
  return Math.round((story.ratingSum / story.ratingCount) * 10) / 10;
}

export function toStorySummary(
  story: Story & { author: Pick<User, 'id' | 'displayName' | 'avatarUrl' | 'verified'> },
) {
  return {
    id: story.id,
    slug: story.slug,
    title: story.title,
    description: story.description,
    language: story.language,
    category: story.category,
    coverUrl: story.coverUrl,
    status: story.status,
    chapterCount: story.chapterCount,
    freeChapterCount: story.freeChapterCount,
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
    },
    publishedAt: story.publishedAt?.toISOString() ?? null,
    updatedAt: story.updatedAt.toISOString(),
  };
}

export function toChapterSummary(chapter: Chapter, isUnlocked: boolean) {
  return {
    id: chapter.id,
    index: chapter.index,
    title: chapter.title,
    isPremium: chapter.isPremium,
    coinPrice: chapter.coinPrice,
    status: chapter.status,
    isUnlocked: !chapter.isPremium || isUnlocked,
    wordCount: chapter.wordCount,
    publishedAt: chapter.publishedAt?.toISOString() ?? null,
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
  };
}

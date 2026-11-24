import type { CategorySlug, ChapterStatus, LanguageCode, Role, StoryStatus } from './constants.js';

export interface PublicUser {
  id: string;
  displayName: string;
  role: Role;
  locale: LanguageCode;
  avatarUrl: string | null;
  createdAt: string;
}

export interface AuthorSummary extends PublicUser {
  storyCount: number;
  followerCount: number;
  isFollowing?: boolean;
}

export interface StorySummary {
  id: string;
  slug: string;
  title: string;
  description: string;
  language: LanguageCode;
  category: CategorySlug;
  coverUrl: string | null;
  status: StoryStatus;
  chapterCount: number;
  freeChapterCount: number;
  likeCount: number;
  ratingAverage: number | null;
  ratingCount: number;
  readCount: number;
  author: Pick<PublicUser, 'id' | 'displayName' | 'avatarUrl'>;
  publishedAt: string | null;
  updatedAt: string;
}

export interface ChapterSummary {
  id: string;
  index: number;
  title: string;
  isPremium: boolean;
  coinPrice: number;
  status: ChapterStatus;
  isUnlocked: boolean;
  wordCount: number;
  publishedAt: string | null;
}

export interface StoryDetail extends StorySummary {
  chapters: ChapterSummary[];
  isFollowingAuthor: boolean;
  myRating: number | null;
  myReaction: 'LIKE' | null;
}

export interface ChapterContent {
  id: string;
  storyId: string;
  index: number;
  title: string;
  body: string;
  isPremium: boolean;
  coinPrice: number;
  isUnlocked: boolean;
  /** True when the body is withheld because the chapter is locked. */
  locked: boolean;
  nextChapterIndex: number | null;
  previousChapterIndex: number | null;
}

export interface WalletSnapshot {
  coinBalance: number;
  lifetimePurchased: number;
  lifetimeSpent: number;
  lifetimeEarned: number;
  pendingPayoutCoins: number;
}

export interface CoinPackView {
  id: string;
  coins: number;
  priceInPaise: number;
  label: string;
}

export interface PaymentOrderView {
  orderId: string;
  provider: 'razorpay';
  providerOrderId: string;
  amountInPaise: number;
  coins: number;
  currency: 'INR';
  keyId: string;
  status: 'CREATED' | 'PAID' | 'FAILED';
}

export interface CommentView {
  id: string;
  body: string;
  createdAt: string;
  author: Pick<PublicUser, 'id' | 'displayName' | 'avatarUrl'>;
}

export interface KycView {
  status: 'NOT_STARTED' | 'PENDING' | 'VERIFIED' | 'REJECTED';
  panLast4: string | null;
  attemptsRemaining: number;
  verifiedAt: string | null;
}

export interface EarningView {
  id: string;
  source: 'UNLOCK' | 'GIFT';
  grossCoins: number;
  authorCoins: number;
  platformCoins: number;
  createdAt: string;
}

export interface EarningsSummary {
  totalAuthorCoins: number;
  availableCoins: number;
  pendingPayoutCoins: number;
  paidOutCoins: number;
  kycStatus: KycView['status'];
  recent: EarningView[];
}

export interface PayoutView {
  id: string;
  coins: number;
  status: 'REQUESTED' | 'PROCESSING' | 'PAID' | 'REJECTED';
  bankAccountMasked: string | null;
  createdAt: string;
}

export interface Paginated<T> {
  items: T[];
  nextCursor: string | null;
}

export interface AuthSession {
  token: string;
  user: PublicUser;
}

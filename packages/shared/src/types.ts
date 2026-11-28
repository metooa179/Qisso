import type {
  CategorySlug,
  ChapterStatus,
  LanguageCode,
  MessagePrivacy,
  Role,
  StoryStatus,
  TickTier,
  UnlockMethod,
} from './constants.js';

export interface PublicUser {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  /** Interface language (Hindi or English). */
  locale: LanguageCode;
  /** Rachana language — what this account writes in and prefers to read. */
  contentLocale: LanguageCode;
  avatarUrl: string | null;
  phone: string | null;
  birthDate: string | null;
  gender: string | null;
  /** Blue tick: identity checked by the Qisso team. */
  verified: boolean;
  /** Which tick the account holds — silver, gold or diamond. */
  verifiedTier: TickTier | null;
  /** Who may open a direct message thread with this account. */
  messagePrivacy: MessagePrivacy;
  /** True while a paid membership is active — those readers see no ads. */
  adFree: boolean;
  /** False until the confirmation link is opened; gates nothing, warns in the UI. */
  emailVerified: boolean;
  /** True once TOTP enrolment finished; login then asks for the 6-digit code. */
  twoFactorEnabled: boolean;
  createdAt: string;
}

/**
 * Where a writer stands against the लेखक batch bars. Sent with profiles and
 * story pages so the badge and the progress hint never disagree.
 */
export interface WriterStanding {
  followers: number;
  views: number;
  writerBadge: boolean;
}

export interface AuthorSummary extends PublicUser {
  storyCount: number;
  followerCount: number;
  isFollowing?: boolean;
}

/** One-shot payload for the profile screen, so the header never renders half-empty. */
export interface MyProfileView {
  followerCount: number;
  followingCount: number;
  publishedStoryCount: number;
  draftStoryCount: number;
  postCount: number;
  /** Reads across everything this account has published. */
  totalReads: number;
  /** Stories this account has opened in the reader. */
  readStoryCount: number;
  /** Stories read in the last seven days, used by the reading challenge. */
  weekReads: number;
  coinBalance: number;
  lifetimeEarned: number;
  /** लेखक batch standing: 250 followers and 2,000 views earn the badge. */
  writerStanding: WriterStanding;
  /** Coins readers have sent as support stickers. */
  supportCoins: number;
  membership: {
    tier: TickTier | null;
    status: string | null;
    daysRemaining: number | null;
    expiresAt: string | null;
  };
}

export interface SupporterView {
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  verifiedTier: TickTier | null;
  coins: number;
  lastSupportAt: string;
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
  shareCount: number;
  commentCount: number;
  author: Pick<PublicUser, 'id' | 'displayName' | 'avatarUrl' | 'verified'> & {
    writerBadge?: boolean;
  };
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
  /** True for the free opening chapters that ignore `coinPrice`. */
  isFreeTier: boolean;
  wordCount: number;
  publishedAt: string | null;
}

export interface StoryDetail extends StorySummary {
  chapters: ChapterSummary[];
  isFollowingAuthor: boolean;
  myRating: number | null;
  /** True once the viewer has rated or reviewed this story. */
  myReviewed: boolean;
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
  /** First `CHAPTER_ACCESS.freeChapters` chapters are free whatever the price. */
  isFreeTier: boolean;
  /** How the reader got in, when they are in: coins, a rewarded ad, or the wait. */
  unlockedWith: UnlockMethod | null;
  /**
   * Unlock paths this chapter offers. Stories by a लेखक-batch writer leave out
   * `AD`, so the paywall must render the buttons from this list, not from taste.
   */
  unlockMethods: UnlockMethod[];
  /**
   * When the chapter opens for free on its own. Present for a signed-in reader
   * looking at a locked chapter; the clock starts on their first locked visit.
   */
  freeAt: string | null;
  nextChapterIndex: number | null;
  previousChapterIndex: number | null;
  storySlug: string;
  storyTitle: string;
  author: Pick<PublicUser, 'id' | 'displayName' | 'avatarUrl' | 'verified'> & {
    writerBadge?: boolean;
  };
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
  /** CONSUMED is a membership order whose entitlement has already landed. */
  status: 'CREATED' | 'PAID' | 'CONSUMED' | 'FAILED';
}

export interface CoinTransactionView {
  id: string;
  delta: number;
  type: string;
  balanceAfter: number;
  reference: string | null;
  createdAt: string;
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
  /** Coins needed before the monthly withdrawal runs. */
  minPayoutCoins: number;
  /** Next automatic withdrawal date (the 30th, or the last day of a short month). */
  nextPayoutAt: string;
  /** True once bank details are saved, which the automatic payout needs. */
  bankOnFile: boolean;
  recent: EarningView[];
}

export interface PayoutAccountView {
  bankAccountMasked: string;
  ifsc: string;
  accountHolderName: string;
  updatedAt: string;
}

export interface PayoutView {
  id: string;
  /** Gross amount in coins (= rupees) before TDS. */
  coins: number;
  grossCoins: number;
  /** Withheld under section 194J. */
  tdsCoins: number;
  /** What actually reached the bank account. */
  netCoins: number;
  status: 'REQUESTED' | 'PROCESSING' | 'PAID' | 'REJECTED';
  /** MANUAL when the writer asked, AUTO when the monthly settlement ran. */
  mode: 'MANUAL' | 'AUTO';
  bankAccountMasked: string | null;
  utr: string | null;
  failureReason: string | null;
  createdAt: string;
}

/** Machine translations published for a story, as the reader sees them. */
export interface StoryTranslationsView {
  providerConfigured: boolean;
  story: {
    storyId: string;
    locale: string;
    title: string;
    description: string;
    provider: string;
  }[];
  chapters: {
    chapterId: string;
    locale: string;
    title: string;
    body: string;
    provider: string;
  }[];
}

export interface Paginated<T> {
  items: T[];
  nextCursor: string | null;
}

export interface AuthSession {
  token: string;
  user: PublicUser;
}

export interface SupportAction {
  label: string;
  href: string;
}

export interface SupportReply {
  intent: string;
  reply: string;
  actions: SupportAction[];
  suggestions: string[];
  escalate: boolean;
}

export interface AdminOverview {
  users: { total: number; readers: number; writers: number; newThisWeek: number };
  content: { stories: number; publishedStories: number; chapters: number };
  revenue: {
    grossPaise: number;
    coinsSold: number;
    ordersPaid: number;
    coinsSpent: number;
    authorCoins: number;
    platformCoins: number;
  };
  payouts: { pendingCount: number; pendingCoins: number };
  moderation: { openReports: number };
  series: Array<{ date: string; paise: number; signups: number }>;
  topStories: Array<{
    id: string;
    title: string;
    readCount: number;
    likeCount: number;
    chapterCount: number;
  }>;
}

export interface AdminUserRow {
  id: string;
  email: string;
  displayName: string;
  role: string;
  locale: string;
  banned: boolean;
  verified: boolean;
  verifiedTier?: TickTier | null;
  coins: number;
  createdAt: string;
}

export interface AdminStoryRow {
  id: string;
  slug: string;
  title: string;
  status: string;
  language: string;
  category: string;
  chapterCount: number;
  readCount: number;
  author: { id: string; displayName: string };
  updatedAt: string;
}

export interface AdminPaymentRow {
  id: string;
  coins: number;
  amountInPaise: number;
  status: string;
  providerOrderId: string;
  createdAt: string;
  paidAt: string | null;
  user: { id: string; displayName: string; email: string };
}

export interface AdminPayoutRow {
  id: string;
  coins: number;
  grossCoins: number;
  tdsCoins: number;
  netCoins: number;
  status: string;
  mode: string;
  bankAccountMasked: string;
  ifsc: string;
  accountHolderName: string;
  utr: string | null;
  failureReason: string | null;
  createdAt: string;
  processedAt: string | null;
  author: { id: string; displayName: string; email: string };
}

export interface AdminKycRow {
  id: string;
  userId: string;
  panLast4: string;
  status: 'PENDING' | 'VERIFIED' | 'REJECTED';
  attempts: number;
  digilockerVerified: boolean;
  reviewNote: string | null;
  createdAt: string;
  user: { id: string; displayName: string; email: string; createdAt: string };
}

export interface AdminModerationRow {
  id: string;
  slug: string;
  title: string;
  language: string;
  category: string;
  chapterCount: number;
  author: { id: string; displayName: string; email: string };
  chapters: { id: string; index: number; title: string }[];
  updatedAt: string;
}

/** Where the writer stands for TDS in the running financial year. */
export interface TdsSummary {
  financialYear: string;
  section: string;
  rate: number;
  thresholdCoins: number;
  paidThisYearCoins: number;
  panOnFile: boolean;
}

export interface AdminReportRow {
  id: string;
  targetType: string;
  targetId: string;
  reason: string;
  details: string | null;
  status: string;
  adminNote: string | null;
  createdAt: string;
  reporter: { id: string; displayName: string };
  /** Enough of the reported thing to judge it without leaving the queue. */
  targetPreview: AdminTargetPreview | null;
}

export interface AdminTargetPreview {
  kind: 'STORY' | 'CHAPTER' | 'COMMENT' | 'USER' | 'MISSING';
  title: string;
  excerpt: string | null;
  href: string | null;
}

/** One line of an account's coin history, joined for the support drawer. */
export interface CoinLedgerRow {
  id: string;
  delta: number;
  type: string;
  balanceAfter: number;
  reference: string | null;
  createdAt: string;
}

export interface AdminAuditRow {
  id: string;
  action: string;
  targetType: string;
  targetId: string;
  metadata: string | null;
  createdAt: string;
  actor: { id: string; displayName: string; role: string } | null;
}

/** Everything support needs about one account, on a single call. */
export interface AdminUserDetail {
  user: AdminUserRow & {
    phone: string | null;
    emailVerifiedAt: string | null;
    emailVerified: boolean;
    twoFactorEnabled: boolean;
    messagePrivacy: string;
    banReason: string | null;
    bannedUntil: string | null;
    bannedBy: string | null;
    lastLoginAt: string | null;
    membership: { tier: string; status: string; expiresAt: string } | null;
  };
  wallet: {
    coinBalance: number;
    lifetimePurchased: number;
    lifetimeSpent: number;
    lifetimeEarned: number;
  };
  counts: {
    stories: number;
    chapters: number;
    comments: number;
    unlocks: number;
    earnings: number;
    payouts: number;
    reportsAgainst: number;
    reportsFiled: number;
  };
  kyc: { panLast4: string; status: string; attempts: number } | null;
  devices: { platform: string; lastSeenAt: string }[];
  ledger: CoinLedgerRow[];
  payouts: AdminPayoutRow[];
  audit: AdminAuditRow[];
}

export interface AdminCommentRow {
  id: string;
  body: string;
  hidden: boolean;
  createdAt: string;
  reports: number;
  user: { id: string; displayName: string; email: string };
  story: { id: string; slug: string; title: string };
}

export interface AdminChatRow {
  id: string;
  body: string;
  createdAt: string;
  room: { id: string; kind: string; title: string | null };
  user: { id: string; displayName: string };
}

export interface AdminWriterRow {
  id: string;
  displayName: string;
  email: string;
  followers: number;
  reads: number;
  stories: number;
  earnedCoins: number;
  badge: string | null;
}

export interface AdminSettlementRow {
  id: string;
  period: string;
  trigger: string;
  payoutCount: number;
  grossCoins: number;
  tdsCoins: number;
  netCoins: number;
  skipped: number;
  failure: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface AdminBroadcastRow {
  id: string;
  title: string;
  body: string;
  href: string | null;
  segment: string;
  recipients: number;
  createdAt: string;
  actor: { id: string; displayName: string } | null;
}

export interface AdminSystemView {
  environment: string;
  version: string;
  database: 'ok' | 'down';
  databaseProvider: string;
  integrations: Record<string, boolean>;
  flags: {
    moderationReview: boolean;
    tdsEnabled: boolean;
    demoAuth: boolean;
    devPayments: boolean;
    kycAutoVerify: boolean;
  };
  counts: {
    users: number;
    banned: number;
    writers: number;
    stories: number;
    chapters: number;
    pendingReview: number;
    openReports: number;
    pendingKyc: number;
    pendingPayouts: number;
    pushDevices: number;
    emailVerified: number;
  };
  lastSettlement: AdminSettlementRow | null;
  settlementIntervalHours: number;
}

export interface AdminPaymentDetail {
  order: AdminPaymentRow & {
    provider: string;
    providerPaymentId: string | null;
    refundedAt: string | null;
    refundReason: string | null;
    packId: string;
  };
  ledger: CoinLedgerRow[];
}

export interface StoryAnalytics {
  storyId: string;
  slug: string;
  title: string;
  views: number;
  comments: number;
  shares: number;
  likes: number;
  ratingAverage: number | null;
  ratingCount: number;
  revenueCoins: number;
}

export interface AuthorAnalytics {
  totals: {
    stories: number;
    views: number;
    comments: number;
    shares: number;
    likes: number;
    followers: number;
    ratingAverage: number | null;
    revenueCoins: number;
    adImpressions: number;
  };
  stories: StoryAnalytics[];
  daily: Array<{ day: string; views: number; shares: number; comments: number }>;
  adPlacements: Array<{ placement: string; impressions: number }>;
}

export type { AdPlacement } from './constants.js';

export interface AdStats {
  total: number;
  byPlacement: Array<{ placement: string; impressions: number }>;
  /** Which ad network filled the slot: house promos versus a third party. */
  byNetwork: Array<{ network: string; impressions: number }>;
  /** Distinct readers who saw at least one ad in the window. */
  reach: number;
  daily: Array<{ day: string; impressions: number }>;
}

export interface PostAuthor {
  id: string;
  displayName: string;
  avatarUrl: string | null;
  verified: boolean;
  verifiedTier: TickTier | null;
}

export interface PostView {
  id: string;
  body: string;
  imageUrl: string | null;
  videoUrl: string | null;
  likeCount: number;
  commentCount: number;
  likedByMe: boolean;
  createdAt: string;
  author: PostAuthor;
  comments: PostCommentView[];
}

export interface PostCommentView {
  id: string;
  body: string;
  createdAt: string;
  author: Pick<PostAuthor, 'id' | 'displayName' | 'avatarUrl' | 'verifiedTier'>;
}

export interface StoryGifterView {
  id: string;
  coins: number;
  giftId: string | null;
  label: string | null;
  art: string | null;
  message: string | null;
  createdAt: string;
  supporter: { id: string; displayName: string; avatarUrl: string | null };
}

export interface ChatRoomView {
  id: string;
  name: string;
  kind: 'PUBLIC' | 'SUPERFAN' | 'DIRECT';
  description: string | null;
  memberCount: number;
  unreadCount: number;
  lastMessage: { body: string; createdAt: string; authorName: string } | null;
  /** Direct rooms carry the other participant so the list can show their name. */
  peer: PostAuthor | null;
  isMember: boolean;
  /** False for a superfan room the viewer has no active membership for. */
  canRead: boolean;
}

export interface ChatMessageView {
  id: string;
  roomId: string;
  body: string;
  createdAt: string;
  deleted: boolean;
  mine: boolean;
  author: Pick<PostAuthor, 'id' | 'displayName' | 'avatarUrl' | 'verifiedTier'>;
}

export interface NotificationView {
  id: string;
  type: string;
  /** Keyed copy the client renders in its own language; null for free-text broadcasts. */
  titleKey: string | null;
  params: Record<string, string | number> | null;
  bodyKey: string | null;
  bodyParams: Record<string, string | number> | null;
  /** Hindi rendering of the key — only a fallback for clients that predate the keys. */
  title: string;
  body: string | null;
  href: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface MembershipPlanView {
  id: string;
  tier: TickTier;
  label: string;
  priceInPaise: number;
  days: number;
  perks: string[];
}

export interface MembershipView {
  tier: TickTier | null;
  status: 'ACTIVE' | 'CANCELLED' | null;
  startedAt: string | null;
  expiresAt: string | null;
  priceInPaise: number | null;
  daysRemaining: number | null;
}

export interface PhoneAuthChallenge {
  phone: string;
  /** True when a real SMS gateway accepted the message. */
  sent: boolean;
  provider: 'msg91' | 'twilio' | 'none';
  /** Present outside production so the code can be shown in the UI. */
  devCode: string | null;
  expiresInSeconds: number;
}

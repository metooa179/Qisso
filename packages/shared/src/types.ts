import type {
  AdminCapability,
  CategorySlug,
  ChapterFeedbackKind,
  ChapterStatus,
  ChapterWriterStatus,
  HomeSectionId,
  LanguageCode,
  MessagePrivacy,
  ProfileVisibility,
  Role,
  StoryStatus,
  TickTier,
  UnlockMethod,
} from './constants.js';
import type { RichDoc } from './richText.js';

/** One row of the language catalogue the server owns. */
export interface LanguageView {
  code: string;
  /** Name in its own script — what a picker shows. */
  label: string;
  /** English name, for search and admin tables. */
  english: string;
  /** Right-to-left script; readers flip text direction on this. */
  rtl: boolean;
  /** Writers may file a story in it. */
  content: boolean;
  enabled: boolean;
}

/** One shelf in the live catalogue, as the writer picker and discover grid see it. */
export interface CategoryView {
  slug: string;
  label: string;
  english: string;
  group: string;
  sortOrder: number;
  active: boolean;
  /** Published stories filed under it, for the browse grid. */
  storyCount: number;
}

export interface CategoryGroupView {
  slug: string;
  label: string;
  english: string;
  categories: CategoryView[];
}

/**
 * `GET /categories` — the shelf catalogue, grouped the way the PRD lays it out.
 * Admins get inactive shelves too so they can switch one back on.
 */
export interface CategoryCatalogueView {
  groups: CategoryGroupView[];
  /** Every shelf in the answer, flat, for pickers that ignore the grouping. */
  all: CategoryView[];
}

/** `GET /languages` — the interface pair plus the writing catalogue. */
export interface LanguageCatalogueView {
  system: LanguageView[];
  content: LanguageView[];
}

export interface PublicUser {
  id: string;
  email: string;
  displayName: string;
  /** Public handle without the @; null until the owner picks one. */
  username: string | null;
  bio: string | null;
  role: Role;
  /** Interface language (Hindi or English). */
  locale: LanguageCode;
  /** Rachana language — what this account writes in and prefers to read. */
  contentLocale: LanguageCode;
  avatarUrl: string | null;
  coverUrl: string | null;
  /** ISO 3166-1 alpha-2, or null when the owner has not said. */
  country: string | null;
  phone: string | null;
  birthDate: string | null;
  gender: string | null;
  /** Blue tick: identity checked by the Qisso team. */
  verified: boolean;
  /** Which tick the account holds — silver, gold or diamond. */
  verifiedTier: TickTier | null;
  /** Who may open a direct message thread with this account. */
  messagePrivacy: MessagePrivacy;
  /** PUBLIC profiles are open; PRIVATE ones need an approved follow request. */
  profileVisibility: ProfileVisibility;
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

/**
 * What any signed-in reader sees about any other account, reader or writer.
 * Own-profile-only numbers (earnings, drafts, coins) never appear here.
 */
export interface PublicProfileView {
  id: string;
  displayName: string;
  /** Public handle without the @. */
  username: string | null;
  bio: string | null;
  avatarUrl: string | null;
  coverUrl: string | null;
  /** ISO 3166-1 alpha-2, shown as a flag. */
  country: string | null;
  verified: boolean;
  verifiedTier: TickTier | null;
  role: Role;
  /** Rachana language — the shelves and stories this account works in. */
  contentLocale: LanguageCode;
  profileVisibility: ProfileVisibility;
  joinedAt: string;
  followerCount: number;
  followingCount: number;
  /** Published stories only; drafts stay private to their author. */
  storyCount: number;
  /** Social posts on the profile timeline. */
  postCount: number;
  /** Reads summed over those published stories. */
  totalReads: number;
  /** Likes summed over those published stories. */
  totalLikes: number;
  /** Badges worth showing: the लेखक batch and the tick are the two that exist. */
  writerBadge: boolean;
  isFollowing: boolean;
  /** A pending request this viewer sent to a private account. */
  isRequested: boolean;
  /** The viewer blocked this account, so the profile is a placeholder. */
  isBlocked: boolean;
  /** False when a private profile hides its shelf and lists from this viewer. */
  canViewContent: boolean;
  isSelf: boolean;
}

/** A profile this viewer has blocked, listed in settings so it can be undone. */
export interface BlockedUserView {
  id: string;
  displayName: string;
  username: string | null;
  avatarUrl: string | null;
  blockedAt: string;
}

/** Someone waiting for the owner of a private profile to say yes. */
export interface FollowRequestView {
  id: string;
  displayName: string;
  username: string | null;
  avatarUrl: string | null;
  verified: boolean;
  verifiedTier: TickTier | null;
  requestedAt: string;
}

/** One row of a follower/following list, with enough to follow back in place. */
export interface FollowListUser {
  id: string;
  displayName: string;
  avatarUrl: string | null;
  verified: boolean;
  verifiedTier: TickTier | null;
  role: Role;
  followerCount: number;
  storyCount: number;
  isFollowing: boolean;
  isSelf: boolean;
}

export interface FollowListPage {
  items: FollowListUser[];
  nextCursor: string | null;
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
  /** The first category is the story's shelf; all three stay searchable. */
  category: CategorySlug;
  categories: CategorySlug[];
  /** The writer's own keywords (PRD §13), shown under the blurb. */
  tags: string[];
  coverUrl: string | null;
  status: StoryStatus;
  chapterCount: number;
  freeChapterCount: number;
  /**
   * True when at least one chapter is paid, which is what puts the story on the
   * Qisso Premium shelf. Derived from the chapter counters, never stored.
   */
  isPremium: boolean;
  likeCount: number;
  ratingAverage: number | null;
  ratingCount: number;
  readCount: number;
  shareCount: number;
  commentCount: number;
  author: Pick<PublicUser, 'id' | 'displayName' | 'avatarUrl' | 'verified'> & {
    writerBadge?: boolean;
  };
  /** Paid placement: the client must show the sponsored label wherever it draws this. */
  sponsored: boolean;
  /** Who paid, when the admin recorded it. */
  sponsorName: string | null;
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
  /** Writers can switch the end-of-chapter ad off for a single chapter. */
  adEligible: boolean;
  wordCount: number;
  publishedAt: string | null;
  /** Optional blurb the writer adds above the chapter body. */
  description: string | null;
  /** Set while a draft waits for its release time. */
  publishAt: string | null;
}

/** A story on the writer's own shelf: the public summary plus its review verdict. */
export interface WriterStory extends StorySummary {
  reviewStatus: 'APPROVED' | 'PENDING' | 'REJECTED';
  reviewNote: string | null;
}

export interface StoryDetail extends StorySummary {
  chapters: ChapterSummary[];
  adsEnabled: boolean;
  rewardedAdsEnabled: boolean;
  isFollowingAuthor: boolean;
  myRating: number | null;
  /** True once the viewer has rated or reviewed this story. */
  myReviewed: boolean;
  myReaction: 'LIKE' | null;
  /** True when the story sits on the viewer's shelf. */
  isSaved: boolean;
  /** Where this reader stopped, so the details page can offer "continue". */
  progress: StoryProgress | null;
}

export interface StoryProgress {
  chapterId: string;
  chapterIndex: number;
  chapterTitle: string;
  /** 0-100 within that chapter. */
  percent: number;
  updatedAt: string;
}

/** The reader's own place in one chapter, kept for the bookmark shelf. */
export interface BookmarkView {
  chapterId: string;
  storyId: string;
  storySlug: string;
  storyTitle: string;
  chapterIndex: number;
  chapterTitle: string;
  createdAt: string;
}

/** One row of the reading history: a chapter this reader opened, and when. */
export interface ReadingHistoryEntry {
  chapterId: string;
  storyId: string;
  storySlug: string;
  storyTitle: string;
  chapterIndex: number;
  chapterTitle: string;
  percent: number;
  readAt: string;
}

export interface ChapterFeedbackView {
  kind: ChapterFeedbackKind;
  body: string | null;
  updatedAt: string;
}

export type ChapterFeedbackCounts = Record<ChapterFeedbackKind, number>;

export interface ChapterFeedbackState {
  mine: ChapterFeedbackView | null;
  counts: ChapterFeedbackCounts;
}

/** What this reader may do with the text: offline copies and copy/paste. */
export interface ReaderPolicy {
  offline: {
    enabled: boolean;
    maxChapters: number;
    maxAgeDays: number;
    premiumAllowed: boolean;
  };
  copy: {
    freeChapters: boolean;
    premiumChapters: boolean;
    maxChars: number;
  };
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
  /** Content language of the story; drives the text direction in the reader. */
  language: string;
  author: Pick<PublicUser, 'id' | 'displayName' | 'avatarUrl' | 'verified'> & {
    writerBadge?: boolean;
  };
  /** On this reader's bookmark shelf. */
  isBookmarked: boolean;
  /** Where this reader stopped in this chapter, 0 when they have not read it. */
  progressPercent: number;
  /** This reader's feedback on the chapter, if they left any. */
  myFeedback: ChapterFeedbackView | null;
  feedbackCounts: ChapterFeedbackCounts;
  /** Text selection and copying, per the platform policy. */
  copyAllowed: boolean;
  /** Whether this chapter may be kept on the device for offline reading. */
  offlineAllowed: boolean;
  /** The writer's blocks; absent on chapters written before the rich editor. */
  doc: RichDoc | null;
  description: string | null;
}

/** One row of the writer's chapter list (PRD §13.2). */
export interface WriterChapter {
  id: string;
  index: number;
  title: string;
  description: string | null;
  status: ChapterWriterStatus;
  /** Paid chapters carry a price; the free window never does. */
  isPremium: boolean;
  coinPrice: number;
  wordCount: number;
  charCount: number;
  adEligible: boolean;
  publishedAt: string | null;
  publishAt: string | null;
  updatedAt: string;
}

/** What the chapter editor loads: the draft itself, not a reader's view of it. */
export interface ChapterDraft {
  id: string;
  storyId: string;
  storySlug: string;
  storyTitle: string;
  index: number;
  title: string;
  description: string | null;
  doc: RichDoc;
  wordCount: number;
  charCount: number;
  coinPrice: number;
  status: ChapterWriterStatus;
  publishAt: string | null;
  publishedAt: string | null;
  /** Free-tier chapters ignore the price, so the editor hides the field. */
  isFreeTier: boolean;
  updatedAt: string;
}

/** A saved draft snapshot, listed newest first. */
export interface ChapterVersion {
  id: string;
  label: string | null;
  wordCount: number;
  createdAt: string;
}

export interface ChapterVersionDetail extends ChapterVersion {
  title: string;
  description: string | null;
  doc: RichDoc;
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

/**
 * What the client needs to sell a pack through the store that owns the device.
 * `products` is packId → product id, so the app never guesses a store SKU.
 */
export interface StoreBillingView {
  enabled: boolean;
  /** Reason the store path is off, when it is. Shown to staff, not readers. */
  reason: string | null;
  products: Array<{ packId: string; productId: string; coins: number; amountInPaise: number }>;
}

/** Answer to a verified store purchase: the credit, or the reason it did not land. */
export interface StorePurchaseResult {
  status: 'credited' | 'membership_activated' | 'already_paid';
  orderId: string;
  coins: number;
  wallet: WalletSnapshot;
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
  /**
   * Rotating refresh token. Every sign-in hands one out and every `/auth/refresh`
   * replaces it, so a stolen copy is only good until the real device rotates.
   */
  refreshToken?: string;
  /** Row in the device list this sign-in belongs to. */
  sessionId?: string;
  user: PublicUser;
}

/** One signed-in device, as the "your devices" screen shows it. */
export interface AuthSessionView {
  id: string;
  deviceId: string;
  deviceName: string | null;
  userAgent: string | null;
  ip: string | null;
  /** True for the device asking. */
  current: boolean;
  lastSeenAt: string;
  createdAt: string;
  expiresAt: string;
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

/** The role matrix the Super Admin screen renders: who may use which capability. */
export interface AdminRoleView {
  roles: { role: Role; count: number }[];
  capabilities: { capability: AdminCapability; roles: string[] }[];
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

export type { AdPlacement, AdFormat, AdNetworkKey } from './constants.js';

export interface AdNetworkView {
  key: string;
  label: string;
  enabled: boolean;
  appId: string | null;
  mediation: boolean;
  note: string | null;
}

export interface AdPlacementView {
  key: string;
  enabled: boolean;
  formats: string[];
  everyN: number | null;
}

export interface AdUnitView {
  id: string;
  network: string;
  placement: string;
  format: string;
  unitId: string | null;
  enabled: boolean;
}

export interface AdSettingsView {
  revSharePercent: number;
  premiumExcluded: boolean;
  writerEligibility: boolean;
  consentRequired: boolean;
  rewardedPerDay: number;
  interstitialEveryNChapters: number;
}

/** What a client needs to mount ads. Unit IDs are public in any shipped app. */
export interface AdConfig {
  networks: AdNetworkView[];
  placements: AdPlacementView[];
  units: AdUnitView[];
  settings: AdSettingsView;
}

export interface AdMetrics {
  impressions: number;
  clicks: number;
  /** Clicks per impression, in basis points, so no floats cross the wire. */
  ctrBp: number;
  /** What the networks reported, in paise. Never invented by Qisso. */
  providerRevenuePaise: number;
  /** Rough forecast used for planning; always labelled as an estimate. */
  estimatedRevenuePaise: number;
  /** Fill rate in basis points, from the imported provider rows. */
  fillRateBp: number;
  ecpmPaise: number;
}

export interface AdTotals extends AdMetrics {
  platformRevenuePaise: number;
  writerRevenuePaise: number;
}

export interface AdManagerReport {
  totals: AdTotals;
  byNetwork: Array<AdMetrics & { network: string }>;
  byPlacement: Array<AdMetrics & { placement: string }>;
  byDay: Array<{ day: string; impressions: number; clicks: number; providerRevenuePaise: number }>;
  byCountry: Array<{ country: string; impressions: number; clicks: number; providerRevenuePaise: number }>;
  /** Distinct readers who saw at least one ad in the window. */
  reach: number;
  networks: AdNetworkView[];
  placements: AdPlacementView[];
  units: AdUnitView[];
  settings: AdSettingsView;
  /** Last day with imported provider revenue, so gaps are visible. */
  revenueImportedThrough: string | null;
}

/** Backwards-compatible shape of the old `/admin/ads` payload. */
export interface AdStats extends AdManagerReport {
  total: number;
}

export interface StoryAdSettings {
  storyId: string;
  adsEnabled: boolean;
  rewardedAdsEnabled: boolean;
  /** Writer-level eligibility for the ad revenue share. */
  revenueEligible: boolean;
  revenueSharePercent: number;
  chapters: Array<{ id: string; index: number; title: string; adEligible: boolean }>;
}

export interface WriterAdEarnings {
  eligible: boolean;
  sharePercent: number;
  impressions: number;
  clicks: number;
  providerRevenuePaise: number;
  writerRevenuePaise: number;
  /** Per-story split so a writer can see where the money came from. */
  byStory: Array<{ storyId: string; title: string; impressions: number; revenuePaise: number }>;
  note: string;
}

export interface PostAuthor {
  id: string;
  displayName: string;
  avatarUrl: string | null;
  verified: boolean;
  verifiedTier: TickTier | null;
}

/** An author as the home screen shows them: a face, a number, and a follow button. */
export interface AuthorCardView {
  id: string;
  displayName: string;
  username: string | null;
  avatarUrl: string | null;
  bio: string | null;
  verified: boolean;
  verifiedTier: TickTier | null;
  writerBadge: boolean;
  followerCount: number;
  storyCount: number;
  totalReads: number;
  /** The viewer already follows them, so the button reads "Following". */
  isFollowing: boolean;
}

/** "Continue reading" row: where the reader stopped and how far in they are. */
export interface ContinueReadingView {
  story: StorySummary;
  chapterId: string;
  chapterIndex: number;
  chapterTitle: string;
  percent: number;
  updatedAt: string;
}

/** A freshly published chapter, with enough of its story to open it. */
export interface NewChapterView {
  story: StorySummary;
  chapterId: string;
  chapterIndex: number;
  chapterTitle: string;
  publishedAt: string;
}

/** One shelf on the home screen, with the counts that make it worth tapping. */
export interface HomeCategoryView {
  slug: CategorySlug;
  storyCount: number;
  isFollowing: boolean;
}

/**
 * `GET /home` — the whole dashboard in one round trip. Sections the reader
 * switched off come back empty and are named in `hiddenSections`.
 */
export interface HomeFeedView {
  /** PERSONALISED when the viewer's taste was used; POPULAR for the fallback. */
  mode: 'PERSONALISED' | 'POPULAR';
  /** The language the dashboard is drawn in; the reader can change it here. */
  language: string;
  /** Section ids the reader has switched off. */
  hiddenSections: HomeSectionId[];
  /** Category slugs the reader picked, or follows — what "your taste" means here. */
  interests: string[];
  featured: StorySummary[];
  continueReading: ContinueReadingView[];
  recommended: StorySummary[];
  trending: StorySummary[];
  newChapters: NewChapterView[];
  recentlyPublished: StorySummary[];
  premium: StorySummary[];
  popularWriters: AuthorCardView[];
  recommendedAuthors: AuthorCardView[];
  communityPosts: PostView[];
  popularCategories: HomeCategoryView[];
  /** Paid stories, kept apart so the label is never buried in another rail. */
  sponsored: StorySummary[];
}

/** `GET /me/home` — what the reader arranged, ready for the settings sheet. */
export interface HomePreferenceView {
  hiddenSections: HomeSectionId[];
  interests: string[];
  languages: string[];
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
  /** True when the viewer opened this community room. */
  isOwner: boolean;
  /** False for a superfan room the viewer has no active membership for. */
  canRead: boolean;
}

/** Owner of a community room sees the member list and can rename or close it. */
export interface ChatRoomMemberView {
  id: string;
  displayName: string;
  avatarUrl: string | null;
  role: 'MEMBER' | 'OWNER';
  verifiedTier: 'SILVER' | 'GOLD' | 'DIAMOND' | null;
  joinedAt: string;
}

export type CallKind = 'AUDIO' | 'VIDEO';
export type CallStatus = 'RINGING' | 'ACTIVE' | 'ENDED' | 'DECLINED' | 'MISSED' | 'FAILED';

export interface CallPeerView {
  id: string;
  displayName: string;
  avatarUrl: string | null;
  verifiedTier: 'SILVER' | 'GOLD' | 'DIAMOND' | null;
}

export interface CallView {
  id: string;
  kind: CallKind;
  status: CallStatus;
  direction: 'OUTGOING' | 'INCOMING';
  peer: CallPeerView;
  roomId: string | null;
  createdAt: string;
  answeredAt: string | null;
  endedAt: string | null;
  endReason: string | null;
  durationSec: number;
}

export interface CallHistoryPage {
  items: CallView[];
  nextCursor: string | null;
}

/** What the client needs before it builds an RTCPeerConnection. */
export interface CallConfigView {
  enabled: boolean;
  ringSeconds: number;
  maxMinutes: number;
  iceServers: Array<{ urls: string; username?: string; credential?: string }>;
}

/** Admin view: both sides plus the note an admin left when ending a call. */
export interface AdminCallRow extends CallView {
  caller: CallPeerView;
  callee: CallPeerView;
  adminNote: string | null;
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

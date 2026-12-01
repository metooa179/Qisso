import type {
  AdminCapability,
  AdminUserStatus,
  CategorySlug,
  ChapterFeedbackKind,
  ChapterStatus,
  ChapterWriterStatus,
  CoinTxType,
  EarningStatus,
  HomeSectionId,
  LanguageCode,
  MessagePrivacy,
  NotificationCategory,
  PaymentMethod,
  PaymentOrderStatus,
  PaymentProvider,
  ProfileVisibility,
  RefundRequestStatus,
  ReaderDashboardSectionKey,
  RecommendationRailId,
  RecommendationReason,
  RecommendationRuleValues,
  ReportReason,
  ReportStatus,
  ReportTarget,
  Role,
  SearchRankingWeights,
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

/**
 * Where a reader stands in one story, as the library shelf needs it: the story
 * summary plus the resume point, how far through that chapter they are, and how
 * much has been published since.
 */
export interface LibraryItemView extends StorySummary {
  lastChapter: { index: number; title: string };
  lastReadAt: string;
  /** 0-100 inside `lastChapter`. */
  percent: number;
  /** Newest published chapter, so the card can say what is new without opening it. */
  latestChapter: { index: number; title: string } | null;
  /** Published chapters after `lastChapter.index`; zero means the reader is current. */
  newChapters: number;
}

/** A named shelf the reader builds by hand. */
export interface ReadingListSummary {
  id: string;
  name: string;
  description: string | null;
  itemCount: number;
  /** Cover URLs of the first few stories, for the stack on the list card. */
  covers: string[];
  updatedAt: string;
}

export interface ReadingListItemView {
  story: StorySummary;
  addedAt: string;
  /** Resume point when the reader has started this story, null when untouched. */
  lastChapter: { index: number; title: string } | null;
  percent: number;
  newChapters: number;
}

export interface ReadingListView {
  list: ReadingListSummary;
  items: ReadingListItemView[];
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

/* ------------------------------------------------------ Reader dashboard §55 */

/**
 * One dashboard section: the rows a first paint needs plus how many rows exist,
 * so the card can say "12 more" without a second request. `items` is capped by
 * READER_DASHBOARD_LIMITS; the full list lives on its own screen.
 */
export interface DashboardSection<T> {
  count: number;
  items: T[];
}

/** A story the reader liked. Liking is the favourite gesture in this product. */
export interface FavoriteStoryView extends StorySummary {
  favoritedAt: string;
}

/** A premium chapter this reader paid coins for (PRD §55 "Purchased Chapters"). */
export interface PurchasedChapterView {
  chapterId: string;
  storyId: string;
  storySlug: string;
  storyTitle: string;
  chapterIndex: number;
  chapterTitle: string;
  coinsSpent: number;
  unlockedAt: string;
}

/** A writer the reader follows, with the newest thing they published. */
export interface FollowingWriterCard {
  id: string;
  displayName: string;
  username: string | null;
  avatarUrl: string | null;
  verified: boolean;
  stories: number;
  latestChapter: {
    storyId: string;
    storySlug: string;
    storyTitle: string;
    index: number;
    title: string;
    publishedAt: string | null;
  } | null;
}

/**
 * `GET /me/dashboard` — every section of the reader's own screen in one round
 * trip. Each section mirrors the endpoint that owns it, so a client that has the
 * dashboard already knows where "see all" goes.
 */
export interface ReaderDashboard {
  continueReading: LibraryItemView[];
  library: DashboardSection<StorySummary>;
  favorites: DashboardSection<FavoriteStoryView>;
  history: DashboardSection<ReadingHistoryEntry>;
  purchasedChapters: DashboardSection<PurchasedChapterView> & { coinsSpent: number };
  wallet: WalletSnapshot;
  coins: DashboardSection<CoinTransactionView>;
  subscription: MembershipView;
  notifications: DashboardSection<NotificationView> & { unread: number };
  followingWriters: DashboardSection<FollowingWriterCard>;
  recommendedStories: RecommendedStory[];
  /** Sections the caller asked for but the server did not build. */
  omitted: ReaderDashboardSectionKey[];
  generatedAt: string;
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
  expiryPolicy: { expires: boolean; months: number };
}

export interface CoinPackView {
  id: string;
  coins: number;
  priceInPaise: number;
  label: string;
}

export interface PaymentOrderView {
  orderId: string;
  provider: PaymentProvider;
  providerOrderId: string;
  amountInPaise: number;
  coins: number;
  currency: string;
  keyId: string;
  /** CONSUMED is a membership order whose entitlement has already landed. */
  status: PaymentOrderStatus;
  /** True when the country's provider is unconfigured and Razorpay took over. */
  fallback?: boolean;
}

/**
 * What the checkout should offer this device in this country (PRD §16). The
 * native apps get `storeRequired` and no gateway: Play and the App Store forbid
 * selling digital goods any other way.
 */
export interface PaymentMethodsView {
  country: string;
  currency: string;
  provider: PaymentProvider;
  /** False when the chosen rail has no credentials, so checkout cannot open. */
  configured: boolean;
  /** True when the native store must sell this instead of a gateway. */
  storeRequired: boolean;
  /** True when the country's own provider was unavailable and Razorpay stepped in. */
  fallback: boolean;
  methods: PaymentMethod[];
}

/** One row of a buyer's payment history. */
export interface PaymentHistoryRow {
  id: string;
  packId: string;
  coins: number;
  amountInPaise: number;
  currency: string;
  provider: PaymentProvider;
  method: PaymentMethod | null;
  status: PaymentOrderStatus;
  createdAt: string;
  paidAt: string | null;
  failedAt: string | null;
  failureReason: string | null;
  refundRequestStatus: RefundRequestStatus;
  refundRequestReason: string | null;
  refundedAt: string | null;
  /** True when the buyer may still raise a refund request on this order. */
  refundable: boolean;
}

export interface PaymentHistoryPage {
  rows: PaymentHistoryRow[];
  nextCursor: string | null;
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

/**
 * One ledger row. `id` is the transaction's unique id and is what support quotes;
 * `balanceAfter` is the wallet balance once this row was applied, so the history
 * can be read top to bottom and reconciled against the wallet.
 */
export interface CoinTransactionView {
  id: string;
  type: CoinTxType;
  delta: number;
  balanceAfter: number;
  reference: string | null;
  createdAt: string;
  review: { verdict: 'OK' | 'SUSPICIOUS'; note: string | null; at: string } | null;
}

export interface WalletHistoryView {
  rows: CoinTransactionView[];
  nextCursor: string | null;
}

export interface AdminWalletTransactionView extends CoinTransactionView {
  user: { id: string; displayName: string; email: string };
}

/** A transaction opened for investigation: the row, its owner and what it points at. */
export interface AdminWalletTransactionDetailView {
  transaction: AdminWalletTransactionView;
  wallet: WalletSnapshot;
  order: {
    id: string;
    packId: string;
    coins: number;
    amountInPaise: number;
    provider: string;
    status: string;
    providerPaymentId: string | null;
    createdAt: string;
  } | null;
  unlock: { chapterId: string; storyTitle: string; chapterTitle: string; coinsSpent: number } | null;
  gift: { storyId: string; storyTitle: string; coins: number; label: string | null } | null;
  neighbours: CoinTransactionView[];
  audit: { id: string; action: string; actorId: string; createdAt: string }[];
}

export interface CommentView {
  id: string;
  body: string;
  createdAt: string;
  author: Pick<PublicUser, 'id' | 'displayName' | 'avatarUrl'>;
  /** Set when this comment answers another one; `replyTo` is that author's name. */
  parentId: string | null;
  replyTo: string | null;
}

export interface KycView {
  status: 'NOT_STARTED' | 'PENDING' | 'VERIFIED' | 'REJECTED';
  panLast4: string | null;
  attemptsRemaining: number;
  verifiedAt: string | null;
}

export interface EarningView {
  id: string;
  source: 'UNLOCK' | 'GIFT' | 'AD';
  storyId: string | null;
  chapterId: string | null;
  grossCoins: number;
  /** Gateway charge taken off the gross before the split. */
  gatewayFeeCoins: number;
  /** The writer's share rate that was applied, in basis points. */
  shareBps: number;
  authorCoins: number;
  platformCoins: number;
  /** Clawed back after a refund. */
  refundCoins: number;
  /** authorCoins - refundCoins: what the writer keeps. */
  netCoins: number;
  status: EarningStatus;
  createdAt: string;
  approvedAt: string | null;
  paidAt: string | null;
}

export interface EarningsSummary {
  /** Every rupee earned, whatever its state. */
  totalAuthorCoins: number;
  /** Not yet approved: inside the refund window or held by finance. */
  pendingCoins: number;
  /** Approved but not withdrawn. */
  approvedCoins: number;
  /** Already in a bank account. */
  paidOutCoins: number;
  /** Approved, unclaimed money: what a payout request can cover. */
  availableCoins: number;
  /** Approved money already inside a payout that has not settled. */
  inFlightCoins: number;
  /** Kept for older clients: the amount sitting in open payouts. */
  pendingPayoutCoins: number;
  kycStatus: KycView['status'];
  /** Coins needed before a withdrawal is accepted. Admin sets this. */
  minPayoutCoins: number;
  /** Next automatic withdrawal date (the 30th, or the last day of a short month). */
  nextPayoutAt: string;
  /** True once bank details are saved, which the automatic payout needs. */
  bankOnFile: boolean;
  revenueShare: RevenueShareView;
  recent: EarningView[];
}

/** The commercial terms a writer is shown before any money moves (PRD §17.1). */
export interface RevenueShareView {
  premiumShareBps: number;
  giftShareBps: number;
  adShareBps: number;
  gatewayFeeBps: number;
  holdDays: number;
  minPayoutCoins: number;
  /** Worked example on a single ₹10 chapter, in coins (= rupees). */
  example: {
    grossCoins: number;
    gatewayFeeCoins: number;
    distributableCoins: number;
    authorCoins: number;
    platformCoins: number;
  };
  /** Admin's note, shown with the numbers. */
  note: string | null;
  updatedAt: string;
}

export interface RevenueBucket {
  /** Chapter id, story id, or the earning source. */
  key: string;
  label: string;
  storyId?: string | null;
  chapterId?: string | null;
  grossCoins: number;
  authorCoins: number;
  refundCoins: number;
  netCoins: number;
  sales: number;
}

export interface WriterRevenueBreakdown {
  byChapter: RevenueBucket[];
  byStory: RevenueBucket[];
  bySource: RevenueBucket[];
  /** Advertising revenue the writer is eligible for, with the reason when not. */
  ads: {
    eligible: boolean;
    reason: string | null;
    shareBps: number;
    /** Platform ad revenue in the window, and the writer's share of it. */
    poolCoins: number;
    writerCoins: number;
    windowDays: number;
  };
  /** Deductions the writer can see, not infer. */
  deductions: {
    gatewayFeeCoins: number;
    refundCoins: number;
    tdsCoins: number;
    netPaidCoins: number;
  };
}

export interface RevenueSettingView {
  premiumShareBps: number;
  giftShareBps: number;
  adShareBps: number;
  gatewayFeeBps: number;
  holdDays: number;
  minPayoutCoins: number;
  note: string | null;
  updatedBy: string | null;
  updatedAt: string;
}

export interface PayoutAccountView {
  bankAccountMasked: string;
  ifsc: string;
  accountHolderName: string;
  updatedAt: string;
}

export interface PayoutView {
  id: string;
  /** Finance's note on the decision, when there is one. */
  reviewNote: string | null;
  reviewedAt: string | null;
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

/** §26: one saved Meera exchange, replayed when the panel is reopened. */
export interface MeeraTurnView {
  id: string;
  locale: string;
  question: string;
  answer: string;
  intent: string;
  escalate: boolean;
  createdAt: string;
}

/** §31: the nonce a rewarded-ad client hands to the network as custom data. */
export interface AdRewardClaimView {
  claimId: string;
  nonce: string;
  expiresAt: string;
}

/**
 * §56: whether the platform is serving. `degraded` is not a guess — it is the
 * database answering, the queue draining and no critical event in the last day.
 */
export interface AdminOverviewHealth {
  status: 'ok' | 'degraded' | 'down';
  database: 'ok' | 'down';
  queue: { pending: number; failed: number; oldestPendingMinutes: number | null };
  /** CRITICAL security events in the last 24 hours. */
  criticalEvents: number;
  integrations: {
    oauth: boolean;
    sms: boolean;
    mail: boolean;
    payouts: boolean;
    translation: boolean;
    observability: boolean;
  };
  checkedAt: string;
}

/**
 * §56 admin board. Everything except `users.activeDay`, `users.activeMonth`,
 * `users.newWriters`, `moderation.openReports`, `payouts.*` and `health` is a
 * lifetime total, so the numbers never shrink when the range changes.
 */
export interface AdminOverview {
  /** Window for the "new"/"active" numbers; the totals ignore it. */
  range: { days: number; from: string; to: string };
  users: {
    total: number;
    readers: number;
    writers: number;
    newThisWeek: number;
    activeDay: number;
    activeMonth: number;
    newWriters: number;
  };
  content: {
    stories: number;
    publishedStories: number;
    chapters: number;
    publishedChapters: number;
    totalReads: number;
  };
  revenue: {
    grossPaise: number;
    coinsSold: number;
    ordersPaid: number;
    /** Premium chapter unlocks, in coins — the platform's own currency. */
    premiumCoins: number;
    premiumUnlocks: number;
    subscriptionPaise: number;
    subscriptions: number;
    adPaise: number;
    adImpressions: number;
    authorCoins: number;
    platformCoins: number;
    /** Coins + subscriptions + ads, in paise. Premium unlocks are coins, not cash. */
    totalPaise: number;
  };
  payouts: { pendingCount: number; pendingCoins: number; pendingNetCoins: number };
  moderation: { openReports: number };
  ai: { translations: number; failed: number; successRate: number };
  health: AdminOverviewHealth;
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
  /** Masked unless the viewer holds the PII capability. */
  email: string;
  displayName: string;
  role: string;
  locale: string;
  banned: boolean;
  status: AdminUserStatus;
  /** False when email and phone came back masked. */
  piiVisible: boolean;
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
  provider: PaymentProvider;
  method: PaymentMethod | null;
  country: string;
  currency: string;
  providerOrderId: string;
  createdAt: string;
  paidAt: string | null;
  failedAt: string | null;
  failureReason: string | null;
  refundRequestStatus: RefundRequestStatus;
  refundRequestReason: string | null;
  user: { id: string; displayName: string; email: string };
}

/** Totals a finance operator reads before opening a single order (PRD §16). */
export interface AdminPaymentReport {
  from: string;
  to: string;
  counts: Record<string, number>;
  /** Paise the rail actually collected in the window. */
  collectedPaise: number;
  refundedPaise: number;
  /** collected − refunded. */
  netPaise: number;
  failureRate: number;
  openRefundRequests: number;
  byProvider: Array<{ provider: string; count: number; collectedPaise: number }>;
  byMethod: Array<{ method: string; count: number; collectedPaise: number }>;
  byDay: Array<{ day: string; collectedPaise: number; failed: number }>;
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
  targetType: ReportTarget;
  targetId: string;
  reason: ReportReason;
  details: string | null;
  status: ReportStatus;
  adminNote: string | null;
  createdAt: string;
  resolvedAt: string | null;
  /** Null when a rights holder filed the notice without an account. */
  reporter: { id: string; displayName: string } | null;
  /** PRD §45: set on a copyright notice, so the claim is readable in the queue. */
  claimant: { name: string; email: string; statement: string } | null;
  counterNotice: { statement: string; at: string } | null;
  /** True once a takedown happened, so the panel can offer reinstatement. */
  canReinstate: boolean;
  /** Enough of the reported thing to judge it without leaving the queue. */
  targetPreview: ReportTargetPreview;
  /** How many reports this same target has collected, so one loud item is visible. */
  targetReportCount: number;
}

export interface ReportTargetPreview {
  kind: ReportTarget | 'MISSING';
  title: string;
  excerpt: string | null;
  href: string | null;
  /** Who owns the target, so a reviewer knows whose account an action lands on. */
  author: { id: string; displayName: string } | null;
}

export interface AdminReportDetail extends AdminReportRow {
  reviewedBy: { id: string; displayName: string } | null;
  reviewedAt: string | null;
  /** Every other report on the same target, newest first. */
  history: Array<{
    id: string;
    reason: ReportReason;
    status: ReportStatus;
    details: string | null;
    createdAt: string;
    reporter: { id: string; displayName: string } | null;
  }>;
}

export interface AdminReportSummary {
  counts: Record<ReportStatus, number>;
  byReason: Array<{ reason: ReportReason; count: number }>;
  /** Age of the oldest report still waiting, in hours — the grievance clock. */
  oldestOpenHours: number | null;
}

/** The reporter's own view: the outcome, never the moderator's notes. */
export interface MyReportRow {
  id: string;
  targetType: ReportTarget;
  targetId: string;
  reason: ReportReason;
  details: string | null;
  status: ReportStatus;
  createdAt: string;
  resolvedAt: string | null;
  targetPreview: ReportTargetPreview;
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
export interface AdminUserReportRow {
  id: string;
  targetType: ReportTarget;
  targetId: string;
  reason: ReportReason;
  details: string | null;
  status: ReportStatus;
  adminNote: string | null;
  createdAt: string;
  resolvedAt: string | null;
  reporter: { id: string; displayName: string } | null;
}

export interface AdminUserActivityRow {
  id: string;
  action: string;
  targetType: string;
  targetId: string | null;
  metadata: unknown;
  createdAt: string;
  actor: { id: string; displayName: string; role: string } | null;
  /** ACTOR when the user did it; TARGET when an admin did it to the account. */
  side: 'ACTOR' | 'TARGET';
}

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
  pushed: number;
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
  parentId: string | null;
  replyTo: string | null;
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

export type ChatRoomKind = 'PUBLIC' | 'SUPERFAN' | 'DIRECT' | 'GROUP';
/** MEMBER | ADMIN (appointed by the owner) | OWNER (who opened the group). */
export type ChatMemberRole = 'MEMBER' | 'ADMIN' | 'OWNER';

export interface ChatRoomView {
  id: string;
  name: string;
  kind: ChatRoomKind;
  description: string | null;
  /** Group profile image; null falls back to an initial-letter avatar. */
  avatarUrl: string | null;
  /** Group rules, shown before joining and inside the room. */
  rules: string | null;
  memberCount: number;
  unreadCount: number;
  lastMessage: { body: string; createdAt: string; authorName: string } | null;
  /** Direct rooms carry the other participant so the list can show their name. */
  peer: PostAuthor | null;
  isMember: boolean;
  /** True when the viewer opened this community room or group. */
  isOwner: boolean;
  /** Owner or an appointed group admin — the people who moderate. */
  isAdmin: boolean;
  /** False for a superfan room the viewer has no active membership for. */
  canRead: boolean;
  status: 'ACTIVE' | 'SUSPENDED';
  suspendedReason: string | null;
  /** Set while the viewer is muted in this room. */
  mutedUntil: string | null;
  inviteEnabled: boolean;
  /** Members see the join code; null when invites are off or the viewer is outside. */
  inviteCode: string | null;
}

/** A member row in a group roster, with the moderation state the owner set. */
export interface ChatRoomMemberView {
  id: string;
  displayName: string;
  avatarUrl: string | null;
  role: ChatMemberRole;
  verifiedTier: 'SILVER' | 'GOLD' | 'DIAMOND' | null;
  joinedAt: string;
  mutedUntil: string | null;
}

/** What the join screen shows before someone accepts a group invite. */
export interface ChatInviteView {
  code: string;
  roomId: string;
  name: string;
  avatarUrl: string | null;
  description: string | null;
  rules: string | null;
  memberCount: number;
  ownerName: string;
  joined: boolean;
  status: 'ACTIVE' | 'SUSPENDED';
}

/** Someone the viewer can add to a group: a follow in either direction. */
export interface ChatContactView {
  id: string;
  displayName: string;
  avatarUrl: string | null;
  verifiedTier: 'SILVER' | 'GOLD' | 'DIAMOND' | null;
}

/** Admin row for a group that may need moderation. */
export interface AdminGroupRow {
  id: string;
  name: string;
  avatarUrl: string | null;
  description: string | null;
  memberCount: number;
  messageCount: number;
  status: 'ACTIVE' | 'SUSPENDED';
  suspendedReason: string | null;
  createdAt: string;
  owner: { id: string; displayName: string } | null;
  openReports: number;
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
  /** Photo or clip shared into the room; `body` may be empty then. */
  mediaUrl: string | null;
  mediaType: 'IMAGE' | 'VIDEO' | null;
  createdAt: string;
  deleted: boolean;
  mine: boolean;
  author: Pick<PostAuthor, 'id' | 'displayName' | 'avatarUrl' | 'verifiedTier'>;
}

export interface NotificationView {
  id: string;
  type: string;
  /** Which settings switch owns this row (PRD §26 categories). */
  category: NotificationCategory;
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

/** Which rails this deployment can actually reach (PRD §42). */
export interface PushConfigView {
  providers: { FCM: boolean; APNS: boolean; WEBPUSH: boolean; EXPO: boolean };
  /** Null when Web Push is not configured; the browser needs it to subscribe. */
  webPushPublicKey: string | null;
}

/** One device a reader has signed in on. The token itself never comes back. */
export interface PushDeviceView {
  id: string;
  platform: 'android' | 'ios' | 'web';
  provider: 'FCM' | 'APNS' | 'WEBPUSH' | 'EXPO';
  /** Last four characters, enough for a reader to tell two phones apart. */
  suffix: string;
  lastSeenAt: string;
  createdAt: string;
}

export interface PushDeliveryView {
  id: string;
  userId: string;
  provider: string;
  platform: string;
  status: 'SENT' | 'FAILED' | 'PRUNED' | 'SKIPPED';
  statusCode: number | null;
  error: string | null;
  category: string | null;
  notificationId: string | null;
  createdAt: string;
}

/** PRD §43 security audit log row. */
export interface SecurityEventView {
  id: string;
  kind: string;
  severity: 'INFO' | 'WARN' | 'CRITICAL';
  userId: string | null;
  ip: string | null;
  userAgent: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

export interface SecurityEventsPage {
  events: SecurityEventView[];
  /** Counts per kind over the last 24 hours, so a burst is visible at a glance. */
  lastDay: Record<string, number>;
  criticalOpen: number;
}

/** One switch per category per channel, plus the two master switches. */
export interface NotificationPreferenceView {
  categories: Record<NotificationCategory, { inApp: boolean; push: boolean }>;
  pushEnabled: boolean;
  emailEnabled: boolean;
  updatedAt: string | null;
}

export interface NotificationPreferenceInput {
  categories?: Partial<Record<NotificationCategory, { inApp: boolean; push: boolean }>>;
  pushEnabled?: boolean;
  emailEnabled?: boolean;
}

export interface NotificationSummaryView {
  unread: number;
  total: number;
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

/* ---------------------------------------------------------------- Search §28 */

/** A story in a result list: the summary plus why it matched and its score. */
export interface SearchStoryHit {
  story: StorySummary;
  /** 0–100, relative to the best hit in the same response. */
  score: number;
  /** Which field carried the match, so the UI can explain it. */
  matchedOn: 'title' | 'tags' | 'description' | 'author';
  /** The synonym or token that matched, when it differs from what was typed. */
  matchedTerm?: string;
  /** The typed word whose synonym produced the match, e.g. "कथा" for "कहानी". */
  matchedVia?: string;
}

export interface SearchPersonHit {
  id: string;
  displayName: string;
  username: string | null;
  avatarUrl: string | null;
  verified: boolean;
  role: Role;
  /** Writers carry their published count and followers; readers get zeroes. */
  storyCount: number;
  followerCount: number;
  /** 0–100, relative to the best hit in the same response. */
  score: number;
}

export interface SearchCategoryHit {
  slug: CategorySlug;
  label: string;
  english: string;
  group: string;
  storyCount: number;
  score: number;
}

export interface SearchTagHit {
  tag: string;
  storyCount: number;
  score: number;
}

/** One group in the global response; `total` counts matches, not the page. */
export interface SearchGroup<T> {
  items: T[];
  total: number;
}

export interface SearchResponse {
  query: string;
  /** Tokens actually searched, after normalisation and synonym expansion. */
  terms: string[];
  language: LanguageCode | null;
  /** Which engine answered: the in-database ranker or an external cluster. */
  engine: 'sql' | 'opensearch';
  /** Milliseconds spent ranking; shown in the admin insights panel. */
  took: number;
  stories: SearchGroup<SearchStoryHit>;
  writers: SearchGroup<SearchPersonHit>;
  users: SearchGroup<SearchPersonHit>;
  categories: SearchGroup<SearchCategoryHit>;
  tags: SearchGroup<SearchTagHit>;
}

export interface SearchStoryPage {
  items: SearchStoryHit[];
  nextCursor: string | null;
  terms: string[];
  engine: 'sql' | 'opensearch';
  total: number;
}

export interface SearchSuggestion {
  /** What the client inserts when the row is picked. */
  text: string;
  /** Where it came from, so a suggestion can be drawn differently. */
  kind: 'history' | 'story' | 'writer' | 'category' | 'tag' | 'trending';
  /** Deep link for rows that point at one thing; absent for plain queries. */
  href?: string;
}

export interface SearchTrendingTerm {
  query: string;
  count: number;
}

export interface SearchHistoryEntry {
  id: string;
  query: string;
  hits: number;
  searchedAt: string;
}

export interface SearchRankingView extends SearchRankingWeights {
  updatedAt: string;
  /** True when an admin has saved weights; false means the defaults are live. */
  customised: boolean;
}

export interface SearchSynonymView {
  id: string;
  term: string;
  expansion: string[];
  createdAt: string;
  updatedAt: string;
}

export interface SearchInsights {
  /** Searches in the last seven days, signed-in and anonymous. */
  searches: number;
  /** How many of those found nothing — the ranking work queue. */
  empty: number;
  topQueries: SearchTrendingTerm[];
  emptyQueries: SearchTrendingTerm[];
  engine: 'sql' | 'opensearch';
}

/* ---------------------------------------------------- Recommendations §29 */

/** A story on a recommendation rail, with the reason the reader can see. */
export interface RecommendedStory {
  story: StorySummary;
  reason: RecommendationReason;
  /** 0-100 within its rail, so the client can draw a match bar. */
  score: number;
  /** True while the writer is still inside the new-writer window. */
  newWriter: boolean;
}

export interface RecommendationRailView {
  id: RecommendationRailId;
  items: RecommendedStory[];
}

export interface RecommendationFeedView {
  /** True when history, follows or language preferences shaped the rails. */
  personalised: boolean;
  rails: RecommendationRailView[];
  /** Rails the admin switched off, so the client can say why one is missing. */
  disabledRails: RecommendationRailId[];
  generatedAt: string;
}

/** `GET /admin/recommendations/rules` — the live rule row, or the defaults. */
export interface RecommendationRuleView extends RecommendationRuleValues {
  enabledRails: RecommendationRailId[];
  updatedAt: string | null;
  /** Null until an admin saves for the first time. */
  updatedByName: string | null;
}

export interface RecommendationRailInsight {
  rail: RecommendationRailId;
  impressions: number;
  readers: number;
  authors: number;
  /** 0-1 share of this rail's impressions that went to a new writer. */
  newWriterShare: number;
}

export interface RecommendationInsights {
  days: number;
  impressions: number;
  readers: number;
  authors: number;
  /** 0-1 share of all impressions that went to a new writer. */
  newWriterShare: number;
  /** Distinct authors over distinct stories: 1 means no author repeated. */
  diversity: number;
  rails: RecommendationRailInsight[];
}

/* ------------------------------------------------------- platform analytics §36 */

/** The window every number on the board was counted over. */
export interface AnalyticsRange {
  /** ISO date, inclusive, at 00:00 UTC. */
  from: string;
  /** ISO date, exclusive, at 00:00 UTC: the midnight after the last day counted. */
  to: string;
  days: number;
  preset: boolean;
}

/** One column of the daily chart. Every series shares the same days. */
export interface AnalyticsDayPoint {
  day: string;
  newUsers: number;
  activeUsers: number;
  reads: number;
  seconds: number;
  messages: number;
  calls: number;
  coinSalesPaise: number;
  adsPaise: number;
}

export interface AnalyticsUsers {
  total: number;
  readers: number;
  writers: number;
  banned: number;
  newInRange: number;
  /** Distinct accounts that did anything yesterday: read, wrote, paid, chatted or called. */
  dau: number;
  /** Distinct accounts active in the last 30 days of the range. */
  mau: number;
  verified: number;
  /** mau / total, 0-100. */
  stickiness: number;
}

export interface AnalyticsContent {
  stories: number;
  publishedStories: number;
  newStories: number;
  chapters: number;
  publishedChapters: number;
  newChapters: number;
  words: number;
  translations: number;
}

export interface AnalyticsReading {
  /**
   * Chapter opens inside the range, one per reader per chapter: the history row is
   * unique, so a reader who reopens the same chapter is counted once.
   */
  reads: number;
  /** All-time opens, as the story counters recorded them. */
  lifetimeReads: number;
  uniqueReaders: number;
  seconds: number;
  averageSeconds: number;
  /** Readers who reached 90% of the story they were on, as a share of those who started. */
  completionRate: number;
  completedStories: number;
  startedStories: number;
  /** 0-100 average position inside the chapter at the last heartbeat. */
  averagePercent: number;
}

export interface AnalyticsPopularRow {
  key: string;
  stories: number;
  reads: number;
  /** Share of in-range reads, 0-100. */
  share: number;
}

export interface AnalyticsWriters {
  total: number;
  newInRange: number;
  /** Wrote at least one chapter inside the range. */
  active: number;
  /** Published their first story inside the range. */
  debuts: number;
  /** Average days between a writer's first and latest publication, in range. */
  averageDaysToSecond: number;
}

export interface AnalyticsEngagement {
  comments: number;
  likes: number;
  shares: number;
  saves: number;
  bookmarks: number;
  feedback: number;
  gifts: number;
  giftCoins: number;
  unlocks: number;
  unlockCoins: number;
  /** Events per active reader in the range. */
  perReader: number;
}

export interface AnalyticsRevenue {
  /** Coin pack sales: money actually collected. */
  coinSales: { paise: number; coins: number; orders: number };
  /** Premium chapter unlocks, in coins (the platform's own currency). */
  premium: { coins: number; unlocks: number };
  /** Membership renewals started inside the range. */
  subscription: { paise: number; count: number; byTier: Array<{ tier: string; count: number; paise: number }> };
  advertising: { paise: number; impressions: number; clicks: number; fillRateBp: number };
  /** Everything the platform collected, in paise. */
  totalPaise: number;
  /** Writer side of the same period. */
  authorCoins: number;
  platformCoins: number;
  refundedPaise: number;
}

export interface AnalyticsPayouts {
  requested: number;
  processing: number;
  paid: number;
  rejected: number;
  grossCoins: number;
  tdsCoins: number;
  netCoins: number;
  /** Money still owed to writers at the end of the range. */
  pendingCoins: number;
  paidInRangeCoins: number;
}

export interface AnalyticsAiUsage {
  /** Machine translations written inside the range. */
  translations: number;
  stories: number;
  chapters: number;
  failed: number;
  /** Share that came back READY, 0-100. */
  successRate: number;
  byProvider: Array<{ provider: string; count: number }>;
  byLocale: Array<{ locale: string; count: number }>;
}

export interface AnalyticsCalls {
  total: number;
  audio: number;
  video: number;
  answered: number;
  missed: number;
  declined: number;
  /** Share that were picked up, 0-100. */
  answerRate: number;
  minutes: number;
  averageSeconds: number;
  uniqueCallers: number;
}

export interface AnalyticsMessages {
  total: number;
  /** Rooms with at least one message in range. */
  activeRooms: number;
  direct: number;
  group: number;
  senders: number;
  /** Average messages per active room. */
  perRoom: number;
  /** Messages removed by an admin or the author in range. */
  removed: number;
}

/**
 * §37.2: queue health for whoever is on call. `recentFailures` is capped by the
 * server at ten rows — enough to recognise a pattern, not a log dump.
 */
export interface AdminJobFailure {
  id: string;
  kind: string;
  attempts: number;
  lastError: string | null;
  updatedAt: string;
}

export interface AdminJobsView {
  pending: number;
  running: number;
  failed: number;
  doneLastDay: number;
  oldestPendingAt: string | null;
  kinds: string[];
  recentFailures: AdminJobFailure[];
}

/** The whole board in one response: every card reads from the same range. */
export interface AdminAnalyticsView {
  range: AnalyticsRange;
  users: AnalyticsUsers;
  content: AnalyticsContent;
  reading: AnalyticsReading;
  categories: AnalyticsPopularRow[];
  languages: AnalyticsPopularRow[];
  writers: AnalyticsWriters;
  engagement: AnalyticsEngagement;
  revenue: AnalyticsRevenue;
  payouts: AnalyticsPayouts;
  ai: AnalyticsAiUsage;
  calls: AnalyticsCalls;
  messages: AnalyticsMessages;
  series: AnalyticsDayPoint[];
  generatedAt: string;
}

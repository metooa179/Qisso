import { z } from 'zod';
import {
  MAX_CATEGORIES_PER_STORY,
  MAX_TAGS_PER_STORY,
  ANALYTICS_LIMITS,
  READING_LIST_LIMITS,
  CATEGORY_GROUP_SLUGS,
  COIN_TX_TYPES,
  ADMIN_OVERVIEW_DAYS,
  READER_DASHBOARD_SECTIONS,
  BOT_LOCALES,
  SYSTEM_LOCALES,
  MESSAGE_PRIVACY,
  PROFILE_VISIBILITY,
  ROLES,
  ECONOMY,
  HOME_SECTIONS,
  STORY_STATUS,
  STORY_WRITER_STATUS,
  STORE_PLATFORMS,
  PAYMENT_ORDER_STATUS,
  PAYMENT_PROVIDERS,
  REFUND_REQUEST_STATUS,
  TICK_TIERS,
  CHAPTER_FEEDBACK_KINDS,
  CHAPTER_WRITER_STATUS,
  NOTIFICATION_CATEGORIES,
  SEARCH_LIMITS,
  SEARCH_TRENDING_WINDOWS,
  SEARCH_TYPES,
  RECOMMENDATION_LIMITS,
  RECOMMENDATION_RAILS,
  USERNAME_PATTERN,
  REPORT_TARGETS,
  REPORT_REASONS,
  REPORT_STATUSES,
  REPORT_REASONS_BY_TARGET,
  REPORT_LIMITS,
} from './constants.js';
import { RICH_ALIGNS, RICH_BLOCK_TYPES, RICH_LIMITS, RICH_MARKS } from './richText.js';

/**
 * A language code, not a fixed enum: the catalogue lives in the database so an
 * admin can add one. Routes check the code against that catalogue before writing.
 */
const language = z
  .string()
  .trim()
  .min(2)
  .max(12)
  .regex(/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/, 'unknown language code');
const systemLanguage = z.enum(SYSTEM_LOCALES as [string, ...string[]]);
/**
 * A category slug, not a fixed enum: the catalogue lives in the database so an
 * admin can add one. Routes check the slug against that catalogue before writing.
 */
export const categorySlug = z
  .string()
  .trim()
  .min(2)
  .max(48)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'category slugs are lowercase words joined by hyphens');

/**
 * A story is filed under one or more distinct categories; the first one is its
 * shelf. Beyond the shelf they read as tags, so the cap is generous.
 */
const storyCategories = z
  .array(categorySlug)
  .min(1, 'pick at least one category')
  .max(MAX_CATEGORIES_PER_STORY, `pick up to ${MAX_CATEGORIES_PER_STORY} categories`)
  .refine((list) => new Set(list).size === list.length, 'the categories must differ');

export const registerSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(8).max(128),
  displayName: z.string().trim().min(2).max(60),
  role: z.enum(['READER', 'WRITER', 'CREATOR']).default('READER'),
  /** Interface language — Hindi or English only. */
  locale: systemLanguage.default('en'),
  /** Rachana language — any language the catalogue offers for writing. */
  contentLocale: language.default('en'),
});

export const loginSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(1).max(128),
  /** TOTP code, required once the account has two-factor enabled. */
  code: z
    .string()
    .trim()
    .regex(/^[0-9]{6}$/, 'code must be 6 digits')
    .optional(),
});

const username = z
  .string()
  .trim()
  .toLowerCase()
  .regex(USERNAME_PATTERN, 'username must be 3-24 characters: a-z, 0-9, dot or underscore');

/** A two-letter ISO country code, or null when the owner clears it. */
const country = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/, 'country must be an ISO 3166-1 alpha-2 code')
  .nullable();

export const updateProfileSchema = z.object({
  displayName: z.string().trim().min(2).max(60).optional(),
  username: username.nullable().optional(),
  bio: z.string().trim().max(280).nullable().optional(),
  country: country.optional(),
  profileVisibility: z.enum(PROFILE_VISIBILITY).optional(),
  locale: systemLanguage.optional(),
  contentLocale: language.optional(),
  avatarUrl: z.string().url().max(500).nullable().optional(),
  coverUrl: z.string().url().max(500).nullable().optional(),
  phone: z
    .string()
    .trim()
    .regex(/^[0-9]{10}$/, 'phone must be 10 digits')
    .nullable()
    .optional(),
  birthDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'use YYYY-MM-DD')
    .nullable()
    .optional(),
  gender: z.enum(['FEMALE', 'MALE', 'OTHER']).nullable().optional(),
});

export const storyTag = z
  .string()
  .trim()
  .min(1)
  .max(24)
  // \p{M} carries Devanagari vowel signs and the virama, which are marks, not letters.
  .regex(
    /^[\p{L}\p{N}][\p{L}\p{N}\p{M} _-]*$/u,
    'tags are letters, numbers, spaces and hyphens',
  );

export const storyTags = z.array(storyTag).max(MAX_TAGS_PER_STORY);

export const createStorySchema = z.object({
  title: z.string().trim().min(2).max(140),
  description: z.string().trim().min(10).max(2000),
  language,
  categories: storyCategories,
  tags: storyTags.default([]),
  coverUrl: z.string().url().max(500).nullable().optional(),
});

export const updateStorySchema = createStorySchema.partial().extend({
  /** The writer's own lifecycle choice; review and removal stay with staff. */
  status: z.enum(STORY_WRITER_STATUS).optional(),
});

const richRun = z.object({
  text: z.string().max(RICH_LIMITS.runText),
  marks: z.array(z.enum(RICH_MARKS)).max(RICH_MARKS.length).default([]),
});

const richBlock = z.object({
  type: z.enum(RICH_BLOCK_TYPES),
  align: z.enum(RICH_ALIGNS),
  runs: z.array(richRun).max(2000).default([]),
  image: z
    .object({
      url: z.string().trim().url().max(RICH_LIMITS.imageUrl),
      alt: z.string().trim().max(RICH_LIMITS.imageAlt).default(''),
    })
    .optional(),
});

/** The writer's document; the API stores it as JSON and never renders it. */
export const richDocSchema = z.array(richBlock).max(RICH_LIMITS.blocks);

export const createChapterSchema = z.object({
  title: z.string().trim().min(1).max(140),
  description: z.string().trim().max(500).optional(),
  body: z.string().trim().min(20).max(200_000).optional(),
  doc: richDocSchema.optional(),
  coinPrice: z
    .number()
    .int()
    .min(ECONOMY.minChapterPrice)
    .max(ECONOMY.maxChapterPrice)
    .default(0),
  publish: z.boolean().default(false),
  /** Scheduled release; the sweeper publishes the chapter when it comes due. */
  publishAt: z.string().datetime().nullable().optional(),
});

export const updateChapterSchema = createChapterSchema.partial().omit({ publish: true }).extend({
  /** DRAFT keeps it private, PUBLISHED releases it, SCHEDULED waits for publishAt. */
  status: z.enum(CHAPTER_WRITER_STATUS).optional(),
});

/** New order for a story's chapters; every id must belong to that story. */
export const chapterOrderSchema = z.object({
  ids: z.array(z.string().trim().min(1)).min(1).max(500),
});

export const chapterVersionSchema = z.object({
  /** Optional label so a writer can find "before the rewrite" later. */
  label: z.string().trim().max(80).optional(),
});

/** A chapter's release time; null clears it. */
export const scheduleChapterSchema = z.object({
  publishAt: z.string().datetime().nullable(),
});

export const discoverQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  language: language.optional(),
  category: categorySlug.optional(),
  sort: z.enum(['recent', 'popular', 'rating']).default('recent'),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const ratingSchema = z.object({ stars: z.number().int().min(1).max(5) });

export const commentSchema = z.object({
  body: z.string().trim().min(1).max(1000),
  /** Answers another comment in the same thread (PRD §26 "नई रिप्लाई"). */
  parentId: z.string().trim().max(40).optional(),
});

export const giftSchema = z
  .object({
    /** Sticker picked from `GIFT_STICKERS`; its price is authoritative. */
    giftId: z.string().trim().min(1).max(60).optional(),
    coins: z.number().int().min(1).max(ECONOMY.maxGiftCoins).optional(),
    message: z.string().trim().max(200).optional(),
    /** Stable per gift sheet so a retried tap sends one gift, not two. */
    idempotencyKey: z.string().trim().min(8).max(120).optional(),
  })
  .refine((value) => Boolean(value.giftId || value.coins), {
    message: 'giftId or coins is required',
  });

export const createOrderSchema = z.object({
  packId: z.string().min(1).max(60),
  /** ISO country the buyer is billing from; the server routes the rail on it. */
  country: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/)
    .optional(),
  /** `android` / `ios` ask the server for a store-priced checkout instead. */
  platform: z.enum(STORE_PLATFORMS).optional(),
});

export const paymentMethodsQuerySchema = z.object({
  country: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/)
    .default('IN'),
  platform: z.enum(STORE_PLATFORMS).optional(),
});

export const paymentHistoryQuerySchema = z.object({
  status: z.enum(PAYMENT_ORDER_STATUS).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

/** A buyer's own refund request; approval stays with finance. */
export const refundRequestSchema = z.object({
  reason: z.string().trim().min(3).max(200),
});

/** A declined attempt the client saw; the rail's own code is kept for support. */
export const paymentFailureSchema = z.object({
  code: z.string().trim().max(60).optional(),
  reason: z.string().trim().max(300).optional(),
});

export const refundDecisionSchema = z.object({
  note: z.string().trim().max(200).optional(),
});

export const adminPaymentQuerySchema = z.object({
  status: z.enum(PAYMENT_ORDER_STATUS).optional(),
  provider: z.enum(PAYMENT_PROVIDERS).optional(),
  refund: z.enum(REFUND_REQUEST_STATUS).optional(),
  q: z.string().trim().max(120).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const adminPaymentReportQuerySchema = z.object({
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  /** Days of daily buckets to return, newest last. */
  days: z.coerce.number().int().min(1).max(90).default(14),
});

export const kycSchema = z.object({
  pan: z.string().trim().toUpperCase().length(10),
  /** Optional: Aadhaar is never stored, only the fact that DigiLocker returned it. */
  digilockerVerified: z.boolean().default(false),
});

export const payoutAccountSchema = z.object({
  bankAccount: z.string().trim().min(6).max(34),
  ifsc: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'invalid IFSC'),
  accountHolderName: z.string().trim().min(2).max(120),
});

export const payoutSchema = z.object({
  coins: z.number().int().min(1).max(1_000_000),
  bankAccount: z.string().trim().min(6).max(34),
  ifsc: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'invalid IFSC'),
  accountHolderName: z.string().trim().min(2).max(120),
});

/** What the reader arranged on their home screen: sections off, taste, languages. */
export const homePreferenceSchema = z.object({
  hiddenSections: z.array(z.enum(HOME_SECTIONS)).max(HOME_SECTIONS.length).optional(),
  interests: z.array(z.string().min(1).max(40)).max(12).optional(),
  languages: z.array(z.string().min(2).max(8)).max(6).optional(),
});

/** Admin-managed shelf. The slug is the identity, so it is written once. */
export const adminCategoryCreateSchema = z.object({
  slug: categorySlug,
  label: z.string().trim().min(2).max(60),
  english: z.string().trim().min(2).max(60),
  group: z.enum(CATEGORY_GROUP_SLUGS as [string, ...string[]]),
  sortOrder: z.number().int().min(0).max(999).optional(),
});

/** Renaming edits the labels; the slug stays so filed stories keep their shelf. */
export const adminCategoryUpdateSchema = z
  .object({
    label: z.string().trim().min(2).max(60).optional(),
    english: z.string().trim().min(2).max(60).optional(),
    group: z.enum(CATEGORY_GROUP_SLUGS as [string, ...string[]]).optional(),
    sortOrder: z.number().int().min(0).max(999).optional(),
    active: z.boolean().optional(),
  })
  .refine((input) => Object.keys(input).length > 0, 'nothing to update');

/** Admin switch for a paid placement. */
export const adminStorySponsorSchema = z.object({
  sponsored: z.boolean(),
  sponsorName: z.string().trim().max(60).nullish(),
});

/** The owner's answer to someone waiting on a private profile. */
export const followRequestActionSchema = z.object({
  action: z.enum(['ACCEPT', 'DECLINE']),
});

/**
 * One endpoint files every kind of report. The category is checked against the
 * surface in the route, where the error can name the offending pair.
 */
export const reportSchema = z.object({
  targetType: z.enum(REPORT_TARGETS),
  targetId: z.string().min(1).max(60),
  reason: z.enum(REPORT_REASONS),
  details: z.string().trim().min(3).max(REPORT_LIMITS.detailsMax).optional(),
});

/** A reviewer claims the item, then closes it either way — both outcomes are kept. */
export const adminReportActionSchema = z.object({
  action: z.enum(['CLAIM', 'RESOLVE', 'REJECT', 'REINSTATE']),
  note: z.string().trim().max(500).optional(),
  /** Take the content down as part of resolving. */
  hideTarget: z.boolean().optional(),
  /** Suspend the account behind the content as part of resolving. */
  banAuthor: z.boolean().optional(),
});

/** Kept for the older panel build; DISMISS is now REJECT. */
export const adminModerationSchema = z.object({
  action: z.enum(['DISMISS', 'HIDE_TARGET', 'BAN_AUTHOR']),
  note: z.string().trim().max(500).optional(),
});

export const reportQueueQuerySchema = z.object({
  status: z.enum(REPORT_STATUSES).optional(),
  targetType: z.enum(REPORT_TARGETS).optional(),
  reason: z.enum(REPORT_REASONS).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const myReportsQuerySchema = z.object({
  status: z.enum(REPORT_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

/** `GET /admin/overview?days=90` — only the "new"/"active" numbers follow it. */
export const adminOverviewQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(ADMIN_OVERVIEW_DAYS.max).optional(),
});

/**
 * §36: an admin reads the board over a window. `days` is the shortcut the preset
 * buttons use; an explicit `from`/`to` wins, so a report can be pinned to a month.
 */
export const analyticsQuerySchema = z
  .object({
    days: z.coerce.number().int().min(1).max(ANALYTICS_LIMITS.maxDays).optional(),
    from: z.string().datetime().or(z.string().date()).optional(),
    to: z.string().datetime().or(z.string().date()).optional(),
  })
  .refine((value) => !value.from || !value.to || new Date(value.from) < new Date(value.to), {
    message: 'from_must_precede_to',
    path: ['from'],
  });

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type CreateStoryInput = z.infer<typeof createStorySchema>;
export type UpdateStoryInput = z.infer<typeof updateStorySchema>;
export type CreateChapterInput = z.infer<typeof createChapterSchema>;
export type UpdateChapterInput = z.infer<typeof updateChapterSchema>;
export type DiscoverQuery = z.infer<typeof discoverQuerySchema>;
export type GiftInput = z.infer<typeof giftSchema>;
export type KycInput = z.infer<typeof kycSchema>;
export type PayoutInput = z.infer<typeof payoutSchema>;
export type PayoutAccountInput = z.infer<typeof payoutAccountSchema>;
export type ReportInput = z.infer<typeof reportSchema>;
export type AdminReportActionInput = z.infer<typeof adminReportActionSchema>;
export type ReportQueueQuery = z.infer<typeof reportQueueQuerySchema>;
export type AnalyticsQuery = z.infer<typeof analyticsQuerySchema>;
export type AdminOverviewQuery = z.infer<typeof adminOverviewQuerySchema>;
export type RoleInput = (typeof ROLES)[number];

export const supportChatSchema = z.object({
  message: z.string().trim().min(1).max(600),
  /** Which language Meera should answer in. */
  locale: z.enum(BOT_LOCALES as [string, ...string[]]).optional(),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(8).max(200),
  newPassword: z.string().min(8).max(200),
});

export const adminUserPatchSchema = z.object({
  banned: z.boolean().optional(),
  /** Why, so support and the user both see the same sentence. */
  banReason: z.string().trim().max(200).optional(),
  /** Null means indefinite. A date lets a temporary suspension expire on its own. */
  bannedUntil: z.string().datetime().nullable().optional(),
  role: z.enum(ROLES).optional(),
  verified: z.boolean().optional(),
  verifiedTier: z.enum(TICK_TIERS).nullable().optional(),
});

/** Wallet correction for a support ticket; always lands in the coin ledger. */
export const adminCoinAdjustSchema = z.object({
  delta: z.number().int().min(-100000).max(100000).refine((v) => v !== 0, 'delta must not be 0'),
  reason: z.string().trim().min(3).max(200),
  /** Replayed on a retried request so a double submit moves coins once. */
  idempotencyKey: z.string().trim().min(8).max(120).optional(),
});

/** Promotional coins are a gift from the platform: credit only, with a campaign name. */
export const adminCoinBonusSchema = z.object({
  coins: z.number().int().min(1).max(100000),
  reason: z.string().trim().min(3).max(200),
  idempotencyKey: z.string().trim().min(8).max(120).optional(),
});

export const walletTxReviewSchema = z.object({
  verdict: z.enum(['OK', 'SUSPICIOUS']),
  note: z.string().trim().max(300).optional(),
});

export const walletHistoryQuerySchema = z.object({
  type: z.enum(COIN_TX_TYPES).optional(),
  cursor: z.string().trim().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export const adminWalletQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  userId: z.string().trim().min(1).optional(),
  type: z.enum(COIN_TX_TYPES).optional(),
  reference: z.string().trim().min(1).optional(),
  from: z.string().trim().min(1).optional(),
  to: z.string().trim().min(1).optional(),
  cursor: z.string().trim().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export const adminCommentPatchSchema = z.object({
  hidden: z.boolean(),
});

export const adminChapterPatchSchema = z.object({
  status: z.enum(['DRAFT', 'PUBLISHED']),
});

export const adminBulkStorySchema = z.object({
  ids: z.array(z.string().min(1).max(60)).min(1).max(50),
  status: z.enum(STORY_STATUS),
});

export const adminStoryPublishSchema = z.object({
  /** ISO date in the future schedules the release; null clears it. */
  publishAt: z.string().datetime().nullable().optional(),
  featuredRank: z.number().int().min(1).max(50).nullable().optional(),
});

export const adminRefundSchema = z.object({
  reason: z.string().trim().min(3).max(200),
});

export const adminBroadcastSchema = z.object({
  title: z.string().trim().min(3).max(120),
  body: z.string().trim().min(3).max(600),
  href: z.string().trim().max(200).optional(),
  /** all | writers | readers | language:hi | tier:GOLD */
  segment: z.string().trim().max(40).default('all'),
});

export const totpEnableSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[0-9]{6}$/, 'code must be 6 digits'),
});

export const totpDisableSchema = z.object({
  password: z.string().min(8).max(128),
  code: z
    .string()
    .trim()
    .regex(/^[0-9]{6}$/, 'code must be 6 digits'),
});

export const phoneRequestSchema = z.object({
  phone: z.string().trim().regex(/^[0-9]{10}$/, 'phone must be 10 digits'),
});

export const phoneVerifySchema = z.object({
  phone: z.string().trim().regex(/^[0-9]{10}$/, 'phone must be 10 digits'),
  code: z.string().trim().length(6),
  displayName: z.string().trim().min(2).max(60).optional(),
});

export const socialAuthSchema = z.object({
  provider: z.enum(['google', 'facebook', 'apple']),
  /** Authorization code from the provider; the server does the token exchange. */
  code: z.string().trim().min(8).max(4096).optional(),
  redirectUri: z.string().url().max(500).optional(),
  /** Demo shortcut only: ignored unless the server runs with ALLOW_DEMO_AUTH. */
  email: z.string().email().max(254).optional(),
  displayName: z.string().trim().min(2).max(60).optional(),
});

export const emailTokenSchema = z.object({
  token: z.string().trim().min(20).max(200),
});

export const forgotPasswordSchema = z.object({
  email: z.string().email().max(254),
});

/** Recovery by phone: the code goes to the number on the account, never an email. */
export const forgotPasswordOtpSchema = z.object({
  phone: z.string().trim().regex(/^[0-9]{10}$/, 'phone must be 10 digits'),
});

export const resetPasswordOtpSchema = z.object({
  phone: z.string().trim().regex(/^[0-9]{10}$/, 'phone must be 10 digits'),
  code: z.string().trim().length(6),
  password: z.string().min(8).max(128),
});

/** Exchanged for a fresh access token; the presented token dies in the same call. */
export const refreshSessionSchema = z.object({
  refreshToken: z.string().trim().min(20).max(200),
});

/** Sign-out of this device. The token is optional so a lost one can still be dropped. */
export const logoutSchema = z.object({
  refreshToken: z.string().trim().min(20).max(200).optional(),
});

/** Deactivation is reversible by signing in again, so a password is enough. */
export const deactivateAccountSchema = z.object({
  password: z.string().min(8).max(128),
});

export const resetPasswordSchema = z.object({
  token: z.string().trim().min(20).max(200),
  password: z.string().min(8).max(128),
});

/** DPDP: the reader types DELETE so a stray tap cannot wipe an account. */
export const deleteAccountSchema = z.object({
  password: z.string().min(8).max(128),
  confirm: z.literal('DELETE'),
});

/** Each switch is optional: a settings screen sends only the row the reader tapped. */
export const notificationPreferenceSchema = z
  .object({
    categories: z
      .record(
        z.enum(NOTIFICATION_CATEGORIES),
        // One channel at a time is enough: the screen sends only the switch that
        // moved and the server keeps the other one where it was.
        z
          .object({ inApp: z.boolean().optional(), push: z.boolean().optional() })
          .refine((value) => value.inApp !== undefined || value.push !== undefined, {
            message: 'nothing to update',
          }),
      )
      .optional(),
    pushEnabled: z.boolean().optional(),
    emailEnabled: z.boolean().optional(),
  })
  .refine(
    (input) =>
      input.categories !== undefined ||
      input.pushEnabled !== undefined ||
      input.emailEnabled !== undefined,
    { message: 'nothing to update' },
  );

const readingListName = z
  .string()
  .trim()
  .min(1)
  .max(READING_LIST_LIMITS.nameChars);

/** A reader's own shelf (PRD §27). The description is optional and short by design. */
export const readingListSchema = z.object({
  name: readingListName,
  description: z.string().trim().max(READING_LIST_LIMITS.descriptionChars).optional(),
});

export const readingListUpdateSchema = z
  .object({
    name: readingListName.optional(),
    description: z.string().trim().max(READING_LIST_LIMITS.descriptionChars).nullable().optional(),
  })
  .refine((input) => input.name !== undefined || input.description !== undefined, {
    message: 'nothing to update',
  });

export const readingListItemSchema = z.object({
  storyId: z.string().trim().min(1).max(60),
});

export const pushTokenSchema = z.object({
  /**
   * FCM/APNs/Expo token, or — for `platform: 'web'` — the push service endpoint
   * URL. Web Push endpoints carry a subscription id and run long.
   */
  token: z.string().trim().min(10).max(1000),
  platform: z.enum(['android', 'ios', 'web']).default('android'),
  /** RFC 8291 subscription keys; required for web, ignored elsewhere. */
  p256dh: z.string().trim().min(20).max(200).optional(),
  auth: z.string().trim().min(4).max(100).optional(),
});

export const kycReviewSchema = z.object({
  status: z.enum(['VERIFIED', 'REJECTED']),
  note: z.string().trim().max(280).optional(),
});

export const storyReviewSchema = z.object({
  status: z.enum(['APPROVED', 'REJECTED']),
  note: z.string().trim().max(280).optional(),
});

export const translateStorySchema = z.object({
  locale: language,
  chapterId: z.string().trim().min(1).max(60).optional(),
});

export const payoutPaySchema = z.object({
  /** Bank reference, for manual transfers where the rail is not configured. */
  utr: z.string().trim().min(6).max(40).optional(),
});

export const createPostSchema = z.object({
  body: z.string().trim().min(1).max(2000),
  imageUrl: z.string().max(2_000_000).optional(),
  videoUrl: z.string().max(2_000_000).optional(),
});

export const postCommentSchema = z.object({
  body: z.string().trim().min(1).max(600),
  parentId: z.string().trim().max(40).optional(),
});

/** Only media this server stored may be attached to a message. */
const UPLOAD_PATH = /^\/api\/uploads\/[a-zA-Z0-9-]+\.(png|jpg|webp|gif|mp4|webm)$/;

/**
 * PRD §41 typing indicator. The flag is explicit rather than a "seen at" so a
 * client can stop the bubble when the box is emptied or the tab loses focus.
 */
export const chatTypingSchema = z.object({ typing: z.boolean().default(true) });

export const sendMessageSchema = z
  .object({
    body: z.string().trim().max(1000).default(''),
    mediaUrl: z.string().trim().regex(UPLOAD_PATH).optional(),
    mediaType: z.enum(['IMAGE', 'VIDEO']).optional(),
  })
  .refine((value) => value.body.length > 0 || Boolean(value.mediaUrl), {
    message: 'A message needs text or media',
  })
  .refine((value) => !value.mediaUrl || Boolean(value.mediaType), {
    message: 'mediaType is required with mediaUrl',
  });

export const openDirectSchema = z.object({
  userId: z.string().min(1).max(60),
});

/** A creator's own community room. Direct rooms are opened per pair, not created. */
export const startCallSchema = z.object({
  calleeId: z.string().min(1),
  kind: z.enum(['AUDIO', 'VIDEO']).default('AUDIO'),
  roomId: z.string().min(1).optional(),
});

export const callSignalSchema = z.object({
  type: z.enum(['offer', 'answer', 'ice']),
  payload: z.unknown(),
});

/**
 * A creator's community room or any user's group. Groups are the only kind a
 * plain reader may open; PUBLIC communities stay with creators (§23).
 */
export const createRoomSchema = z.object({
  name: z.string().trim().min(3).max(60),
  description: z.string().trim().max(300).optional(),
  kind: z.enum(['PUBLIC', 'GROUP']).default('PUBLIC'),
  avatarUrl: z.string().trim().regex(UPLOAD_PATH).optional(),
  rules: z.string().trim().max(1500).optional(),
});

export const updateRoomSchema = z.object({
  name: z.string().trim().min(3).max(60).optional(),
  description: z.string().trim().max(300).nullable().optional(),
  avatarUrl: z.string().trim().regex(UPLOAD_PATH).nullable().optional(),
  rules: z.string().trim().max(1500).nullable().optional(),
  inviteEnabled: z.boolean().optional(),
});

/** Owner-only: who in the group moderates alongside them. */
export const groupMemberRoleSchema = z.object({
  role: z.enum(['ADMIN', 'MEMBER']),
});

export const groupMemberSchema = z.object({
  userId: z.string().min(1).max(60),
});

/** Muting is a timeout, never permanent: at most a week. */
export const groupMuteSchema = z.object({
  minutes: z.number().int().min(1).max(10_080),
  reason: z.string().trim().max(200).optional(),
});

export const groupReportSchema = z.object({
  reason: z.enum(REPORT_REASONS_BY_TARGET.GROUP as [string, ...string[]]),
  details: z.string().trim().min(3).max(REPORT_LIMITS.detailsMax).optional(),
});

export const adminGroupActionSchema = z.object({
  action: z.enum(['SUSPEND', 'REINSTATE']),
  note: z.string().trim().max(500).optional(),
});

export const membershipSchema = z.object({
  tier: z.enum(TICK_TIERS),
  /** A paid order from POST /membership/orders. Required outside dev payments. */
  orderId: z.string().trim().min(1).max(64).optional(),
});

export const membershipOrderSchema = z.object({
  tier: z.enum(TICK_TIERS),
});

export const privacySchema = z.object({
  messagePrivacy: z.enum(MESSAGE_PRIVACY),
});

export const coverUploadSchema = z.object({
  data: z
    .string()
    .min(64)
    .max(1_600_000)
    .regex(/^data:image\/(png|jpe?g|webp);base64,/, 'expected a png, jpeg or webp data URL'),
});

/** Post media arrives as a data URL, same as covers, so every client uploads alike. */
export const mediaUploadSchema = z.object({
  data: z
    .string()
    .min(64)
    .max(11_500_000)
    .regex(
      /^data:(image\/(png|jpe?g|webp|gif)|video\/(mp4|webm|quicktime));base64,/,
      'expected an image or video data URL',
    ),
});

/** Razorpay Checkout hands these three values back to the browser after payment. */
export const verifyPaymentSchema = z.object({
  orderId: z.string().min(1).max(120),
  paymentId: z.string().min(1).max(120),
  signature: z.string().min(1).max(200),
});

/**
 * A purchase the store has already charged for. The token is the Play purchase
 * token or the App Store transaction id; the server verifies it before crediting.
 */
export const storePurchaseSchema = z.object({
  packId: z.string().min(1).max(60),
  platform: z.enum(STORE_PLATFORMS),
  productId: z.string().min(1).max(120),
  /** Play: purchase token. App Store: transaction id. */
  token: z.string().min(1).max(4000),
  /** Play only: which subscription/one-time product type the token belongs to. */
  orderId: z.string().min(1).max(200).optional(),
});

export const adminStoryPatchSchema = z.object({
  status: z.enum(STORY_STATUS),
});

export const adminPayoutPatchSchema = z.object({
  status: z.enum(['PROCESSING', 'PAID', 'REJECTED']),
  note: z.string().trim().max(500).optional(),
});

/** Commercial terms (PRD §17.1). Basis points, so a 50:50 example stays exact. */
export const revenueSettingSchema = z.object({
  premiumShareBps: z.number().int().min(0).max(10_000),
  giftShareBps: z.number().int().min(0).max(10_000),
  adShareBps: z.number().int().min(0).max(10_000),
  gatewayFeeBps: z.number().int().min(0).max(2_000),
  holdDays: z.number().int().min(0).max(90),
  minPayoutCoins: z.number().int().min(1).max(100_000),
  note: z.string().trim().max(500).optional(),
});

/** Finance approving pending earnings, either by author or across the queue. */
export const adminEarningApproveSchema = z.object({
  authorId: z.string().trim().min(1).optional(),
  /** Only rows older than this are touched; omitted means every pending row. */
  olderThanDays: z.number().int().min(0).max(365).optional(),
  limit: z.number().int().min(1).max(500).optional(),
});

export type SupportChatInput = z.infer<typeof supportChatSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

/** Chapter feedback (PRD §12): one kind, plus a short note when it helps. */
export const chapterFeedbackSchema = z.object({
  kind: z.enum(CHAPTER_FEEDBACK_KINDS),
  body: z.string().trim().max(500).optional(),
});
export type ChapterFeedbackInput = z.infer<typeof chapterFeedbackSchema>;

/** Where the reader is in the chapter, sent as they scroll. */
export const readingProgressSchema = z.object({
  chapterId: z.string().min(1),
  percent: z.number().min(0).max(100).optional(),
});

/* ---------------------------------------------------------------- Search §28 */

const searchQuery = z.string().trim().min(1).max(SEARCH_LIMITS.queryChars);

/** Typed search: one collection, one page. */
export const searchQuerySchema = z.object({
  q: searchQuery,
  language: language.optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(SEARCH_LIMITS.pageSize),
});

/** Global search: every collection at once, five rows each by default. */
export const globalSearchSchema = z.object({
  q: searchQuery,
  /** `types=story,tag` narrows the response; omitted means all five. */
  types: z
    .string()
    .optional()
    .transform((raw) => (raw ? raw.split(',').map((part) => part.trim()).filter(Boolean) : undefined))
    .refine(
      (types) => !types || types.every((type) => (SEARCH_TYPES as readonly string[]).includes(type)),
      { message: 'unknown search type' },
    ),
  language: language.optional(),
  limit: z.coerce.number().int().min(1).max(SEARCH_LIMITS.groupSize).default(SEARCH_LIMITS.groupSize),
});

export const searchSuggestSchema = z.object({
  q: z.string().trim().max(SEARCH_LIMITS.queryChars).default(''),
  language: language.optional(),
  limit: z.coerce.number().int().min(1).max(20).default(SEARCH_LIMITS.suggestions),
});

export const searchTrendingSchema = z.object({
  window: z.enum(Object.keys(SEARCH_TRENDING_WINDOWS) as [string, ...string[]]).default('week'),
  limit: z.coerce.number().int().min(1).max(50).default(SEARCH_LIMITS.trendingTerms),
});

export const searchHistoryQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(SEARCH_LIMITS.history),
});

/** One weight per signal; 0 switches a signal off without deleting the row. */
export const searchRankingSchema = z.object({
  title: z.number().min(0).max(1000),
  description: z.number().min(0).max(1000),
  tags: z.number().min(0).max(1000),
  author: z.number().min(0).max(1000),
  popularity: z.number().min(0).max(1000),
  recency: z.number().min(0).max(1000),
  completion: z.number().min(0).max(1000),
});

/** A synonym group: typing `term` also searches each expansion. */
export const searchSynonymSchema = z.object({
  term: z.string().trim().min(1).max(60),
  expansion: z
    .array(z.string().trim().min(1).max(60))
    .min(1)
    .max(SEARCH_LIMITS.expansionTerms),
});

export const searchSynonymUpdateSchema = searchSynonymSchema.partial();

/* ---------------------------------------------------- Recommendations §29 */

/** `GET /me/dashboard?sections=wallet,coins` — omit the parameter for all of them. */
export const readerDashboardQuerySchema = z.object({
  sections: z
    .string()
    .trim()
    .max(300)
    .refine(
      (value) =>
        value === undefined ||
        value
          .split(',')
          .map((part) => part.trim())
          .filter(Boolean)
          .every((part) => (READER_DASHBOARD_SECTIONS as readonly string[]).includes(part)),
      { message: 'unknown_section' },
    )
    .optional(),
  /** Rows per section, so a tablet can ask for more without a new endpoint. */
  limit: z.coerce.number().int().min(1).max(20).optional(),
});

export const recommendationQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(RECOMMENDATION_LIMITS.railSize)
    .default(RECOMMENDATION_LIMITS.railSize),
  /** CSV of rail ids; empty means every rail the admin left switched on. */
  rails: z.string().trim().max(200).optional(),
});

/** Every rule is bounded, so a typo in the admin form cannot empty the shelves. */
export const recommendationRulesSchema = z.object({
  enabledRails: z
    .array(z.enum(RECOMMENDATION_RAILS))
    .min(1)
    .max(RECOMMENDATION_RAILS.length)
    .optional(),
  historyWeight: z.number().int().min(0).max(100),
  categoryWeight: z.number().int().min(0).max(100),
  languageWeight: z.number().int().min(0).max(100),
  trendingWeight: z.number().int().min(0).max(100),
  newWriterBoost: z.number().int().min(0).max(100),
  newWriterDays: z.number().int().min(1).max(365),
  explorationPercent: z.number().int().min(0).max(50),
  maxPerAuthor: z.number().int().min(1).max(5),
  diversityPercent: z.number().int().min(0).max(100),
  trendingWindowDays: z.number().int().min(1).max(90),
});

/** The admin fairness report looks back over a week by default. */
export const recommendationInsightQuerySchema = z.object({
  days: z.coerce
    .number()
    .int()
    .min(1)
    .max(RECOMMENDATION_LIMITS.insightsDays)
    .default(7),
});

/* ------------------------------------------------- user management §32 */

/** The account list: search, role, and the derived status the row shows. */
export const adminUserQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  role: z.enum(ROLES).optional(),
  status: z.enum(['ACTIVE', 'SUSPENDED', 'BANNED', 'DELETED']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

/** A suspension always ends: that is what makes it different from a ban. */
export const adminUserSuspendSchema = z.object({
  reason: z.string().trim().min(3).max(200),
  days: z.number().int().min(1).max(365).default(7),
});

/** A ban has no end date; only an explicit unban lifts it. */
export const adminUserBanSchema = z.object({
  reason: z.string().trim().min(3).max(200),
});

export const adminUserActivityQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

/* ------------------------------------------------------- flags and settings §48, §49 */

export const featureFlagUpdateSchema = z.object({
  enabled: z.boolean().optional(),
  rolloutPercent: z.number().int().min(0).max(100).optional(),
  allowUserIds: z.array(z.string().trim().min(1).max(64)).max(500).optional(),
  description: z.string().trim().max(200).nullable().optional(),
});

/** Branding and the public surface of the platform (§49). */
export const platformBrandSchema = z.object({
  name: z.string().trim().min(1).max(60),
  logoUrl: z.string().trim().url().max(500).nullable(),
  theme: z.enum(['light', 'dark', 'system', 'festival']),
  supportEmail: z.string().trim().email().max(200),
});

export const maintenanceSchema = z.object({
  on: z.boolean(),
  /** Shown in the app while maintenance is on; blank falls back to a built-in line. */
  message: z.string().trim().max(500).nullable(),
  /** ISO instant, or null for "until we say otherwise". */
  until: z.string().datetime().nullable(),
});

/** Minimum and latest app versions, plus where to send someone who must update. */
export const appVersionSchema = z.object({
  minVersion: z.string().trim().regex(/^\d+\.\d+\.\d+$/, 'Use semantic version, e.g. 1.4.2'),
  latestVersion: z.string().trim().regex(/^\d+\.\d+\.\d+$/, 'Use semantic version, e.g. 1.4.2'),
  forceUpdate: z.boolean(),
  androidUrl: z.string().trim().url().max(500).nullable(),
  iosUrl: z.string().trim().url().max(500).nullable(),
  desktopUrl: z.string().trim().url().max(500).nullable(),
});

export const aiSettingsSchema = z.object({
  provider: z.enum(['none', 'openai', 'anthropic', 'local']),
  model: z.string().trim().max(80).nullable(),
  /** Per reader per day; 0 switches the assistant off without touching the flag. */
  dailyMessagesPerUser: z.number().int().min(0).max(1000),
});

/** Copy overrides keyed `locale:stringKey`, so a wording fix needs no deploy. */
export const notificationTemplatesSchema = z.object({
  templates: z.record(z.string().trim().max(80), z.string().trim().max(400)),
});

/**
 * PRD §45: a copyright notice may come from a rights holder who has no account,
 * so it carries its own identity and an explicit good-faith statement.
 */
export const copyrightNoticeSchema = z.object({
  targetType: z.enum(['STORY', 'CHAPTER']),
  targetId: z.string().trim().min(1).max(64),
  claimantName: z.string().trim().min(2).max(120),
  claimantEmail: z.string().trim().email().max(200),
  /** What work is claimed, and where the original is published. */
  claimantStatement: z.string().trim().min(20).max(2000),
  evidenceUrl: z.string().trim().url().max(500).nullable().optional(),
  /** Without this the notice is not actionable and must not be accepted. */
  goodFaith: z.literal(true),
  accuracy: z.literal(true),
});

export const counterNoticeSchema = z.object({
  statement: z.string().trim().min(20).max(2000),
  contactEmail: z.string().trim().email().max(200).optional(),
});

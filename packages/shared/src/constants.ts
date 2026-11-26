/**
 * Single source of truth for the Qisso economy, catalogue taxonomy and ad rules.
 * Every platform (API, web, iOS/Android, desktop) reads these values from here so
 * the price a reader sees is always the price the server charges.
 */

export const LANGUAGES = [
  { code: 'hi', label: 'हिन्दी', english: 'Hindi' },
  { code: 'en', label: 'English', english: 'English' },
  { code: 'mr', label: 'मराठी', english: 'Marathi' },
  { code: 'bn', label: 'বাংলা', english: 'Bengali' },
  { code: 'ta', label: 'தமிழ்', english: 'Tamil' },
  { code: 'te', label: 'తెలుగు', english: 'Telugu' },
  { code: 'kn', label: 'ಕನ್ನಡ', english: 'Kannada' },
  { code: 'ml', label: 'മലയാളം', english: 'Malayalam' },
  { code: 'gu', label: 'ગુજરાતી', english: 'Gujarati' },
  { code: 'pa', label: 'ਪੰਜਾਬੀ', english: 'Punjabi' },
  { code: 'or', label: 'ଓଡ଼ିଆ', english: 'Odia' },
  { code: 'ur', label: 'اردو', english: 'Urdu' },
  { code: 'as', label: 'অসমীয়া', english: 'Assamese' },
  { code: 'sa', label: 'संस्कृतम्', english: 'Sanskrit' },
] as const;

export type LanguageCode = (typeof LANGUAGES)[number]['code'];
export const LANGUAGE_CODES = LANGUAGES.map((l) => l.code) as LanguageCode[];

/**
 * Interface languages. Only these two have translated UI strings, so the
 * "system language" picker must never offer the rest — a reader who wants
 * Marathi picks it as their *writing* language, not as the interface.
 */
export const SYSTEM_LANGUAGES = [
  { code: 'hi', label: 'हिन्दी', english: 'Hindi' },
  { code: 'en', label: 'English', english: 'English' },
] as const;

export type SystemLocale = (typeof SYSTEM_LANGUAGES)[number]['code'];
export const SYSTEM_LOCALES = SYSTEM_LANGUAGES.map((l) => l.code) as SystemLocale[];

/** Qisso opens in English; a reader who wants Hindi switches once and it sticks. */
export const DEFAULT_LOCALE = 'en' as const;

/**
 * Rachana language: what a story is written in and what a reader browses by.
 * Hindi, English and ten more — Assamese and Sanskrit stay in `LANGUAGES` so old
 * stories still render, but they are not offered for new writing.
 */
export const CONTENT_LANGUAGE_CODES = [
  'hi',
  'en',
  'bn',
  'gu',
  'kn',
  'ml',
  'mr',
  'or',
  'pa',
  'ta',
  'te',
  'ur',
] as const;

export type ContentLocale = (typeof CONTENT_LANGUAGE_CODES)[number];

const LANGUAGE_BY_CODE = Object.fromEntries(
  LANGUAGES.map((language) => [language.code, language]),
) as Record<LanguageCode, (typeof LANGUAGES)[number]>;

export const CONTENT_LANGUAGES = CONTENT_LANGUAGE_CODES.map((code) => ({
  ...LANGUAGE_BY_CODE[code],
  code,
}));

export function isContentLocale(value: string | null | undefined): value is ContentLocale {
  return Boolean(value && (CONTENT_LANGUAGE_CODES as readonly string[]).includes(value));
}

/** The bot speaks every writing language, so it reuses this list. */
export const BOT_LANGUAGES = CONTENT_LANGUAGES;
export type BotLocale = ContentLocale;
export const BOT_LOCALES = CONTENT_LANGUAGES.map((l) => l.code) as BotLocale[];

export const CATEGORIES = [
  { slug: 'romance', label: 'रोमांस', english: 'Romance' },
  { slug: 'thriller', label: 'रोमांच', english: 'Thriller' },
  { slug: 'horror', label: 'डरावनी', english: 'Horror' },
  { slug: 'fantasy', label: 'फ़ैंटेसी', english: 'Fantasy' },
  { slug: 'drama', label: 'सामाजिक', english: 'Drama' },
  { slug: 'historical', label: 'ऐतिहासिक', english: 'Historical' },
  { slug: 'comedy', label: 'हास्य', english: 'Comedy' },
  { slug: 'mystery', label: 'रहस्य', english: 'Mystery' },
  { slug: 'spiritual', label: 'आध्यात्मिक', english: 'Spiritual' },
  { slug: 'children', label: 'बाल कहानी', english: "Children's" },
] as const;

export type CategorySlug = (typeof CATEGORIES)[number]['slug'];
export const CATEGORY_SLUGS = CATEGORIES.map((c) => c.slug) as CategorySlug[];

export const ROLES = ['READER', 'WRITER', 'MODERATOR', 'FINANCE', 'SUPPORT', 'ADMIN'] as const;
export type Role = (typeof ROLES)[number];

/** Every role that may open the admin panel; capabilities decide what it sees. */
export const ADMIN_ROLES = ['MODERATOR', 'FINANCE', 'SUPPORT', 'ADMIN'] as const;

/** Least-privilege map: which roles may use each admin capability. */
export const ADMIN_CAPABILITIES = {
  MODERATION: ['MODERATOR', 'ADMIN'],
  CONTENT: ['MODERATOR', 'ADMIN'],
  FINANCE: ['FINANCE', 'ADMIN'],
  SUPPORT: ['SUPPORT', 'MODERATOR', 'FINANCE', 'ADMIN'],
  AUDIT: ['MODERATOR', 'FINANCE', 'ADMIN'],
  SYSTEM: ['ADMIN'],
} as const;
export type AdminCapability = keyof typeof ADMIN_CAPABILITIES;

/** True when this role may use that capability; the server enforces the same map. */
export function canAdmin(role: string | null | undefined, capability: AdminCapability): boolean {
  if (!role) return false;
  return (ADMIN_CAPABILITIES[capability] as readonly string[]).includes(role);
}

export const STORY_STATUS = ['DRAFT', 'PUBLISHED', 'ARCHIVED'] as const;
export type StoryStatus = (typeof STORY_STATUS)[number];

export const CHAPTER_STATUS = ['DRAFT', 'PUBLISHED'] as const;
export type ChapterStatus = (typeof CHAPTER_STATUS)[number];

/** Coin packs. Prices are in paise so no floating point ever touches money. */
export const COIN_PACKS = [
  { id: 'pack-50', coins: 50, priceInPaise: 4900, label: '50 कॉइन' },
  { id: 'pack-120', coins: 120, priceInPaise: 9900, label: '120 कॉइन' },
  { id: 'pack-300', coins: 300, priceInPaise: 19900, label: '300 कॉइन' },
  { id: 'pack-700', coins: 700, priceInPaise: 39900, label: '700 कॉइन' },
] as const;

export const ECONOMY = {
  /** Author's share of every coin a reader spends, in basis points (70.00%). */
  authorShareBps: 7000,
  minChapterPrice: 0,
  maxChapterPrice: 500,
  giftOptions: [5, 10, 50] as const,
  /** Paise per coin, used to show ₹ next to sticker prices. */
  coinValueInPaise: 100,
  /** ₹1000 is the most a reader can put behind a single support sticker. */
  maxGiftCoins: 1000,
  /** Below this balance we show a top-up prompt instead of a hard error. */
  lowBalanceThreshold: 10,
} as const;

/**
 * Support stickers a reader can send an author. `coins` is the price the reader
 * pays; the author keeps `ECONOMY.authorShareBps` of it. `art` names an app icon
 * so every surface draws the same vector sticker instead of a font-dependent emoji.
 */
export const GIFT_STICKERS = [
  { id: 'anniversary', label: 'वर्षगाँठ विशेष', english: 'Anniversary', art: 'spark', tone: '#e0457b', coins: 5 },
  { id: 'shabash', label: 'बहुत अच्छा!', english: 'Well done', art: 'check', tone: '#f0a02a', coins: 2 },
  { id: 'prem-katha', label: 'प्रेम कथा', english: 'Love story', art: 'heart', tone: '#b06ad6', coins: 2 },
  { id: 'shaandaar', label: 'शानदार कहानी', english: 'Brilliant story', art: 'star', tone: '#e8563f', coins: 5 },
  { id: 'voter', label: 'मेरा वोट', english: 'My vote', art: 'users', tone: '#6a4bd6', coins: 10 },
  { id: 'best-seller', label: 'बेस्ट सेलर', english: 'Best seller', art: 'crown', tone: '#2a8fd0', coins: 20 },
  { id: 'swagat', label: 'स्वागत है', english: 'Welcome back', art: 'spark', tone: '#8b5cf6', coins: 5 },
  { id: 'jalwa', label: 'जलवा किरदार', english: 'What a character', art: 'fire', tone: '#d6408f', coins: 10 },
  { id: 'chocolate', label: 'मीठा इनाम', english: 'Sweet treat', art: 'gift', tone: '#a1622a', coins: 1 },
  { id: 'sitara', label: 'सितारा', english: 'Star', art: 'star', tone: '#e0a92b', coins: 25 },
  { id: 'mukut', label: 'कहानी का मुकुट', english: 'Crown of stories', art: 'crown', tone: '#d4a017', coins: 50 },
  { id: 'rocket', label: 'आसमान छू लो', english: 'To the sky', art: 'send', tone: '#3b82f6', coins: 100 },
  { id: 'himalaya', label: 'हिमालय जैसा साहस', english: 'Himalayan courage', art: 'shield', tone: '#5b8dd6', coins: 250 },
  { id: 'maharatna', label: 'महारत्न', english: 'Maharatna', art: 'diamond', tone: '#22b8cf', coins: 1000 },
] as const;

export type GiftSticker = (typeof GIFT_STICKERS)[number];
export type GiftStickerId = GiftSticker['id'];

export function findGiftSticker(id: string): GiftSticker | undefined {
  return GIFT_STICKERS.find((sticker) => sticker.id === id);
}

/** Every place an ad can be mounted. The API only records impressions for these. */
export const AD_PLACEMENTS = [
  'list-banner',
  'story-sidebar',
  'chapter-end',
  'interstitial',
  'feed-inline',
  'bot-inline',
  'rewarded',
] as const;
export type AdPlacement = (typeof AD_PLACEMENTS)[number];

/** Ad frequency rules from the PRD, applied identically on every platform. */
export const ADS = {
  bannerAtChapterEnd: true,
  bannerEveryNStoriesInList: 6,
  interstitialEveryNChapters: 3,
  interstitialMinGapMs: 3 * 60 * 1000,
} as const;

/**
 * Chapter access rules. The first ten chapters of a story are always free, even
 * if the writer attached a price. After that a chapter is unlocked with coins,
 * with a rewarded ad, or automatically once the reader has waited out
 * `autoFreeAfterHours` from their first locked visit.
 */
export const CHAPTER_ACCESS = {
  freeChapters: 10,
  autoFreeAfterHours: 24,
  /** How many chapters one reader may open with ads per rolling day. */
  adUnlocksPerDay: 10,
} as const;

export const UNLOCK_METHODS = ['COINS', 'AD', 'WAIT'] as const;
export type UnlockMethod = (typeof UNLOCK_METHODS)[number];

/**
 * The लेखक batch. A writer earns it once both bars are crossed: 250 followers
 * and 2,000 reads across their stories.
 */
export const WRITER_BADGE = {
  minFollowers: 250,
  minViews: 2000,
} as const;

export function hasWriterBadge(followers: number, views: number): boolean {
  return followers >= WRITER_BADGE.minFollowers && views >= WRITER_BADGE.minViews;
}

/**
 * Which unlock paths a chapter offers. Stories by a badged writer carry no
 * rewarded-ad unlock: ads would pay the writer nothing while the chapter opens
 * for free, so those stories stay on coins and the wait.
 */
export function unlockMethodsFor(writerBadge: boolean): UnlockMethod[] {
  return writerBadge ? ['COINS', 'WAIT'] : ['COINS', 'AD', 'WAIT'];
}

/**
 * Monthly settlement. Qisso withdraws on the 30th (or the last day of a
 * shorter month) for every writer whose available earnings reach ₹100.
 */
export const PAYOUT = {
  minCoins: 100,
  dayOfMonth: 30,
} as const;

/** The date the next automatic withdrawal runs, at 00:00 local server time. */
export function nextPayoutDate(now: Date): Date {
  const year = now.getFullYear();
  const month = now.getMonth();
  const lastDay = new Date(year, month + 1, 0).getDate();
  const day = Math.min(PAYOUT.dayOfMonth, lastDay);
  const thisMonth = new Date(year, month, day);
  if (now.getDate() <= day) return thisMonth;
  const nextLastDay = new Date(year, month + 2, 0).getDate();
  return new Date(year, month + 1, Math.min(PAYOUT.dayOfMonth, nextLastDay));
}

/** True on the day the settlement may run; the service still pays once a month. */
export function isPayoutDay(now: Date): boolean {
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  return now.getDate() >= Math.min(PAYOUT.dayOfMonth, lastDay);
}

/**
 * Verified badge tiers. The tick colour is the reader's proof of which
 * membership the account holds; admins can also grant a tier by hand.
 */
export const TICK_TIERS = ['SILVER', 'GOLD', 'DIAMOND'] as const;
export type TickTier = (typeof TICK_TIERS)[number];

export const MEMBERSHIP_PLANS = [
  {
    id: 'SILVER',
    tier: 'SILVER',
    label: 'सिल्वर',
    priceInPaise: 9900,
    days: 30,
    perks: ['सिल्वर टिक', 'विज्ञापन-मुक्त पढ़ना', 'सुपरफैन चैटरूम'],
  },
  {
    id: 'GOLD',
    tier: 'GOLD',
    label: 'गोल्ड',
    priceInPaise: 24900,
    days: 30,
    perks: ['गोल्ड टिक', 'सभी प्रीमियम अध्याय खुले', 'लेखक से सीधी बात'],
  },
  {
    id: 'DIAMOND',
    tier: 'DIAMOND',
    label: 'डायमंड',
    priceInPaise: 49900,
    days: 30,
    perks: ['डायमंड टिक', 'हर महीने 100 कॉइन', 'सुपरफैन बैज + प्राथमिक सहायता'],
  },
] as const;

export const MESSAGE_PRIVACY = ['EVERYONE', 'FOLLOWERS', 'NOBODY'] as const;
export type MessagePrivacy = (typeof MESSAGE_PRIVACY)[number];

export const KYC = {
  panFormat: /^[A-Z]{5}[0-9]{4}[A-Z]$/,
  /** Failed attempts before the account is locked out of KYC for a while. */
  maxAttempts: 5,
  attemptWindowMs: 24 * 60 * 60 * 1000,
} as const;

/** Split a coin amount into the author's and the platform's share. */
export function splitCoins(grossCoins: number): { authorCoins: number; platformCoins: number } {
  const safe = Math.max(0, Math.trunc(grossCoins));
  const authorCoins = Math.floor((safe * ECONOMY.authorShareBps) / 10_000);
  return { authorCoins, platformCoins: safe - authorCoins };
}

export function isValidChapterPrice(price: number): boolean {
  return (
    Number.isInteger(price) &&
    price >= ECONOMY.minChapterPrice &&
    price <= ECONOMY.maxChapterPrice
  );
}

export function isLanguageCode(value: string): value is LanguageCode {
  return (LANGUAGE_CODES as string[]).includes(value);
}

export function isCategorySlug(value: string): value is CategorySlug {
  return (CATEGORY_SLUGS as string[]).includes(value);
}

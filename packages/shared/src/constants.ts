/**
 * Single source of truth for the Qisso economy, catalogue taxonomy and ad rules.
 * Every platform (API, web, iOS/Android, desktop) reads these values from here so
 * the price a reader sees is always the price the server charges.
 */

export const LANGUAGES = [
  { code: 'hi', label: 'हिन्दी', english: 'Hindi', rtl: false },
  { code: 'en', label: 'English', english: 'English', rtl: false },
  { code: 'ur', label: 'اردو', english: 'Urdu', rtl: true },
  { code: 'bn', label: 'বাংলা', english: 'Bengali', rtl: false },
  { code: 'mr', label: 'मराठी', english: 'Marathi', rtl: false },
  { code: 'gu', label: 'ગુજરાતી', english: 'Gujarati', rtl: false },
  { code: 'pa', label: 'ਪੰਜਾਬੀ', english: 'Punjabi', rtl: false },
  { code: 'ta', label: 'தமிழ்', english: 'Tamil', rtl: false },
  { code: 'te', label: 'తెలుగు', english: 'Telugu', rtl: false },
  { code: 'kn', label: 'ಕನ್ನಡ', english: 'Kannada', rtl: false },
  { code: 'ml', label: 'മലയാളം', english: 'Malayalam', rtl: false },
  { code: 'or', label: 'ଓଡ଼ିଆ', english: 'Odia', rtl: false },
  { code: 'as', label: 'অসমীয়া', english: 'Assamese', rtl: false },
  { code: 'ne', label: 'नेपाली', english: 'Nepali', rtl: false },
  { code: 'es', label: 'Español', english: 'Spanish', rtl: false },
  { code: 'fr', label: 'Français', english: 'French', rtl: false },
  { code: 'ar', label: 'العربية', english: 'Arabic', rtl: true },
  { code: 'pt', label: 'Português', english: 'Portuguese', rtl: false },
  { code: 'sa', label: 'संस्कृतम्', english: 'Sanskrit', rtl: false },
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

/**
 * The countries a profile can name. Not the full ISO list: these are the markets
 * the app is sold in, and a shorter list is a faster picker. Labels are native,
 * like the language picker, so a Hindi reader reads "भारत" and an English one "India".
 */
export const PROFILE_COUNTRIES = [
  { code: 'IN', name: 'India', native: 'भारत' },
  { code: 'NP', name: 'Nepal', native: 'नेपाल' },
  { code: 'BD', name: 'Bangladesh', native: 'बांग्लादेश' },
  { code: 'LK', name: 'Sri Lanka', native: 'श्रीलंका' },
  { code: 'PK', name: 'Pakistan', native: 'पाकिस्तान' },
  { code: 'AE', name: 'United Arab Emirates', native: 'संयुक्त अरब अमीरात' },
  { code: 'US', name: 'United States', native: 'अमेरिका' },
  { code: 'GB', name: 'United Kingdom', native: 'ब्रिटेन' },
  { code: 'CA', name: 'Canada', native: 'कनाडा' },
  { code: 'AU', name: 'Australia', native: 'ऑस्ट्रेलिया' },
  { code: 'SG', name: 'Singapore', native: 'सिंगापुर' },
  { code: 'MU', name: 'Mauritius', native: 'मॉरीशस' },
  { code: 'FJ', name: 'Fiji', native: 'फ़िजी' },
  { code: 'ZA', name: 'South Africa', native: 'दक्षिण अफ़्रीका' },
] as const;

export type ProfileCountryCode = (typeof PROFILE_COUNTRIES)[number]['code'];

/** One label for a country code, in the reader's own language. */
export function countryLabel(code: string | null, locale: string): string {
  const row = PROFILE_COUNTRIES.find((country) => country.code === code);
  if (!row) return code ?? '';
  return locale === 'hi' ? row.native : row.name;
}

export type SystemLocale = (typeof SYSTEM_LANGUAGES)[number]['code'];
export const SYSTEM_LOCALES = SYSTEM_LANGUAGES.map((l) => l.code) as SystemLocale[];

/** Qisso opens in English; a reader who wants Hindi switches once and it sticks. */
export const DEFAULT_LOCALE = 'en' as const;

/**
 * Rachana language: what a story is written in and what a reader browses by.
 * The PRD's eighteen. Sanskrit stays in `LANGUAGES` so old stories still render,
 * but it is not offered for new writing; an admin can add more through
 * `/admin/languages`, and every picker reads that list.
 */
export const CONTENT_LANGUAGE_CODES = [
  'hi',
  'en',
  'ur',
  'bn',
  'mr',
  'gu',
  'pa',
  'ta',
  'te',
  'kn',
  'ml',
  'or',
  'as',
  'ne',
  'es',
  'fr',
  'ar',
  'pt',
] as const;

export type ContentLocale = (typeof CONTENT_LANGUAGE_CODES)[number];

const LANGUAGE_BY_CODE = Object.fromEntries(
  LANGUAGES.map((language) => [language.code, language]),
) as Record<LanguageCode, (typeof LANGUAGES)[number]>;

export const CONTENT_LANGUAGES = CONTENT_LANGUAGE_CODES.map((code) => ({
  ...LANGUAGE_BY_CODE[code],
  code,
}));

/** Right-to-left scripts need `dir`/`textAlign` flipped wherever text is laid out. */
export function isRtlLanguage(code: string | null | undefined): boolean {
  if (!code) return false;
  const entry = (LANGUAGE_BY_CODE as Record<string, { rtl?: boolean } | undefined>)[code];
  return entry?.rtl ?? false;
}

export function isContentLocale(value: string | null | undefined): value is ContentLocale {
  return Boolean(value && (CONTENT_LANGUAGE_CODES as readonly string[]).includes(value));
}

/** The bot speaks every writing language, so it reuses this list. */
export const BOT_LANGUAGES = CONTENT_LANGUAGES;
export type BotLocale = ContentLocale;
export const BOT_LOCALES = CONTENT_LANGUAGES.map((l) => l.code) as BotLocale[];

/**
 * The five shelves the catalogue is organised under. A group is a browsing
 * aid only — a story is filed under categories, never groups.
 */
export const CATEGORY_GROUPS = [
  { slug: 'romance-relationships', label: 'रोमांस और रिश्ते', english: 'Romance & Relationships' },
  { slug: 'thriller-crime', label: 'थ्रिलर, मिस्ट्री और क्राइम', english: 'Thriller, Mystery & Crime' },
  { slug: 'horror-fantasy', label: 'हॉरर और फैंटेसी', english: 'Horror, Fantasy & Sci-Fi' },
  { slug: 'action-drama', label: 'एक्शन, एडवेंचर और ड्रामा', english: 'Action, Adventure & Drama' },
  { slug: 'formats', label: 'कविता, लघु कथाएँ और अन्य विधाएँ', english: 'Formats & Special Genres' },
] as const;

export type CategoryGroupSlug = (typeof CATEGORY_GROUPS)[number]['slug'];
export const CATEGORY_GROUP_SLUGS = CATEGORY_GROUPS.map((group) => group.slug) as CategoryGroupSlug[];

/**
 * The catalogue as shipped. The server owns the live list (`Category` table,
 * seeded from here), so an admin can add, rename or switch one off without a
 * release; this copy is the fallback when the catalogue call fails.
 *
 * The slugs are the published vocabulary: renaming one orphans every story
 * already filed under it (`categoryLabel()` falls back to the raw slug for
 * those), so a rename edits the label and leaves the slug alone.
 */
export const CATEGORIES = [
  // Romance & Relationships
  { slug: 'romance', group: 'romance-relationships', label: 'रोमांस / प्रेम', english: 'Romance' },
  { slug: 'mafia-romance', group: 'romance-relationships', label: 'माफ़िया रोमांस', english: 'Mafia Romance' },
  { slug: 'ceo-romance', group: 'romance-relationships', label: 'CEO रोमांस', english: 'CEO Romance' },
  { slug: 'contract-marriage', group: 'romance-relationships', label: 'कॉन्ट्रैक्ट मैरिज', english: 'Contract Marriage' },
  { slug: 'crime-love-story', group: 'romance-relationships', label: 'क्राइम बेस्ड लव स्टोरी', english: 'Crime-Based Love Story' },
  { slug: 'family-drama', group: 'romance-relationships', label: 'फैमिली ड्रामा / पारिवारिक', english: 'Family Drama' },
  { slug: 'emotional', group: 'romance-relationships', label: 'भावनात्मक', english: 'Emotional' },
  { slug: 'young-adult', group: 'romance-relationships', label: 'यंग एडल्ट', english: 'Young Adult' },

  // Thriller, Mystery & Crime
  { slug: 'thriller', group: 'thriller-crime', label: 'सस्पेंस / थ्रिलर', english: 'Suspense / Thriller' },
  { slug: 'crime', group: 'thriller-crime', label: 'क्राइम / आपराधिक', english: 'Crime' },
  { slug: 'murder-mystery', group: 'thriller-crime', label: 'मर्डर मिस्ट्री', english: 'Murder Mystery' },
  { slug: 'detective', group: 'thriller-crime', label: 'जासूसी', english: 'Detective / Mystery' },
  { slug: 'cyber-crime', group: 'thriller-crime', label: 'साइबर क्राइम', english: 'Cyber Crime' },

  // Horror, Fantasy & Sci-Fi
  { slug: 'horror', group: 'horror-fantasy', label: 'हॉरर', english: 'Horror' },
  { slug: 'female-horror', group: 'horror-fantasy', label: 'फीमेल बेस्ड हॉरर', english: 'Female-Based Horror' },
  { slug: 'fantasy', group: 'horror-fantasy', label: 'फैंटेसी', english: 'Fantasy' },
  { slug: 'sci-fi', group: 'horror-fantasy', label: 'साइंस फिक्शन', english: 'Science Fiction' },
  { slug: 'mythology', group: 'horror-fantasy', label: 'पौराणिक', english: 'Mythological' },
  { slug: 'spiritual', group: 'horror-fantasy', label: 'आध्यात्मिक', english: 'Spiritual' },

  // Action, Adventure & Drama
  { slug: 'action-thriller', group: 'action-drama', label: 'एक्शन और रोमांच', english: 'Action' },
  { slug: 'travel', group: 'action-drama', label: 'एडवेंचर / पर्यटन', english: 'Adventure / Travel' },
  { slug: 'drama', group: 'action-drama', label: 'ड्रामा / नाटक', english: 'Drama' },
  { slug: 'historical', group: 'action-drama', label: 'ऐतिहासिक', english: 'Historical' },
  { slug: 'political', group: 'action-drama', label: 'राजनैतिक', english: 'Political' },
  { slug: 'social', group: 'action-drama', label: 'सामाजिक', english: 'Social' },
  { slug: 'desh', group: 'action-drama', label: 'देश', english: 'Nation' },
  { slug: 'satire', group: 'action-drama', label: 'हास्य-व्यंग्य', english: 'Comedy / Satire' },
  { slug: 'entertainment', group: 'action-drama', label: 'मनोरंजन', english: 'Entertainment' },

  // Formats & Special Genres
  { slug: 'novel', group: 'formats', label: 'उपन्यास', english: 'Novel' },
  { slug: 'short-story', group: 'formats', label: 'लघुकथा / शॉर्ट स्टोरीज़', english: 'Short Stories' },
  { slug: 'poetry', group: 'formats', label: 'कविता / शायरी', english: 'Poetry' },
  { slug: 'web-series', group: 'formats', label: 'वेबसीरीज', english: 'Web Series' },
  { slug: 'series', group: 'formats', label: 'सीरीज लेखन', english: 'Series Writing' },
  { slug: 'radio-fiction', group: 'formats', label: 'रेडियो फिक्शन', english: 'Radio Fiction' },
  { slug: 'fan-fiction', group: 'formats', label: 'फैन फिक्शन', english: 'Fan Fiction' },
  { slug: 'translation', group: 'formats', label: 'अनुवाद', english: 'Translation' },
  { slug: 'life', group: 'formats', label: 'जीवन', english: 'Life' },
  { slug: 'memoir', group: 'formats', label: 'संस्मरण', english: 'Memoir' },
  { slug: 'diaspora', group: 'formats', label: 'प्रवासी साहित्य', english: 'Diaspora Literature' },
  { slug: 'feminist', group: 'formats', label: 'स्त्री-विमर्श', english: "Women's Discourse" },
  { slug: 'mens-special', group: 'formats', label: 'पुरुष विशेष', english: "Men's Special" },
  { slug: 'motivational', group: 'formats', label: 'प्रेरक', english: 'Motivational' },
  { slug: 'health-wellness', group: 'formats', label: 'स्वास्थ्य और कल्याण', english: 'Health & Wellness' },
  { slug: 'children', group: 'formats', label: 'बाल-साहित्य / किड्स', english: "Kids / Children's Literature" },
  { slug: 'qisso-kids', group: 'formats', label: 'Qisso किड्स', english: 'Qisso Kids' },
  { slug: 'events', group: 'formats', label: 'इवेंट्स और चैलेंजेस', english: 'Events & Challenges' },
] as const;

export type CategorySlug = (typeof CATEGORIES)[number]['slug'];
export const CATEGORY_SLUGS = CATEGORIES.map((c) => c.slug) as CategorySlug[];

/**
 * A story carries one to this many categories; the first is its shelf. The cap
 * keeps the shelf filter meaningful — everything beyond it is a tag, not a home.
 */
export const MAX_CATEGORIES_PER_STORY = 5;
/** Tags are a writer's own keywords, shown on the story page and searchable. */
export const MAX_TAGS_PER_STORY = 10;

/**
 * A reader's own shelves (PRD §27). The caps keep a list a shelf and not a
 * second catalogue; anything bigger belongs in a saved search.
 */
export const READING_LIST_LIMITS = {
  lists: 40,
  items: 200,
  nameChars: 60,
  descriptionChars: 200,
} as const;

export const ROLES = [
  'READER',
  'WRITER',
  'CREATOR',
  'MODERATOR',
  'FINANCE',
  'SUPPORT',
  'ADMIN',
  'SUPER_ADMIN',
] as const;
export type Role = (typeof ROLES)[number];

/** Every role that may open the admin panel; capabilities decide what it sees. */
export const ADMIN_ROLES = ['MODERATOR', 'FINANCE', 'SUPPORT', 'ADMIN', 'SUPER_ADMIN'] as const;

/**
 * Least-privilege map: which roles may use each admin capability. SUPER_ADMIN sits
 * above the map — it passes every check, including ROLES, which nobody else holds.
 */
export const ADMIN_CAPABILITIES = {
  MODERATION: ['MODERATOR', 'ADMIN', 'SUPER_ADMIN'],
  /** Reading an account: the user list, the profile and its reports. */
  USERS: ['SUPPORT', 'MODERATOR', 'ADMIN', 'SUPER_ADMIN'],
  /**
   * Personal data — email, phone, PAN — is a separate capability from reading an
   * account, because support needs the ticket and does not need the identity.
   */
  PII: ['ADMIN', 'SUPER_ADMIN'],
  CONTENT: ['MODERATOR', 'ADMIN', 'SUPER_ADMIN'],
  FINANCE: ['FINANCE', 'ADMIN', 'SUPER_ADMIN'],
  SUPPORT: ['SUPPORT', 'MODERATOR', 'FINANCE', 'ADMIN', 'SUPER_ADMIN'],
  /**
   * The platform board (§36) is a numbers view: revenue is in it, so finance
   * needs it, and content and reader counts are harmless for a moderator.
   */
  ANALYTICS: ['FINANCE', 'MODERATOR', 'ADMIN', 'SUPER_ADMIN'],
  AUDIT: ['MODERATOR', 'FINANCE', 'ADMIN', 'SUPER_ADMIN'],
  SYSTEM: ['ADMIN', 'SUPER_ADMIN'],
  /** Handing out roles and changing platform configuration. */
  ROLES: ['SUPER_ADMIN'],
} as const;
export type AdminCapability = keyof typeof ADMIN_CAPABILITIES;

/* --------------------------------------------------- reports and complaints §34 */

/** Everything a reader can flag. Each one has its own preview and takedown rule. */
export const REPORT_TARGETS = ['STORY', 'CHAPTER', 'COMMENT', 'POST', 'USER', 'GROUP', 'MESSAGE'] as const;
export type ReportTarget = (typeof REPORT_TARGETS)[number];

/**
 * Report categories are a fixed vocabulary, not free text: the queue is sorted and
 * counted by them, and a typo in a category would silently create a new bucket.
 */
export const REPORT_REASONS = [
  'COPYRIGHT',
  'PLAGIARISM',
  'ABUSE',
  'HARASSMENT',
  'THREATS',
  'HATE_SPEECH',
  'SPAM',
  'ADULT',
  'SELF_HARM',
  'MISINFORMATION',
  'IMPERSONATION',
  'FRAUD',
  'ILLEGAL',
  'OTHER',
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

/**
 * Not every category fits every surface: a copyright claim against a chat message
 * is not a thing, and impersonation only means something on a profile.
 */
export const REPORT_REASONS_BY_TARGET: Record<ReportTarget, readonly ReportReason[]> = {
  STORY: [
    'COPYRIGHT',
    'PLAGIARISM',
    'ABUSE',
    'THREATS',
    'HATE_SPEECH',
    'ADULT',
    'SPAM',
    'MISINFORMATION',
    'ILLEGAL',
    'OTHER',
  ],
  CHAPTER: [
    'COPYRIGHT',
    'PLAGIARISM',
    'ABUSE',
    'THREATS',
    'HATE_SPEECH',
    'ADULT',
    'SPAM',
    'MISINFORMATION',
    'ILLEGAL',
    'OTHER',
  ],
  COMMENT: ['ABUSE', 'HARASSMENT', 'THREATS', 'HATE_SPEECH', 'SPAM', 'ADULT', 'SELF_HARM', 'ILLEGAL', 'OTHER'],
  POST: [
    'ABUSE',
    'HARASSMENT',
    'THREATS',
    'HATE_SPEECH',
    'SPAM',
    'ADULT',
    'SELF_HARM',
    'MISINFORMATION',
    'FRAUD',
    'ILLEGAL',
    'OTHER',
  ],
  USER: [
    'ABUSE',
    'HARASSMENT',
    'THREATS',
    'HATE_SPEECH',
    'SPAM',
    'IMPERSONATION',
    'FRAUD',
    'ILLEGAL',
    'OTHER',
  ],
  GROUP: ['ABUSE', 'THREATS', 'HATE_SPEECH', 'SPAM', 'ADULT', 'FRAUD', 'ILLEGAL', 'OTHER'],
  MESSAGE: [
    'ABUSE',
    'HARASSMENT',
    'THREATS',
    'HATE_SPEECH',
    'SPAM',
    'ADULT',
    'SELF_HARM',
    'FRAUD',
    'ILLEGAL',
    'OTHER',
  ],
};

/**
 * PRD §45 lists the categories the platform must act on. These are the ones a
 * reviewer cannot leave sitting: a threat or an illegal-content claim is handled
 * before anything else in the queue.
 */
export const URGENT_REPORT_REASONS: readonly ReportReason[] = ['THREATS', 'ILLEGAL', 'SELF_HARM'];

/** A closed report keeps its row: resolved and rejected are both records, not deletions. */
export const REPORT_STATUSES = ['OPEN', 'IN_REVIEW', 'RESOLVED', 'REJECTED'] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

/** The two statuses that mean "no longer in the queue". */
export const REPORT_CLOSED_STATUSES: readonly ReportStatus[] = ['RESOLVED', 'REJECTED'];

export const REPORT_LIMITS = {
  detailsMax: 2000,
  /** One reader can hold this many open reports; beyond it they wait for a review. */
  openReportsPerUser: 20,
  /** A burst guard: the same reader cannot file more than this in an hour. */
  reportsPerHour: 30,
} as const;

/**
 * Suspension and ban share one column pair: a dated block lifts itself, an
 * undated one has to be lifted by hand. Expiry is checked on read so no sweep job
 * is needed for the status to be honest.
 */
export type AdminUserStatus = 'ACTIVE' | 'SUSPENDED' | 'BANNED' | 'DELETED';

export function userStatus(user: {
  banned: boolean;
  bannedUntil?: Date | string | null;
  deletedAt?: Date | string | null;
}): AdminUserStatus {
  if (user.deletedAt) return 'DELETED';
  if (!user.banned) return 'ACTIVE';
  if (!user.bannedUntil) return 'BANNED';
  const until = typeof user.bannedUntil === 'string' ? new Date(user.bannedUntil) : user.bannedUntil;
  return until.getTime() > Date.now() ? 'SUSPENDED' : 'ACTIVE';
}

export function isSuperAdmin(role: string | null | undefined): boolean {
  return role === 'SUPER_ADMIN';
}

/** True when this role may use that capability; the server enforces the same map. */
export function canAdmin(role: string | null | undefined, capability: AdminCapability): boolean {
  if (!role) return false;
  if (isSuperAdmin(role)) return true;
  return (ADMIN_CAPABILITIES[capability] as readonly string[]).includes(role);
}

/**
 * One place for "may this role do X": SUPER_ADMIN holds every permission, everyone
 * else has to be named. Use this instead of comparing `role === 'ADMIN'` by hand.
 */
export function hasRole(role: string | null | undefined, allowed: readonly string[]): boolean {
  if (!role) return false;
  return isSuperAdmin(role) || allowed.includes(role);
}

/** Anyone who may open the admin panel: the staff roles plus SUPER_ADMIN. */
export function isStaff(role: string | null | undefined): boolean {
  if (!role) return false;
  return isSuperAdmin(role) || (ADMIN_ROLES as readonly string[]).includes(role);
}

/**
 * A story's publication state (PRD §11). `DRAFT` is the author's private copy;
 * the four middle values are readable states a writer controls; `UNDER_REVIEW`
 * and `REMOVED` hide the story from readers and belong to staff.
 */
export const STORY_STATUS = [
  'DRAFT',
  'ONGOING',
  'COMPLETED',
  'ON_HOLD',
  'DISCONTINUED',
  'UNDER_REVIEW',
  'REMOVED',
] as const;
export type StoryStatus = (typeof STORY_STATUS)[number];

/** Statuses a reader may open and see in every listing and shelf. */
export const STORY_READABLE_STATUS = [
  'ONGOING',
  'COMPLETED',
  'ON_HOLD',
  'DISCONTINUED',
] as const;
export type StoryReadableStatus = (typeof STORY_READABLE_STATUS)[number];

/** What an author may set from the editor; review and removal stay with staff. */
export const STORY_WRITER_STATUS = STORY_READABLE_STATUS;

export function isStoryReadable(status: string): boolean {
  return (STORY_READABLE_STATUS as readonly string[]).includes(status);
}

/** Statuses that mean "the writer is still working", used for the follow signal. */
export const STORY_IN_PROGRESS_STATUS = ['ONGOING', 'ON_HOLD'] as const;

export const CHAPTER_STATUS = ['DRAFT', 'PUBLISHED'] as const;
export type ChapterStatus = (typeof CHAPTER_STATUS)[number];

/**
 * The wallet ledger's whole vocabulary (PRD §15). Every coin movement is one row
 * of one of these kinds; the API rejects anything else, so a typo at a call site
 * cannot invent a new movement that admin filters and labels would not know.
 */
export const COIN_TX_TYPES = [
  'PURCHASE',
  'UNLOCK',
  'GIFT',
  'PROMO_BONUS',
  'REFUND',
  'ADMIN_ADJUSTMENT',
  'PAYOUT',
] as const;
export type CoinTxType = (typeof COIN_TX_TYPES)[number];

/**
 * Declared expiry policy: coins stay in the wallet until they are spent. Nothing
 * expires, so the ledger carries no expiry rows. The wallet screen states this
 * rather than leaving the reader to guess.
 */
export const COIN_EXPIRY_POLICY = { expires: false, months: 0 } as const;

/** Coin packs. Prices are in paise so no floating point ever touches money. */
export const COIN_PACKS = [
  { id: 'pack-50', coins: 50, priceInPaise: 4900, label: '50 कॉइन' },
  { id: 'pack-120', coins: 120, priceInPaise: 9900, label: '120 कॉइन' },
  { id: 'pack-300', coins: 300, priceInPaise: 19900, label: '300 कॉइन' },
  { id: 'pack-700', coins: 700, priceInPaise: 39900, label: '700 कॉइन' },
] as const;

/**
 * Store product ids for digital goods. Google Play and the App Store require
 * in-app billing for coins and memberships, so each pack has one product id that
 * both stores are configured with. The server re-derives it and refuses a
 * purchase whose verified product does not match the pack being bought.
 */
export const STORE_PRODUCT_PREFIX = 'qisso';

export function storeProductId(packId: string): string {
  if (packId.startsWith('membership:')) {
    return `${STORE_PRODUCT_PREFIX}.membership.${packId.slice('membership:'.length).toLowerCase()}`;
  }
  return `${STORE_PRODUCT_PREFIX}.${packId.replace(/^pack-/, 'coins.')}`;
}

/** Which store a build must use; the web keeps the normal gateway. */
export const STORE_PLATFORMS = ['android', 'ios'] as const;
export type StorePlatform = (typeof STORE_PLATFORMS)[number];

/**
 * Payment rails (PRD §16). A checkout is routed by the country it bills in and
 * the platform it runs on: the native apps must sell digital goods through the
 * store, India goes to Razorpay for UPI, and the rest of the world uses the
 * international provider an operator configures.
 */
export const PAYMENT_PROVIDERS = ['razorpay', 'stripe', 'paddle', 'store'] as const;
export type PaymentProvider = (typeof PAYMENT_PROVIDERS)[number];

/** Countries Razorpay serves with the full Indian method set. */
export const RAZORPAY_COUNTRIES = ['IN'] as const;

export const PAYMENT_METHODS = ['UPI', 'CARD', 'NETBANKING', 'WALLET', 'STORE'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** CREATED → PENDING → PAID, or → FAILED; PAID → REFUNDING → REFUNDED. */
export const PAYMENT_ORDER_STATUS = [
  'CREATED',
  'PENDING',
  'PAID',
  'FAILED',
  'REFUNDING',
  'REFUNDED',
  'CONSUMED',
] as const;
export type PaymentOrderStatus = (typeof PAYMENT_ORDER_STATUS)[number];

export const REFUND_REQUEST_STATUS = ['NONE', 'REQUESTED', 'APPROVED', 'REJECTED'] as const;
export type RefundRequestStatus = (typeof REFUND_REQUEST_STATUS)[number];

/** How long after payment a buyer may raise a refund request. */
export const REFUND_REQUEST_WINDOW_DAYS = 7;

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

/** Ad formats the Ad Manager can schedule. */
/**
 * The home dashboard, in the order the app draws it. The reader can switch any
 * of these off, so the id — not the position — is what the server stores.
 */
export const HOME_SECTIONS = [
  'featured',
  'continueReading',
  'recommended',
  'trending',
  'newChapters',
  'recentlyPublished',
  'premium',
  'popularWriters',
  'recommendedAuthors',
  'communityPosts',
  'popularCategories',
  'languageSelection',
] as const;

export type HomeSectionId = (typeof HOME_SECTIONS)[number];

/** Sections a reader may not switch off: the dashboard would lose its spine. */
export const HOME_SECTIONS_ALWAYS_ON: readonly HomeSectionId[] = ['featured'];

/** What the reader can filter the home screen by, alongside sections. */
export const HOME_INTERESTS = CATEGORIES.map((category) => category.slug);

export const AD_FORMATS = ['banner', 'native', 'interstitial', 'rewarded', 'app_open', 'sponsored'] as const;
export type AdFormat = (typeof AD_FORMATS)[number];

/** Ad networks. Approval, eligibility and SDK support stay external to Qisso. */
export const AD_NETWORKS = ['adsense', 'admob', 'meta'] as const;
export type AdNetworkKey = (typeof AD_NETWORKS)[number];

/**
 * Every place an ad can be mounted. Private chat, voice/video calls and Meera's
 * answers are deliberately absent: the PRD forbids ads there, so there is no
 * slot to switch on.
 */
export const AD_PLACEMENTS = [
  'home-feed',
  'explore',
  'category',
  'story-details',
  'chapter-end',
  'rewarded',
  'app-open',
] as const;
export type AdPlacement = (typeof AD_PLACEMENTS)[number];

/** Which formats each placement may run, and how often by default. */
export const AD_PLACEMENT_META: Record<
  AdPlacement,
  { formats: AdFormat[]; everyN: number | null }
> = {
  'home-feed': { formats: ['native', 'banner'], everyN: 6 },
  explore: { formats: ['native', 'banner'], everyN: 6 },
  category: { formats: ['native', 'banner'], everyN: 8 },
  'story-details': { formats: ['banner', 'native'], everyN: null },
  'chapter-end': { formats: ['banner', 'native'], everyN: 1 },
  rewarded: { formats: ['rewarded'], everyN: null },
  'app-open': { formats: ['app_open'], everyN: null },
};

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

/** PUBLIC profiles are open; PRIVATE ones hide their shelf behind a follow request. */
export const PROFILE_VISIBILITY = ['PUBLIC', 'PRIVATE'] as const;
export type ProfileVisibility = (typeof PROFILE_VISIBILITY)[number];

/** Handles: 3–24 characters, letters, digits, dot and underscore, no leading digit. */
export const USERNAME_PATTERN = /^[a-z][a-z0-9._]{2,23}$/;

export const KYC = {
  panFormat: /^[A-Z]{5}[0-9]{4}[A-Z]$/,
  /** Failed attempts before the account is locked out of KYC for a while. */
  maxAttempts: 5,
  attemptWindowMs: 24 * 60 * 60 * 1000,
} as const;

/** Split a coin amount into the author's and the platform's share. */
export function splitCoins(
  grossCoins: number,
  shareBps: number = ECONOMY.authorShareBps,
): { authorCoins: number; platformCoins: number } {
  const safe = Math.max(0, Math.trunc(grossCoins));
  const authorCoins = Math.floor((safe * shareBps) / 10_000);
  return { authorCoins, platformCoins: safe - authorCoins };
}

/** Earnings lifecycle (PRD §17): only APPROVED money can be withdrawn. */
export const EARNING_STATUSES = ['PENDING', 'APPROVED', 'PAID'] as const;
export type EarningStatus = (typeof EARNING_STATUSES)[number];

/**
 * Commercial terms the platform starts with (PRD §17.1). Admin edits these;
 * every split reads the stored row, never these numbers.
 */
export const REVENUE_DEFAULTS = {
  premiumShareBps: 7000,
  giftShareBps: 7000,
  adShareBps: 6000,
  /** Gateway charge incl. GST, taken off the gross before the split. */
  gatewayFeeBps: 236,
  holdDays: 7,
  minPayoutCoins: 100,
} as const;

/**
 * The one split calculation both sides of the product use: the gateway charge
 * comes off the top, the rest is shared at `shareBps`. Integers throughout, so
 * no paisa is invented or lost — the writer's rounding remainder stays with the
 * platform and is visible in the numbers the writer is shown.
 */
export function revenueSplit(
  grossCoins: number,
  terms: { shareBps: number; gatewayFeeBps?: number },
): {
  grossCoins: number;
  gatewayFeeCoins: number;
  distributableCoins: number;
  authorCoins: number;
  platformCoins: number;
} {
  const gross = Math.max(0, Math.trunc(grossCoins));
  const gatewayFeeCoins = Math.floor((gross * Math.max(0, terms.gatewayFeeBps ?? 0)) / 10_000);
  const distributableCoins = gross - gatewayFeeCoins;
  const authorCoins = Math.floor((distributableCoins * Math.max(0, terms.shareBps)) / 10_000);
  return {
    grossCoins: gross,
    gatewayFeeCoins,
    distributableCoins,
    authorCoins,
    platformCoins: distributableCoins - authorCoins,
  };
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

/**
 * Reading surface (PRD §12). The reader owns its own type, spacing and paper;
 * the app theme stays where it is, so a dark app does not force a dark page.
 */
export const READER = {
  fontMin: 15,
  fontMax: 30,
  fontStep: 1,
  /** Multipliers of the font size; three is enough to feel a difference. */
  lineHeights: [1.6, 1.85, 2.1] as const,
  alignments: ['left', 'justify'] as const,
  backgrounds: ['paper', 'cream', 'sepia', 'grey', 'night'] as const,
} as const;

export type ReaderLineHeight = (typeof READER.lineHeights)[number];
export type ReaderAlign = (typeof READER.alignments)[number];
export type ReaderBackground = (typeof READER.backgrounds)[number];

/**
 * What a reader may take with them (PRD §12). Offline copies and text copying
 * both follow this: a locked or premium chapter never leaves the app, and the
 * copy limit keeps a whole chapter from being pasted elsewhere in one go.
 */
export const READER_POLICY = {
  offline: {
    enabled: true,
    maxChapters: 30,
    maxAgeDays: 30,
    /** An unlocked premium chapter may be kept; a locked one never is. */
    premiumAllowed: true,
  },
  copy: {
    freeChapters: true,
    premiumChapters: false,
    /** Characters the reader may copy in one selection. */
    maxChars: 600,
  },
} as const;

/** One reader, one opinion per chapter, changeable at any time. */
/**
 * What a writer may do to a chapter (PRD §13.2). SCHEDULED waits for its
 * publishAt; staff-only states are not in this list.
 */
export const CHAPTER_WRITER_STATUS = ['DRAFT', 'SCHEDULED', 'PUBLISHED'] as const;
export type ChapterWriterStatus = (typeof CHAPTER_WRITER_STATUS)[number];

export const CHAPTER_FEEDBACK_KINDS = ['LOVED', 'CONFUSED', 'TYPO'] as const;
export type ChapterFeedbackKind = (typeof CHAPTER_FEEDBACK_KINDS)[number];

/**
 * The notification centre (§26). One category per PRD line, so the settings
 * screen can switch each one off without the inbox growing a knob per event.
 */
export const NOTIFICATION_CATEGORIES = [
  'follow',
  'like',
  'comment',
  'reply',
  'message',
  'chapter',
  'story',
  'premium',
  'payment',
  'payout',
  'subscription',
  'system',
  'announcement',
] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

export const NOTIFICATION_TYPES = [
  'FOLLOW',
  'STORY_LIKE',
  'POST_LIKE',
  'STORY_COMMENT',
  'POST_COMMENT',
  'COMMENT_REPLY',
  'MESSAGE',
  'CALL',
  'NEW_CHAPTER',
  'STORY_UPDATE',
  'PREMIUM_UNLOCK',
  'PAYMENT',
  'PAYOUT',
  'MEMBERSHIP',
  'SYSTEM',
  'ADMIN_ANNOUNCEMENT',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** Which switch in the settings screen owns each event. */
export const NOTIFICATION_TYPE_CATEGORY: Record<NotificationType, NotificationCategory> = {
  FOLLOW: 'follow',
  STORY_LIKE: 'like',
  POST_LIKE: 'like',
  STORY_COMMENT: 'comment',
  POST_COMMENT: 'comment',
  COMMENT_REPLY: 'reply',
  MESSAGE: 'message',
  CALL: 'message',
  NEW_CHAPTER: 'chapter',
  STORY_UPDATE: 'story',
  PREMIUM_UNLOCK: 'premium',
  PAYMENT: 'payment',
  PAYOUT: 'payout',
  MEMBERSHIP: 'subscription',
  SYSTEM: 'system',
  ADMIN_ANNOUNCEMENT: 'announcement',
};

export function notificationCategory(type: string): NotificationCategory {
  return NOTIFICATION_TYPE_CATEGORY[type as NotificationType] ?? 'system';
}

/** Channels a reader can switch off per category, plus the master switches. */
export type NotificationChannel = 'inApp' | 'push';

/** The five collections a global search can answer from (PRD §28). */
export const SEARCH_TYPES = ['story', 'writer', 'user', 'category', 'tag'] as const;
export type SearchType = (typeof SEARCH_TYPES)[number];

/**
 * One ranking weight per signal. Admins tune these from the panel; the values
 * below are the starting point a fresh install boots with.
 */
export const DEFAULT_SEARCH_RANKING = {
  title: 100,
  description: 15,
  tags: 30,
  author: 20,
  popularity: 12,
  recency: 8,
  completion: 4,
} as const;

export type SearchRankingWeights = { [K in keyof typeof DEFAULT_SEARCH_RANKING]: number };

export const SEARCH_LIMITS = {
  /** A longer query is a paste, not a search. */
  queryChars: 120,
  /** Per-group rows in the global search response. */
  groupSize: 5,
  /** Per-type page size on a typed search. */
  pageSize: 20,
  suggestions: 8,
  history: 20,
  /** Synonyms per term; a runaway expansion would slow every search down. */
  expansionTerms: 8,
  synonyms: 500,
  /** Trending looks back this far and drops terms that never returned a result. */
  trendingDays: 7,
  trendingTerms: 10,
} as const;

/** Windows the trending endpoint accepts, in days. */
export const SEARCH_TRENDING_WINDOWS = { day: 1, week: 7, month: 30 } as const;
export type SearchTrendingWindow = keyof typeof SEARCH_TRENDING_WINDOWS;

/**
 * PRD §55 reader dashboard sections, in the order the screen draws them. The id
 * doubles as the response key, so a client can ask for a subset with
 * `GET /me/dashboard?sections=wallet,coins` and a slow section never blocks the
 * rest of the screen.
 */
export const READER_DASHBOARD_SECTIONS = [
  'continueReading',
  'library',
  'favorites',
  'history',
  'purchasedChapters',
  'wallet',
  'coins',
  'subscription',
  'notifications',
  'followingWriters',
  'recommendedStories',
] as const;

export type ReaderDashboardSectionKey = (typeof READER_DASHBOARD_SECTIONS)[number];

/** How many rows each section hands a first paint; the full list has its own screen. */
export const READER_DASHBOARD_LIMITS = {
  continueReading: 6,
  library: 6,
  favorites: 6,
  history: 5,
  purchasedChapters: 5,
  coins: 5,
  notifications: 5,
  followingWriters: 6,
  recommendedStories: 8,
} as const;

/**
 * PRD §29 recommendation rails, in the order the screen draws them. The id is
 * what the admin rule row stores, so a rail switched off disappears server-side
 * rather than being hidden by each client.
 */
export const RECOMMENDATION_RAILS = [
  'forYou',
  'fromHistory',
  'favoriteCategories',
  'preferredLanguages',
  'trending',
  'newWriters',
] as const;

export type RecommendationRailId = (typeof RECOMMENDATION_RAILS)[number];

/** Why a story was recommended. The client turns each into one short line. */
export const RECOMMENDATION_REASONS = [
  'HISTORY',
  'CATEGORY',
  'LANGUAGE',
  'TRENDING',
  'NEW_WRITER',
  'POPULAR',
] as const;

export type RecommendationReason = (typeof RECOMMENDATION_REASONS)[number];

/**
 * What the admin can tune (PRD §29). Weights are 0-100 so a moderator can reason
 * about them without knowing the internal score scale; 0 switches a signal off.
 */
export const DEFAULT_RECOMMENDATION_RULES = {
  historyWeight: 30,
  categoryWeight: 25,
  languageWeight: 15,
  trendingWeight: 20,
  newWriterBoost: 25,
  /** A writer stays "new" for this many days after their first publication. */
  newWriterDays: 30,
  /** Share of each rail reserved for low-exposure stories, so discovery is not starved. */
  explorationPercent: 20,
  /** Hard cap per author per rail; the shelf stays a shelf, not a bibliography. */
  maxPerAuthor: 2,
  /** 0-100: how hard a repeated shelf is discounted inside one rail. */
  diversityPercent: 50,
  /** Reads inside this window are what "trending" means here. */
  trendingWindowDays: 14,
} as const;

export type RecommendationRuleValues = {
  -readonly [K in keyof typeof DEFAULT_RECOMMENDATION_RULES]: number;
};

export const RECOMMENDATION_LIMITS = {
  railSize: 10,
  /** Pool loaded before ranking; bigger only costs a slower response. */
  candidates: 240,
  /** How many recent reads shape the taste profile. */
  historyWindow: 60,
  insightsDays: 30,
} as const;

/* ------------------------------------------------------- platform analytics §36 */

/**
 * The board opens on a range, not a single number: 30 days is the default because
 * a week hides the weekly rhythm and a quarter makes the chart unreadable.
 */
export const ANALYTICS_RANGE_PRESETS = [7, 30, 90, 365] as const;
export type AnalyticsRangePreset = (typeof ANALYTICS_RANGE_PRESETS)[number];

/**
 * §56: the window the admin board reports "new"/"active" numbers over. The
 * lifetime totals ignore it, so widening the window never rewrites history.
 */
export const ADMIN_OVERVIEW_DAYS = { default: 30, max: 365 } as const;

export const ANALYTICS_LIMITS = {
  defaultDays: 30,
  /** Two years: past that the daily series is too long to draw in one card. */
  maxDays: 730,
  /** Rows kept in the "popular" tables; the rest is long tail. */
  topCategories: 10,
  topLanguages: 12,
  topLocales: 6,
  /** A single heartbeat can claim at most this many seconds of reading. */
  maxSecondsPerBeat: 600,
} as const;

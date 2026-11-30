import { DEFAULT_LOCALE, type NotificationCategory } from './constants.js';
import { t, type StringKey } from './i18n.js';
import type { NotificationView } from './types.js';

/**
 * The API answers every failure with `{ error: { code, message } }`. The code is
 * the contract; `message` is a developer fallback that nobody should read on a
 * screen, because the reader may be in any of the twelve languages.
 */
export const ERROR_KEYS: Record<string, StringKey> = {
  unauthorized: 'errSignInAgain',
  bad_credentials: 'errBadCredentials',
  account_deleted: 'errAccountDeleted',
  forbidden: 'errNotAllowed',
  not_found: 'errNotFound',
  validation_failed: 'errCheckFields',
  rate_limited: 'errTooManyTries',
  email_taken: 'errEmailTaken',
  totp_enabled: 'errTotpOn',
  totp_not_enabled: 'errTotpOff',
  totp_not_setup: 'errTotpNotSetup',
  self_follow: 'errSelfFollow',
  self_gift: 'errSelfGift',
  self_thread: 'errSelfThread',
  self_role_change: 'errSelfRole',
  unsupported_target: 'errCantHide',
  invalid_pan: 'errPanFormat',
  pan_in_use: 'errPanInUse',
  kyc_verified: 'errKycDone',
  insufficient_earnings: 'errNoEarnings',
  payout_too_small: 'errPayoutSmall',
  utr_required: 'errUtrRequired',
  already_paid: 'errAlreadyPaid',
  negative_balance: 'errNegativeBalance',
  already_refunded: 'errAlreadyRefunded',
  not_refundable: 'errNotRefundable',
  refund_in_progress: 'errRefundRunning',
  refund_state_changed: 'errRefundState',
  refund_failed: 'errRefundFailed',
  db_busy: 'errLedgerBusy',
  story_not_found: 'errStoryNotFound',
  same_language: 'errSameLanguage',
  no_chapters: 'errNoChapters',
  chapter_not_public: 'errChapterNotPublic',
  chapter_is_free: 'errChapterFree',
  ad_unlock_disabled: 'errAdUnlockOff',
  insufficient_coins: 'errNoCoins',
  unlock_conflict: 'errUnlockRetry',
  gift_required: 'errPickSticker',
  gift_too_large: 'giftLimit',
  unknown_gift: 'errUnknownSticker',
  image_too_large: 'errCoverTooLarge',
  unsupported_image: 'errImageType',
  unsupported_media: 'errMediaType',
  media_too_large: 'errMediaTooLarge',
  unknown_plan: 'errUnknownPlan',
  order_mismatch: 'errOrderPlan',
  payment_pending: 'errNotPaid',
  signature_mismatch: 'errSignature',
  amount_mismatch: 'errAmount',
  membership_required: 'errRoomNeedsMembership',
  messages_closed: 'errMessagesClosed',
  followers_only: 'errFollowersOnly',
};

interface Coded {
  code?: unknown;
  error?: { code?: unknown };
}

/** The line a reader sees for a failed call, in their own language. */
export function errorText(locale: string | undefined, error: unknown): string {
  const coded: Coded = error && typeof error === 'object' ? (error as Coded) : {};
  const code = coded.code ?? coded.error?.code;
  const key = typeof code === 'string' ? ERROR_KEYS[code] : undefined;
  return key ? t(locale, key) : t(locale, 'error');
}

const DEVANAGARI = /[\u0900-\u097F]/;

/** True when the reader's own script is the one the text is written in. */
function sameScript(locale: string | undefined, text: string): boolean {
  return DEVANAGARI.test(text) && (locale ?? DEFAULT_LOCALE) !== 'en';
}

/**
 * Server copy that reaches a screen without a code — a snackbar relayed from the
 * API, a notification written before keys existed — is Hindi only. Passing it
 * through would hand an English reader Devanagari, so those fall back.
 */
export function localizedOr(
  locale: string | undefined,
  text: string | null | undefined,
  fallback: StringKey,
): string {
  if (!text) return t(locale, fallback);
  return DEVANAGARI.test(text) && !sameScript(locale, text) ? t(locale, fallback) : text;
}

/**
 * A notification, in the reader's language. Rows written after the keys landed
 * carry `titleKey`; broadcasts are free text an admin typed, and older rows keep
 * only the Hindi rendering, so those two fall back.
 */
export function notificationTitle(locale: string | undefined, row: NotificationView): string {
  if (!row.titleKey) return localizedOr(locale, row.title, 'notificationFallbackTitle');
  return t(locale, row.titleKey as StringKey, row.params ?? undefined);
}

/** The settings screen label for one switch, in the reader's language. */
export const NOTIFICATION_CATEGORY_KEYS: Record<NotificationCategory, StringKey> = {
  follow: 'notifCategoryFollow',
  like: 'notifCategoryLike',
  comment: 'notifCategoryComment',
  reply: 'notifCategoryReply',
  message: 'notifCategoryMessage',
  chapter: 'notifCategoryChapter',
  story: 'notifCategoryStory',
  premium: 'notifCategoryPremium',
  payment: 'notifCategoryPayment',
  payout: 'notifCategoryPayout',
  subscription: 'notifCategorySubscription',
  system: 'notifCategorySystem',
  announcement: 'notifCategoryAnnouncement',
};

export function notificationCategoryLabel(
  locale: string | undefined,
  category: NotificationCategory,
): string {
  return t(locale, NOTIFICATION_CATEGORY_KEYS[category]);
}

export function notificationBody(locale: string | undefined, row: NotificationView): string | null {
  if (row.bodyKey) return t(locale, row.bodyKey as StringKey, row.bodyParams ?? undefined);
  if (row.body && (!DEVANAGARI.test(row.body) || sameScript(locale, row.body))) return row.body;
  return null;
}

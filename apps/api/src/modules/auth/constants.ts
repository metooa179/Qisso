/** Lifetimes for the one-time codes auth issues; /me reads them when it reports link expiry. */
export const DEMO_OTP = '123456';
export const OTP_TTL_MS = 5 * 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;
export const VERIFY_TTL_MS = 24 * 60 * 60 * 1000;
export const RESET_TTL_MS = 30 * 60 * 1000;

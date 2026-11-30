export type PushProvider = 'FCM' | 'APNS' | 'WEBPUSH' | 'EXPO';

/** One registered device, already resolved to the row that owns it. */
export interface PushTarget {
  id: string;
  userId: string;
  token: string;
  platform: string;
  p256dh?: string | null;
  auth?: string | null;
}

export interface PushMessage {
  title: string;
  body: string;
  data?: Record<string, unknown>;
  category?: string;
  notificationId?: string;
  /** Where the tap should land, when the platform can carry it. */
  url?: string;
}

export interface PushOutcome {
  ok: boolean;
  statusCode?: number;
  error?: string;
  /** The provider says this device is gone; the token must be deleted. */
  invalid?: boolean;
  /** Worth another attempt later (5xx, throttling, network). */
  retryable?: boolean;
}

export interface PushSender {
  readonly name: PushProvider;
  /** False when credentials are missing, so the caller can skip cleanly. */
  configured(): boolean;
  send(target: PushTarget, message: PushMessage): Promise<PushOutcome>;
}

const INVALID_TOKENS = [
  'UNREGISTERED',
  'NOT_FOUND',
  'INVALID_ARGUMENT',
  'BadDeviceToken',
  'Unregistered',
  'DeviceTokenNotForTopic',
  'ExpiredToken',
];

/** Provider error strings that mean "delete this token", not "try again". */
export function looksInvalid(text: string | undefined): boolean {
  if (!text) return false;
  return INVALID_TOKENS.some((needle) => text.includes(needle));
}

export function describeError(error: unknown): string {
  if (error instanceof Error) return error.message.slice(0, 500);
  return String(error).slice(0, 500);
}

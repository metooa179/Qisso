import 'dotenv/config';

function env(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (value === undefined) throw new Error(`Missing required environment variable ${name}`);
  return value;
}

/** Blank and whitespace-only values count as "not configured". */
function optional(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

function flag(name: string, fallback: boolean): boolean {
  const value = process.env[name]?.trim().toLowerCase();
  if (value === undefined || value === '') return fallback;
  return value === 'true' || value === '1' || value === 'yes';
}

const nodeEnv = process.env.NODE_ENV ?? 'development';
const isProduction = nodeEnv === 'production';
const isTest = nodeEnv === 'test';

/**
 * Development defaults keep `npm run dev` zero-config. Production refuses to boot
 * with the placeholder secrets so a misconfigured deploy fails loudly, not silently.
 */
function secret(name: string, devDefault: string): string {
  const value = process.env[name];
  if (value && value.length >= 16) return value;
  if (isProduction) throw new Error(`${name} must be set to at least 16 characters in production`);
  return devDefault;
}

const databaseUrl = env('DATABASE_URL', 'file:./dev.db');

export const config = {
  nodeEnv,
  isProduction,
  isTest,
  /** Postgres behaves differently from SQLite in a few places (case-insensitive search). */
  isPostgres: /^postgres(ql)?:/.test(databaseUrl),
  port: Number(process.env.PORT ?? 4000),
  host: process.env.HOST ?? '0.0.0.0',
  corsOrigin: process.env.CORS_ORIGIN ?? '*',
  /** Base URL used in mail links (verify, reset) and OAuth redirects. */
  appUrl: process.env.APP_URL ?? 'http://localhost:12000',
  jwtSecret: secret('JWT_SECRET', 'dev-only-jwt-secret-change-me'),
  jwtTtlSeconds: Number(process.env.JWT_TTL_SECONDS ?? 60 * 60 * 24 * 30),
  /**
   * Refresh tokens rotate on every use and outlive a single access token; after
   * this many days the device has to sign in again.
   */
  refreshTtlDays: Number(process.env.REFRESH_TTL_DAYS ?? 60),
  /** 32-byte key, hex or any 32+ char string; hashed to exactly 32 bytes below. */
  dataKey: secret('DATA_ENCRYPTION_KEY', 'dev-only-data-key-change-me-32chars'),
  panPepper: secret('PAN_HASH_PEPPER', 'dev-only-pan-pepper-change-me'),
  razorpay: {
    keyId: process.env.RAZORPAY_KEY_ID ?? 'rzp_test_dev',
    keySecret: process.env.RAZORPAY_KEY_SECRET ?? 'rzp_test_secret_dev',
    webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET ?? 'rzp_webhook_secret_dev',
  },
  /** Enables /payments/dev-capture so the coin flow can be tested without Razorpay. */
  allowDevPayments: flag('ALLOW_DEV_PAYMENTS', false) || isTest,
  /** Demo social/OTP shortcuts. Never on in production. */
  allowDemoAuth: !isProduction && flag('ALLOW_DEMO_AUTH', !isTest),
  /**
   * Echo the raw exception text in 500s. Off by default even outside production:
   * a staging box with NODE_ENV unset would otherwise hand Prisma queries, table
   * names and file paths to whoever can reach it.
   */
  exposeErrorDetails: !isProduction && flag('EXPOSE_ERROR_DETAILS', false),
  adminEmails: (process.env.ADMIN_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean),
  /**
   * Bootstraps the role nobody can hand out over the API: the first Super Admin
   * registers with one of these addresses and is promoted on sign-up.
   */
  superAdminEmails: (process.env.SUPER_ADMIN_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean),
  /**
   * Simulated KYC verifier. Production always goes to manual review, and even in
   * development this only skips the queue when explicitly asked.
   */
  kycAutoVerify: !isProduction && flag('KYC_AUTO_VERIFY', false),
  oauth: {
    google: {
      clientId: optional('GOOGLE_CLIENT_ID'),
      clientSecret: optional('GOOGLE_CLIENT_SECRET'),
      redirectUri: optional('GOOGLE_REDIRECT_URI'),
    },
    facebook: {
      appId: optional('FACEBOOK_APP_ID'),
      appSecret: optional('FACEBOOK_APP_SECRET'),
      redirectUri: optional('FACEBOOK_REDIRECT_URI'),
    },
    /**
     * Sign in with Apple. `clientId` is the Services ID on the web and the app's
     * bundle ID on iOS; the client secret is a short-lived ES256 JWT the server
     * signs with the .p8 key, which is why the key never leaves this process.
     */
    apple: {
      clientId: optional('APPLE_SIGNIN_CLIENT_ID') ?? optional('APPLE_BUNDLE_ID'),
      teamId: optional('APPLE_TEAM_ID'),
      keyId: optional('APPLE_SIGNIN_KEY_ID') ?? optional('APPLE_KEY_ID'),
      privateKey: optional('APPLE_SIGNIN_PRIVATE_KEY') ?? optional('APPLE_PRIVATE_KEY'),
      redirectUri: optional('APPLE_SIGNIN_REDIRECT_URI'),
    },
  },
  sms: {
    provider: (optional('SMS_PROVIDER') ?? 'none').toLowerCase() as 'msg91' | 'twilio' | 'none',
    msg91: {
      authKey: optional('MSG91_AUTH_KEY'),
      senderId: optional('MSG91_SENDER_ID'),
      templateId: optional('MSG91_TEMPLATE_ID'),
    },
    twilio: {
      accountSid: optional('TWILIO_ACCOUNT_SID'),
      authToken: optional('TWILIO_AUTH_TOKEN'),
      from: optional('TWILIO_FROM'),
    },
  },
  mail: {
    provider: (optional('MAIL_PROVIDER') ?? 'log').toLowerCase() as 'resend' | 'log',
    resendApiKey: optional('RESEND_API_KEY'),
    from: optional('MAIL_FROM') ?? 'Qisso <no-reply@qisso.app>',
  },
  payouts: {
    /** RazorpayX is the rail that actually moves money to a bank account. */
    razorpayx: {
      keyId: optional('RAZORPAYX_KEY_ID') ?? optional('RAZORPAY_KEY_ID') ?? 'rzp_test_dev',
      keySecret:
        optional('RAZORPAYX_KEY_SECRET') ?? optional('RAZORPAY_KEY_SECRET') ?? 'rzp_test_secret_dev',
      accountNumber: optional('RAZORPAYX_ACCOUNT_NUMBER'),
    },
    tds: {
      section: '194J',
      /** 10% on professional fees, withheld once the year crosses the limit. */
      rate: Number(process.env.TDS_RATE ?? 0.1),
      thresholdPaise: Number(process.env.TDS_THRESHOLD_PAISE ?? 3_000_000),
      enabled: flag('TDS_ENABLED', true),
    },
  },
  push: {
    expoAccessToken: optional('EXPO_ACCESS_TOKEN'),
  },
  /**
   * In-app purchases. Google Play and the App Store both require their own
   * billing for digital goods, so the native apps sell coins and memberships
   * here and the server verifies the receipt before crediting anything.
   */
  /**
   * International checkouts (PRD §16). India always goes to Razorpay; every
   * other country uses this provider when its credentials exist, and falls back
   * to Razorpay when they do not. Prices stay in INR, so no FX rate is invented
   * here — a provider that bills in another currency sets it on the order.
   */
  payments: {
    internationalProvider: (optional('PAYMENT_INTL_PROVIDER') ?? 'stripe').toLowerCase() as
      | 'razorpay'
      | 'stripe'
      | 'paddle',
    stripeSecret: optional('STRIPE_SECRET_KEY'),
    paddleApiKey: optional('PADDLE_API_KEY'),
  },
  storeBilling: {
    enabled: flag('STORE_BILLING_ENABLED', false),
    play: {
      packageName: optional('PLAY_PACKAGE_NAME'),
      /** Inline service-account JSON, or a path to the downloaded key file. */
      serviceAccount: optional('PLAY_SERVICE_ACCOUNT_JSON'),
    },
    apple: {
      bundleId: optional('APPLE_BUNDLE_ID'),
      issuerId: optional('APPLE_ISSUER_ID'),
      keyId: optional('APPLE_KEY_ID'),
      /** .p8 contents; literal \n escapes are unescaped where it is used. */
      privateKey: optional('APPLE_PRIVATE_KEY'),
      environment: (optional('APPLE_STORE_ENVIRONMENT') ?? 'production').toLowerCase() as
        | 'production'
        | 'sandbox',
    },
  },
  /**
   * Voice and video calls. Media is peer to peer (DTLS-SRTP); this server only
   * relays the offer/answer and ICE candidates, so it never sees a frame.
   */
  calls: {
    enabled: flag('CALLS_ENABLED', true),
    /** How long a phone rings before the call is recorded as missed. */
    ringSeconds: Number(process.env.CALL_RING_SECONDS ?? 45),
    /** Hard cap so an abandoned tab cannot hold a session open all night. */
    maxMinutes: Number(process.env.CALL_MAX_MINUTES ?? 120),
    /** Unanswered rings one account may send the same person in an hour. */
    spamWindowMinutes: Number(process.env.CALL_SPAM_WINDOW_MINUTES ?? 60),
    spamMaxUnanswered: Number(process.env.CALL_SPAM_MAX_UNANSWERED ?? 5),
    /** Public STUN by default; add TURN for readers behind strict NATs. */
    iceServers: (process.env.CALL_ICE_SERVERS ??
      'stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302')
      .split(',')
      .map((url) => url.trim())
      .filter(Boolean)
      .map((urls) => ({ urls })),
    turn: {
      urls: optional('TURN_URLS'),
      username: optional('TURN_USERNAME'),
      credential: optional('TURN_CREDENTIAL'),
    },
  },
  moderation: {
    /** New stories wait for an admin before they go live. */
    requireReview: flag('MODERATION_REQUIRE_REVIEW', false),
  },
  translate: {
    provider: (optional('TRANSLATE_PROVIDER') ?? 'none').toLowerCase() as
      | 'bhashini'
      | 'google'
      | 'none',
    bhashini: {
      userId: optional('BHASHINI_USER_ID'),
      apiKey: optional('BHASHINI_API_KEY'),
      pipelineId: optional('BHASHINI_PIPELINE_ID'),
    },
    googleApiKey: optional('GOOGLE_TRANSLATE_API_KEY'),
  },
  observability: {
    sentryDsn: optional('SENTRY_DSN'),
    alertWebhookUrl: optional('ALERT_WEBHOOK_URL'),
  },
  /** Media root. Point it at a mounted volume (or an S3 sync target) in production. */
  uploadsDir: optional('UPLOADS_DIR'),
  logLevel: process.env.LOG_LEVEL ?? (isTest ? 'silent' : 'info'),
  databaseUrl,
};

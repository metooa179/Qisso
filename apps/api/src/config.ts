import 'dotenv/config';
import { readFileSync } from 'node:fs';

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

/**
 * PRD §43 "secrets in environment variables or a secret manager". A secret manager
 * usually hands the value over as a file mount, so `NAME_FILE` is read before
 * `NAME` and the deployment can choose either without a code change.
 */
export function secretFromFile(name: string): string | undefined {
  const path = process.env[`${name}_FILE`]?.trim();
  if (!path) return undefined;
  try {
    const value = readFileSync(path, 'utf8').trim();
    return value || undefined;
  } catch {
    throw new Error(`${name}_FILE points at ${path}, which cannot be read`);
  }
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
  const value = secretFromFile(name) ?? process.env[name];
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
  corsOrigin: secretFromFile('CORS_ORIGIN') ?? process.env.CORS_ORIGIN ?? '*',
  security: {
    /**
     * PRD §43 "HTTPS mandatory". On by default in production; a redirect on reads
     * and a refusal on writes is the behaviour `lib/security.ts` implements.
     */
    forceHttps: flag('FORCE_HTTPS', isProduction),
    /**
     * PRD §43 "Admin MFA available" — available is not enough for accounts that
     * can move money, so staff are required to enrol when this is on.
     */
    requireAdminMfa: flag('REQUIRE_ADMIN_MFA', isProduction),
    /** Origins allowed to make state-changing calls; '*' keeps the dev setup open. */
    allowedOrigins: (secretFromFile('CORS_ORIGIN') ?? process.env.CORS_ORIGIN ?? '*')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
    /**
     * PRD §43 "malware scanning can be provided". `none` accepts files that pass
     * the signature check; `http` posts the bytes to a scanner (ClamAV REST,
     * VirusTotal proxy, a sidecar) and refuses on a positive verdict.
     *
     * The default is `none` on purpose: a scanner URL that nobody filled in would
     * otherwise reject every upload, which is a worse failure than the one it is
     * meant to prevent. Turn it on by setting MALWARE_SCANNER=http and the URL.
     */
    malwareScanner: {
      driver: (process.env.MALWARE_SCANNER ?? 'none') as 'none' | 'http',
      url: secretFromFile('MALWARE_SCANNER_URL') ?? optional('MALWARE_SCANNER_URL'),
      token: secretFromFile('MALWARE_SCANNER_TOKEN') ?? optional('MALWARE_SCANNER_TOKEN'),
      timeoutMs: Number(process.env.MALWARE_SCANNER_TIMEOUT_MS ?? 5000),
    },
  },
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
    keyId: secretFromFile('RAZORPAY_KEY_ID') ?? process.env.RAZORPAY_KEY_ID ?? 'rzp_test_dev',
    keySecret: secret('RAZORPAY_KEY_SECRET', 'rzp_test_secret_dev'),
    /**
     * The webhook secret is what proves a payment event came from Razorpay. A
     * placeholder here in production would let anyone who reads this file mint a
     * "payment captured" event, so production refuses to boot without it.
     */
    webhookSecret: secret('RAZORPAY_WEBHOOK_SECRET', 'rzp_webhook_secret_dev'),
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
  /**
   * PRD §28. With no URL the in-database ranker answers every query, which is
   * the default and needs no extra service. Point OPENSEARCH_URL at a cluster
   * and the story half of search is answered there instead, falling back to the
   * database whenever the cluster is slow, down or misconfigured.
   */
  search: {
    openSearchUrl: optional('OPENSEARCH_URL'),
    openSearchIndex: optional('OPENSEARCH_INDEX') ?? 'qisso-stories',
    openSearchUsername: optional('OPENSEARCH_USERNAME'),
    openSearchPassword: optional('OPENSEARCH_PASSWORD'),
    /** A search that waits longer than this is answered from the database. */
    openSearchTimeoutMs: Number(process.env.OPENSEARCH_TIMEOUT_MS ?? 1500),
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
  /**
   * PRD §42. Each platform has its own rail: FCM for Android, APNs for iOS, VAPID
   * Web Push for browsers, and Expo as the relay for devices that registered an
   * Expo token. A provider with no credentials is simply not offered, so a
   * half-configured deployment fails closed instead of silently dropping pushes.
   */
  push: {
    expoAccessToken: optional('EXPO_ACCESS_TOKEN'),
    fcm: {
      projectId: optional('FCM_PROJECT_ID'),
      serviceAccountJson: optional('FCM_SERVICE_ACCOUNT_JSON'),
      endpoint: optional('FCM_ENDPOINT') ?? 'https://fcm.googleapis.com',
      tokenUrl: optional('FCM_TOKEN_URL') ?? 'https://oauth2.googleapis.com/token',
    },
    apns: {
      keyId: optional('APNS_KEY_ID'),
      teamId: optional('APNS_TEAM_ID'),
      bundleId: optional('APNS_BUNDLE_ID'),
      privateKey: optional('APNS_PRIVATE_KEY')?.replace(/\\n/g, '\n'),
      endpoint: optional('APNS_ENDPOINT') ?? 'https://api.push.apple.com',
    },
    web: {
      publicKey: optional('VAPID_PUBLIC_KEY'),
      privateKey: optional('VAPID_PRIVATE_KEY'),
      subject: optional('VAPID_SUBJECT') ?? 'mailto:support@qisso.app',
      /** Seconds a browser may hold a message for an offline device. */
      ttl: Number(process.env.WEB_PUSH_TTL ?? 3600),
    },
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
  /**
   * PRD §31: a rewarded ad earns a chapter only when the ad network says the ad
   * ran. AdMob posts a signed server-side verification (SSV) callback; the
   * signature is the proof, `custom_data` is the claim, and one network
   * transaction grants once. `required` is on in production, so a client that
   * only claims to have watched an ad gets nothing there.
   */
  ads: {
    ssv: {
      required: flag('ADMOB_SSV_REQUIRED', isProduction),
      /** Google publishes the verifier keys; a deployment can mirror them. */
      keysUrl: optional('ADMOB_SSV_KEYS_URL'),
      /** How long a claim waits for its callback before it stops being usable. */
      claimTtlSeconds: Number(process.env.ADMOB_SSV_CLAIM_TTL ?? 900),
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
    /**
     * PRD §37.4: a collector that accepts newline-delimited JSON (Vector, Loki's
     * push API, Logtail, Datadog's HTTP intake). Unset means stdout only, which is
     * what a container runtime's own log driver already collects.
     */
    logShipUrl: optional('LOG_SHIP_URL'),
    logShipToken: optional('LOG_SHIP_TOKEN'),
    /** Bearer token for /metrics; unset leaves the endpoint open to the network. */
    metricsToken: optional('METRICS_TOKEN'),
    /**
     * PRD §46: anything slower than this is logged and counted. 0 disables the
     * check for a test run that would otherwise drown in warnings.
     */
    slowRequestMs: Number(process.env.SLOW_REQUEST_MS ?? (isTest ? 0 : 1000)),
  },
  /**
   * PRD §37.3: Redis carries the shared cache and the realtime fan-out, so two API
   * nodes deliver an event to a socket held by either of them. Unset keeps both in
   * process memory, which is correct for a single node and needs no extra service.
   */
  redis: {
    url: optional('REDIS_URL'),
    keyPrefix: optional('REDIS_KEY_PREFIX') ?? 'qisso:',
    /** Default cache lifetime; callers may ask for less, never for more. */
    ttlSeconds: Number(process.env.REDIS_TTL_SECONDS ?? 60),
  },
  /**
   * PRD §37.3: media lives in S3-compatible object storage in production and on a
   * mounted volume otherwise. S3_BUCKET alone is enough to switch drivers.
   */
  storage: {
    driver: (optional('STORAGE_DRIVER') ?? (optional('S3_BUCKET') ? 's3' : 'disk')).toLowerCase() as
      | 'disk'
      | 's3',
    bucket: optional('S3_BUCKET'),
    region: optional('S3_REGION') ?? 'auto',
    endpoint: optional('S3_ENDPOINT'),
    accessKeyId: optional('S3_ACCESS_KEY_ID'),
    secretAccessKey: optional('S3_SECRET_ACCESS_KEY'),
    /** CDN origin in front of the bucket; when set, media URLs point straight at it. */
    publicUrl: optional('S3_PUBLIC_URL'),
    /** MinIO and most self-hosted gateways need path-style addressing. */
    forcePathStyle: flag('S3_FORCE_PATH_STYLE', true),
  },
  /**
   * PRD §37.2: background work runs through a durable queue instead of timers, so
   * a restart or a second node never runs a sweep twice.
   */
  jobs: {
    pollMs: Number(process.env.JOBS_POLL_MS ?? 15_000),
    /** Run the worker inside the API process; false means `npm run worker`. */
    inline: flag('JOBS_INLINE', true),
    batch: Number(process.env.JOBS_BATCH ?? 5),
    maxAttempts: Number(process.env.JOBS_MAX_ATTEMPTS ?? 5),
    /** A claim older than this is assumed dead and handed back to the queue. */
    leaseMs: Number(process.env.JOBS_LEASE_MS ?? 5 * 60 * 1000),
  },
  /** Media root. Point it at a mounted volume (or an S3 sync target) in production. */
  uploadsDir: optional('UPLOADS_DIR'),
  logLevel: process.env.LOG_LEVEL ?? (isTest ? 'silent' : 'info'),
  databaseUrl,
};

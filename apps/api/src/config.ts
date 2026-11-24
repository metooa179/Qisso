import 'dotenv/config';

function env(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (value === undefined) throw new Error(`Missing required environment variable ${name}`);
  return value;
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

export const config = {
  nodeEnv,
  isProduction,
  isTest,
  port: Number(process.env.PORT ?? 4000),
  host: process.env.HOST ?? '0.0.0.0',
  corsOrigin: process.env.CORS_ORIGIN ?? '*',
  jwtSecret: secret('JWT_SECRET', 'dev-only-jwt-secret-change-me'),
  jwtTtlSeconds: Number(process.env.JWT_TTL_SECONDS ?? 60 * 60 * 24 * 30),
  /** 32-byte key, hex or any 32+ char string; hashed to exactly 32 bytes below. */
  dataKey: secret('DATA_ENCRYPTION_KEY', 'dev-only-data-key-change-me-32chars'),
  panPepper: secret('PAN_HASH_PEPPER', 'dev-only-pan-pepper-change-me'),
  razorpay: {
    keyId: process.env.RAZORPAY_KEY_ID ?? 'rzp_test_dev',
    keySecret: process.env.RAZORPAY_KEY_SECRET ?? 'rzp_test_secret_dev',
    webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET ?? 'rzp_webhook_secret_dev',
  },
  /** Enables /payments/dev-capture so the coin flow can be tested without Razorpay. */
  allowDevPayments: process.env.ALLOW_DEV_PAYMENTS === 'true' || isTest,
  adminEmails: (process.env.ADMIN_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean),
  /** Simulated KYC verifier; a real Cashfree call replaces this. */
  kycAutoVerify: process.env.KYC_AUTO_VERIFY !== 'false',
  logLevel: process.env.LOG_LEVEL ?? (isTest ? 'silent' : 'info'),
  databaseUrl: env('DATABASE_URL', 'file:./dev.db'),
};

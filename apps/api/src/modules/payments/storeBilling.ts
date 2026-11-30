import { createSign, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { StorePlatform } from '@qisso/shared';
import { config } from '../../config.js';
import { badRequest, serviceUnavailable } from '../../lib/errors.js';

/**
 * A purchase the store says it charged for. `transactionId` is what the database
 * uses as the provider order id, so the same receipt can never credit twice.
 */
export interface VerifiedPurchase {
  platform: StorePlatform;
  productId: string;
  transactionId: string;
}

/** Everything that talks to Google or Apple, so tests can stand in for them. */
export interface StoreVerifier {
  verifyPlay(productId: string, purchaseToken: string): Promise<VerifiedPurchase>;
  /** Consumable coins must be consumed, or Play refuses to sell them again. */
  consumePlay(productId: string, purchaseToken: string): Promise<void>;
  verifyApple(transactionId: string): Promise<VerifiedPurchase>;
}

type FetchLike = typeof fetch;

const PLAY_SCOPE = 'https://www.googleapis.com/auth/androidpublisher';
const PLAY_API = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications';
const APPLE_API = 'https://api.storekit.itunes.apple.com';

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

/** Google wants an RS256 JWT signed by the service account, traded for a token. */
function googleAssertion(serviceAccount: ServiceAccount): string {
  const issuedAt = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: serviceAccount.private_key_id }));
  const claims = base64url(
    JSON.stringify({
      iss: serviceAccount.client_email,
      scope: PLAY_SCOPE,
      aud: serviceAccount.token_uri ?? 'https://oauth2.googleapis.com/token',
      iat: issuedAt,
      exp: issuedAt + 3600,
    }),
  );
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${claims}`);
  signer.end();
  return `${header}.${claims}.${signer.sign(serviceAccount.private_key, 'base64url')}`;
}

interface ServiceAccount {
  client_email: string;
  private_key: string;
  private_key_id?: string;
  token_uri?: string;
}

function loadServiceAccount(raw: string): ServiceAccount {
  const json = raw.trim().startsWith('{') ? raw : readFileSync(raw, 'utf8');
  const parsed = JSON.parse(json) as ServiceAccount;
  if (!parsed.client_email || !parsed.private_key) {
    throw new Error('Play service account JSON is missing client_email or private_key');
  }
  return parsed;
}

async function googleAccessToken(fetchImpl: FetchLike, account: ServiceAccount): Promise<string> {
  const response = await fetchImpl(account.token_uri ?? 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: googleAssertion(account),
    }).toString(),
  });
  if (!response.ok) {
    throw serviceUnavailable(
      'play_auth_failed',
      `Play rejected the service account credentials (${response.status})`,
    );
  }
  const body = (await response.json()) as { access_token?: string };
  if (!body.access_token) {
    throw serviceUnavailable('play_auth_failed', 'Play returned no access token');
  }
  return body.access_token;
}

interface PlayPurchase {
  purchaseState?: number;
  consumptionState?: number;
  orderId?: string;
  purchaseTimeMillis?: string;
  productId?: string;
}

/** Apple signs the transaction payload; only its claims matter to us. */
interface AppleTransactionPayload {
  bundleId?: string;
  productId?: string;
  transactionId?: string;
  originalTransactionId?: string;
  purchaseDate?: number;
  revocationDate?: number;
}

function decodeJwsPayload(jws: string): AppleTransactionPayload {
  const [, payload] = jws.split('.');
  if (!payload) throw badRequest('invalid_receipt', 'The App Store receipt is malformed');
  return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as AppleTransactionPayload;
}

/**
 * Builds the verifier. Production passes nothing and gets real HTTP calls; tests
 * pass a fetch stub, so every branch below still runs against real code.
 */
export function createStoreVerifier(fetchImpl: FetchLike = fetch): StoreVerifier {
  return {
    async verifyPlay(productId, purchaseToken) {
      const account = config.storeBilling.play.serviceAccount;
      const packageName = config.storeBilling.play.packageName;
      if (!account || !packageName) {
        throw serviceUnavailable(
          'store_not_configured',
          'Google Play billing is not configured on this server',
        );
      }
      const token = await googleAccessToken(fetchImpl, loadServiceAccount(account));
      const url = `${PLAY_API}/${encodeURIComponent(packageName)}/purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(purchaseToken)}`;
      const response = await fetchImpl(url, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (response.status === 404 || response.status === 400) {
        throw badRequest('purchase_not_found', 'Google Play has no such purchase');
      }
      if (!response.ok) {
        throw serviceUnavailable('play_verify_failed', `Play verification failed (${response.status})`);
      }
      const purchase = (await response.json()) as PlayPurchase;
      // 0 = purchased, 1 = cancelled, 2 = pending payment.
      if (purchase.purchaseState !== 0) {
        throw badRequest('purchase_not_completed', 'The Play purchase is not completed');
      }
      return {
        platform: 'android',
        productId: purchase.productId ?? productId,
        // A one-time product always carries a GPA order id; fall back to a hash of
        // the token so a missing field cannot make two purchases collide.
        transactionId:
          purchase.orderId ?? `play-${createHash('sha256').update(purchaseToken).digest('hex').slice(0, 32)}`,
      };
    },

    async consumePlay(productId, purchaseToken) {
      const account = config.storeBilling.play.serviceAccount;
      const packageName = config.storeBilling.play.packageName;
      if (!account || !packageName) return;
      const token = await googleAccessToken(fetchImpl, loadServiceAccount(account));
      const url = `${PLAY_API}/${encodeURIComponent(packageName)}/purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(purchaseToken)}:consume`;
      const response = await fetchImpl(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Length': '0' },
      });
      // A failed consume leaves the item unspent; the reader can retry and the
      // order id makes the second credit a no-op, so this is not fatal.
      if (!response.ok) return;
    },

    async verifyApple(transactionId) {
      const { bundleId, issuerId, keyId, privateKey, environment } = config.storeBilling.apple;
      if (!bundleId || !issuerId || !keyId || !privateKey) {
        throw serviceUnavailable(
          'store_not_configured',
          'App Store billing is not configured on this server',
        );
      }
      const issuedAt = Math.floor(Date.now() / 1000);
      const header = base64url(JSON.stringify({ alg: 'ES256', kid: keyId, typ: 'JWT' }));
      const claims = base64url(
        JSON.stringify({
          iss: issuerId,
          iat: issuedAt,
          exp: issuedAt + 300,
          aud: 'appstoreconnect-v1',
          bid: bundleId,
        }),
      );
      const signer = createSign('SHA256');
      signer.update(`${header}.${claims}`);
      signer.end();
      const signature = signer.sign(privateKey.replace(/\\n/g, '\n'), 'base64url');

      // Sandbox and production are different hosts; a TestFlight purchase is only
      // visible on the sandbox one, so the environment picks the base URL.
      const host = environment === 'sandbox' ? 'https://api.storekit-sandbox.itunes.apple.com' : APPLE_API;
      const response = await fetchImpl(
        `${host}/inApps/v1/transactions/${encodeURIComponent(transactionId)}`,
        { headers: { Authorization: `Bearer ${header}.${claims}.${signature}` } },
      );
      if (response.status === 404 || response.status === 400) {
        throw badRequest('purchase_not_found', 'The App Store has no such transaction');
      }
      if (!response.ok) {
        throw serviceUnavailable('apple_verify_failed', `App Store verification failed (${response.status})`);
      }
      const body = (await response.json()) as { signedTransactionInfo?: string };
      if (!body.signedTransactionInfo) {
        throw badRequest('invalid_receipt', 'The App Store receipt carries no transaction');
      }
      const payload = decodeJwsPayload(body.signedTransactionInfo);
      if (payload.bundleId && payload.bundleId !== bundleId) {
        throw badRequest('receipt_bundle_mismatch', 'This receipt belongs to another app');
      }
      if (payload.revocationDate) {
        throw badRequest('purchase_refunded', 'The App Store refunded this purchase');
      }
      return {
        platform: 'ios',
        productId: payload.productId ?? '',
        transactionId: payload.transactionId ?? transactionId,
      };
    },
  };
}

let activeVerifier: StoreVerifier = createStoreVerifier();

/** The verifier in use. Tests swap in a stand-in; production keeps the HTTP one. */
export function getStoreVerifier(): StoreVerifier {
  return activeVerifier;
}

/** Pass null to restore the real Google/Apple verifier. */
export function setStoreVerifier(verifier: StoreVerifier | null): void {
  activeVerifier = verifier ?? createStoreVerifier();
}

/** Why the store path is off for this platform, or null when it is ready. */
export function platformBlocker(platform: StorePlatform): string | null {
  if (!config.storeBilling.enabled) return 'store_billing_disabled';
  if (platform === 'android') {
    const { packageName, serviceAccount } = config.storeBilling.play;
    return packageName && serviceAccount ? null : 'play_not_configured';
  }
  const { bundleId, issuerId, keyId, privateKey } = config.storeBilling.apple;
  return bundleId && issuerId && keyId && privateKey ? null : 'apple_not_configured';
}

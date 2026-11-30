import { generateKeyPairSync } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { config } from '../src/config.js';
import { prisma } from '../src/lib/db.js';
import {
  createStoreVerifier,
  setStoreVerifier,
  type StoreVerifier,
  type VerifiedPurchase,
} from '../src/modules/payments/storeBilling.js';
import { makeApp, registerUser, resetDb, type TestUser } from './helpers.js';

let app: FastifyInstance;

const original = {
  enabled: config.storeBilling.enabled,
  play: { ...config.storeBilling.play },
  apple: { ...config.storeBilling.apple },
};

beforeAll(async () => {
  app = await makeApp();
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb();
  config.storeBilling.enabled = true;
  config.storeBilling.play = { packageName: 'app.qisso', serviceAccount: '{}' };
  config.storeBilling.apple = {
    bundleId: 'app.qisso',
    issuerId: 'issuer-1',
    keyId: 'key-1',
    privateKey: 'pem',
    environment: 'sandbox',
  };
});
afterEach(() => {
  setStoreVerifier(null);
  config.storeBilling.enabled = original.enabled;
  config.storeBilling.play = original.play;
  config.storeBilling.apple = original.apple;
});

/** Stands in for Google/Apple, but keeps the route's real logic under test. */
function fakeVerifier(overrides: Partial<StoreVerifier> = {}): StoreVerifier & {
  consumed: Array<{ productId: string; token: string }>;
} {
  const consumed: Array<{ productId: string; token: string }> = [];
  const verifier = {
    consumed,
    async verifyPlay(productId: string, token: string): Promise<VerifiedPurchase> {
      return { platform: 'android', productId, transactionId: `GPA.${token}` };
    },
    async consumePlay(productId: string, token: string) {
      consumed.push({ productId, token });
    },
    async verifyApple(transactionId: string): Promise<VerifiedPurchase> {
      return { platform: 'ios', productId: 'qisso.coins.50', transactionId };
    },
    ...overrides,
  };
  setStoreVerifier(verifier);
  return verifier;
}

function buy(user: TestUser, payload: Record<string, unknown>) {
  return app.inject({
    method: 'POST',
    url: '/payments/store/verify',
    headers: user.auth,
    payload,
  });
}

describe('store billing catalogue', () => {
  it('lists the store product id for every coin pack and membership plan', async () => {
    fakeVerifier();
    const response = await app.inject({ method: 'GET', url: '/payments/store?platform=android' });
    expect(response.statusCode).toBe(200);

    const body = response.json() as {
      enabled: boolean;
      products: Array<{ packId: string; productId: string }>;
    };
    expect(body.enabled).toBe(true);
    expect(body.products).toContainEqual(
      expect.objectContaining({ packId: 'pack-50', productId: 'qisso.coins.50' }),
    );
    expect(body.products).toContainEqual(
      expect.objectContaining({ packId: 'membership:GOLD', productId: 'qisso.membership.gold' }),
    );
  });

  it('says why the store path is off instead of pretending it works', async () => {
    config.storeBilling.enabled = false;
    const response = await app.inject({ method: 'GET', url: '/payments/store?platform=ios' });
    expect(response.json()).toMatchObject({ enabled: false, reason: 'store_billing_disabled' });
  });

  it('refuses a purchase while billing is switched off', async () => {
    config.storeBilling.enabled = false;
    const reader = await registerUser(app);
    const response = await buy(reader, {
      packId: 'pack-50',
      platform: 'android',
      productId: 'qisso.coins.50',
      token: 'tok-1',
    });
    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe('store_billing_disabled');
  });
});

describe('store purchase verification', () => {
  it('credits coins once and consumes the Play purchase', async () => {
    const verifier = fakeVerifier();
    const reader = await registerUser(app);

    const response = await buy(reader, {
      packId: 'pack-50',
      platform: 'android',
      productId: 'qisso.coins.50',
      token: 'tok-1',
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: 'credited', coins: 50 });
    expect(response.json().wallet.coinBalance).toBe(50);
    expect(verifier.consumed).toEqual([{ productId: 'qisso.coins.50', token: 'tok-1' }]);

    const order = await prisma.paymentOrder.findFirstOrThrow({ where: { userId: reader.id } });
    expect(order).toMatchObject({ provider: 'android', providerOrderId: 'GPA.tok-1', status: 'PAID' });
  });

  it('answers a replayed receipt with the first credit instead of paying twice', async () => {
    fakeVerifier();
    const reader = await registerUser(app);
    const payload = {
      packId: 'pack-50',
      platform: 'android' as const,
      productId: 'qisso.coins.50',
      token: 'tok-2',
    };

    const first = await buy(reader, payload);
    const second = await buy(reader, payload);

    expect(first.json().status).toBe('credited');
    expect(second.json()).toMatchObject({ status: 'already_paid', coins: 50 });
    expect(second.json().orderId).toBe(first.json().orderId);

    const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: reader.id } });
    expect(wallet.coinBalance).toBe(50);
  });

  it('refuses a receipt another account already spent', async () => {
    fakeVerifier();
    const first = await registerUser(app);
    const second = await registerUser(app);
    const payload = {
      packId: 'pack-50',
      platform: 'android' as const,
      productId: 'qisso.coins.50',
      token: 'tok-3',
    };

    await buy(first, payload);
    const stolen = await buy(second, payload);

    expect(stolen.statusCode).toBe(403);
    expect(stolen.json().error.code).toBe('receipt_reused');
  });

  it('rejects a product that does not belong to the pack being bought', async () => {
    fakeVerifier();
    const reader = await registerUser(app);
    const response = await buy(reader, {
      packId: 'pack-700',
      platform: 'android',
      productId: 'qisso.coins.50',
      token: 'tok-4',
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('product_mismatch');
  });

  it('rejects a pack that does not exist', async () => {
    fakeVerifier();
    const reader = await registerUser(app);
    const response = await buy(reader, {
      packId: 'pack-99999',
      platform: 'android',
      productId: 'qisso.coins.99999',
      token: 'tok-5',
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('unknown_pack');
  });

  it('activates a membership month bought through the store', async () => {
    fakeVerifier({
      async verifyApple(transactionId: string) {
        return { platform: 'ios', productId: 'qisso.membership.gold', transactionId };
      },
    });
    const reader = await registerUser(app);

    const response = await buy(reader, {
      packId: 'membership:GOLD',
      platform: 'ios',
      productId: 'qisso.membership.gold',
      token: '2000000123456789',
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().status).toBe('membership_activated');

    const membership = await prisma.membership.findFirstOrThrow({ where: { userId: reader.id } });
    expect(membership.tier).toBe('GOLD');
  });

  it('refuses when the store reports a different product than the client claimed', async () => {
    fakeVerifier({
      async verifyPlay(_productId: string, token: string) {
        return { platform: 'android', productId: 'qisso.coins.700', transactionId: `GPA.${token}` };
      },
    });
    const reader = await registerUser(app);

    const response = await buy(reader, {
      packId: 'pack-50',
      platform: 'android',
      productId: 'qisso.coins.50',
      token: 'tok-6',
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('product_mismatch');
  });
});

describe('Play and App Store verification calls', () => {
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });

  const serviceAccount = JSON.stringify({
    client_email: 'billing@app.qisso.iam.gserviceaccount.com',
    private_key: rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    private_key_id: 'kid-1',
    token_uri: 'https://oauth2.googleapis.com/token',
  });

  function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  it('signs in to Play, reads the purchase and reports the order id', async () => {
    config.storeBilling.play = { packageName: 'app.qisso', serviceAccount };
    const calls: string[] = [];
    const verifier = createStoreVerifier(async (input, init) => {
      const url = String(input);
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      if (url.includes('oauth2.googleapis.com')) return jsonResponse({ access_token: 'ya29.token' });
      return jsonResponse({ purchaseState: 0, orderId: 'GPA.1111-2222', productId: 'qisso.coins.50' });
    });

    const purchase = await verifier.verifyPlay('qisso.coins.50', 'token-abc');

    expect(purchase).toEqual({
      platform: 'android',
      productId: 'qisso.coins.50',
      transactionId: 'GPA.1111-2222',
    });
    expect(calls[0]).toBe('POST https://oauth2.googleapis.com/token');
    expect(calls[1]).toBe(
      'GET https://androidpublisher.googleapis.com/androidpublisher/v3/applications/app.qisso/purchases/products/qisso.coins.50/tokens/token-abc',
    );
  });

  it('refuses a Play purchase that is cancelled or still pending', async () => {
    config.storeBilling.play = { packageName: 'app.qisso', serviceAccount };
    const verifier = createStoreVerifier(async (input) =>
      String(input).includes('oauth2.googleapis.com')
        ? jsonResponse({ access_token: 'ya29.token' })
        : jsonResponse({ purchaseState: 1 }),
    );

    await expect(verifier.verifyPlay('qisso.coins.50', 'token-abc')).rejects.toMatchObject({
      code: 'purchase_not_completed',
    });
  });

  it('falls back to a token hash when Play sends no order id', async () => {
    config.storeBilling.play = { packageName: 'app.qisso', serviceAccount };
    const verifier = createStoreVerifier(async (input) =>
      String(input).includes('oauth2.googleapis.com')
        ? jsonResponse({ access_token: 'ya29.token' })
        : jsonResponse({ purchaseState: 0, productId: 'qisso.coins.50' }),
    );

    const purchase = await verifier.verifyPlay('qisso.coins.50', 'token-abc');
    expect(purchase.transactionId).toMatch(/^play-[0-9a-f]{32}$/);
  });

  it('reads an App Store transaction and rejects a refunded one', async () => {
    config.storeBilling.apple = {
      bundleId: 'app.qisso',
      issuerId: 'issuer-1',
      keyId: 'key-1',
      privateKey: ec.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      environment: 'sandbox',
    };
    const jws = (payload: Record<string, unknown>) =>
      [
        Buffer.from(JSON.stringify({ alg: 'ES256' })).toString('base64url'),
        Buffer.from(JSON.stringify(payload)).toString('base64url'),
        'signature',
      ].join('.');

    const verifier = createStoreVerifier(async (input) => {
      expect(String(input)).toBe(
        'https://api.storekit-sandbox.itunes.apple.com/inApps/v1/transactions/2000000123',
      );
      return jsonResponse({
        signedTransactionInfo: jws({
          bundleId: 'app.qisso',
          productId: 'qisso.coins.120',
          transactionId: '2000000123',
        }),
      });
    });

    await expect(verifier.verifyApple('2000000123')).resolves.toEqual({
      platform: 'ios',
      productId: 'qisso.coins.120',
      transactionId: '2000000123',
    });

    const refunded = createStoreVerifier(async () =>
      jsonResponse({
        signedTransactionInfo: jws({
          bundleId: 'app.qisso',
          productId: 'qisso.coins.120',
          transactionId: '2000000123',
          revocationDate: Date.now(),
        }),
      }),
    );
    await expect(refunded.verifyApple('2000000123')).rejects.toMatchObject({
      code: 'purchase_refunded',
    });
  });

  it('refuses an App Store receipt issued for another app', async () => {
    config.storeBilling.apple = {
      bundleId: 'app.qisso',
      issuerId: 'issuer-1',
      keyId: 'key-1',
      privateKey: ec.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      environment: 'production',
    };
    const jws = [
      Buffer.from(JSON.stringify({ alg: 'ES256' })).toString('base64url'),
      Buffer.from(JSON.stringify({ bundleId: 'com.other.app', productId: 'x' })).toString(
        'base64url',
      ),
      'signature',
    ].join('.');
    const verifier = createStoreVerifier(async () => jsonResponse({ signedTransactionInfo: jws }));

    await expect(verifier.verifyApple('2000000123')).rejects.toMatchObject({
      code: 'receipt_bundle_mismatch',
    });
  });

  it('says the store is not configured rather than guessing', async () => {
    config.storeBilling.play = { packageName: undefined, serviceAccount: undefined };
    const verifier = createStoreVerifier(async () => jsonResponse({}));

    await expect(verifier.verifyPlay('qisso.coins.50', 'token-abc')).rejects.toMatchObject({
      code: 'store_not_configured',
    });
  });
});

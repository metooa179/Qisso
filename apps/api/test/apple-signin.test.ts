import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateKeyPairSync, verify } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { config } from '../src/config.js';
import { appleClientSecret, decodeAppleIdToken } from '../src/modules/auth/oauth.js';
import { makeApp, resetDb } from './helpers.js';
import { prisma } from '../src/lib/db.js';

let app: FastifyInstance;

beforeAll(async () => {
  app = await makeApp();
  await resetDb();
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

const { privateKey, publicKey } = generateKeyPairSync('ec', {
  namedCurve: 'prime256v1',
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

const b64url = (value: Buffer | string) =>
  Buffer.from(value).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

describe('Sign in with Apple', () => {
  it('signs the client secret Apple expects with the team key', () => {
    const original = config.oauth.apple;
    config.oauth.apple = {
      clientId: 'app.qisso.signin',
      teamId: 'TEAM123456',
      keyId: 'KEY1234567',
      privateKey: privateKey as string,
      redirectUri: undefined,
    };

    try {
      const secret = appleClientSecret();
      const [header, payload, signature] = secret.split('.') as [string, string, string];

      expect(JSON.parse(Buffer.from(header, 'base64').toString())).toEqual({
        alg: 'ES256',
        kid: 'KEY1234567',
        typ: 'JWT',
      });
      const claims = JSON.parse(Buffer.from(payload, 'base64').toString()) as Record<string, unknown>;
      expect(claims.iss).toBe('TEAM123456');
      expect(claims.sub).toBe('app.qisso.signin');
      expect(claims.aud).toBe('https://appleid.apple.com');
      expect(Number(claims.exp) - Number(claims.iat)).toBe(300);

      const valid = verify(
        'sha256',
        Buffer.from(`${header}.${payload}`),
        { key: publicKey as string, dsaEncoding: 'ieee-p1363' },
        Buffer.from(signature.replace(/-/g, '+').replace(/_/g, '/'), 'base64'),
      );
      expect(valid).toBe(true);
    } finally {
      config.oauth.apple = original;
    }
  });

  it('reads the claims out of the identity token', () => {
    const idToken = [
      b64url(JSON.stringify({ alg: 'RS256' })),
      b64url(
        JSON.stringify({
          sub: '001234.apple-user',
          email: 'Reader@Privaterelay.AppleID.com',
          email_verified: 'true',
        }),
      ),
      'signature',
    ].join('.');
    expect(decodeAppleIdToken(idToken)).toMatchObject({
      sub: '001234.apple-user',
      email: 'Reader@Privaterelay.AppleID.com',
      email_verified: 'true',
    });
  });

  it('accepts apple as a provider and refuses to fake a sign-in', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/auth/social',
      payload: { provider: 'apple' },
    });
    // 403, not 400: the provider is known, the server simply has no demo shortcut.
    expect(response.statusCode).toBe(403);
  });
});

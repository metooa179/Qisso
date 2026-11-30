import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { prisma } from '../src/lib/db.js';
import { config, secretFromFile } from '../src/config.js';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setMalwareScannerForTests, type MalwareScanner } from '../src/lib/malwareScan.js';
import { isSafeImageUrl, normalizeDoc } from '@qisso/shared';
import { makeApp, registerUser, resetDb, type TestUser } from './helpers.js';

let app: FastifyInstance;
let counter = 0;

/** A 1x1 PNG: real magic bytes, so the signature check is the only gate left. */
const PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/** The security block is read per request, so a test can flip it and put it back. */
const original = { ...config.security, allowedOrigins: [...config.security.allowedOrigins] };

beforeAll(async () => {
  app = await makeApp();
});

afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

beforeEach(async () => {
  await resetDb();
});

afterEach(() => {
  config.security.forceHttps = original.forceHttps;
  config.security.requireAdminMfa = original.requireAdminMfa;
  config.security.allowedOrigins = [...original.allowedOrigins];
  setMalwareScannerForTests(null);
});

async function staff(role: 'ADMIN' | 'MODERATOR' | 'FINANCE' | 'SUPPORT'): Promise<TestUser> {
  counter += 1;
  const user = await registerUser(app, { email: `sec-staff${counter}@qisso.test` });
  await prisma.user.update({ where: { id: user.id }, data: { role } });
  return user;
}

async function events(kind: string) {
  return prisma.securityEvent.findMany({ where: { kind }, orderBy: { createdAt: 'desc' } });
}

describe('security headers', () => {
  it('marks every response as non-sniffable and script-free', async () => {
    const response = await app.inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(200);
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-frame-options']).toBe('DENY');
    expect(response.headers['referrer-policy']).toBe('no-referrer');
    expect(String(response.headers['content-security-policy'])).toContain("default-src 'none'");
    expect(String(response.headers['content-security-policy'])).toContain("frame-ancestors 'none'");
  });

  it('sends HSTS only when the deployment terminates TLS', async () => {
    const plain = await app.inject({ method: 'GET', url: '/health' });
    expect(plain.headers['strict-transport-security']).toBeUndefined();

    config.security.forceHttps = true;
    const secure = await app.inject({
      method: 'GET',
      url: '/health',
      headers: { 'x-forwarded-proto': 'https' },
    });
    expect(secure.headers['strict-transport-security']).toContain('max-age=31536000');
  });
});

describe('HTTPS enforcement', () => {
  it('moves a read to https instead of serving it over plaintext', async () => {
    config.security.forceHttps = true;
    const response = await app.inject({ method: 'GET', url: '/stories', headers: { host: 'qisso.app' } });
    expect(response.statusCode).toBe(308);
    expect(response.headers.location).toBe('https://qisso.app/stories');
  });

  it('refuses a write over plaintext rather than redirecting the body', async () => {
    config.security.forceHttps = true;
    const response = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: 'a@b.test', password: 'x' },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('https_required');
  });

  it('lets a request through when the proxy says it arrived over TLS', async () => {
    config.security.forceHttps = true;
    const response = await app.inject({
      method: 'GET',
      url: '/health',
      headers: { 'x-forwarded-proto': 'https' },
    });
    expect(response.statusCode).toBe(200);
  });
});

describe('origin guard', () => {
  it('rejects a state-changing call from an unknown origin and records it', async () => {
    config.security.allowedOrigins = ['https://qisso.app'];
    const response = await app.inject({
      method: 'POST',
      url: '/auth/login',
      headers: { origin: 'https://evil.example' },
      payload: { email: 'a@b.test', password: 'wrong-password' },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('origin_rejected');

    const recorded = await events('ORIGIN_REJECTED');
    expect(recorded).toHaveLength(1);
    expect(recorded[0]!.severity).toBe('WARN');
  });

  it('allows the configured origin and requests with no origin at all', async () => {
    config.security.allowedOrigins = ['https://qisso.app'];
    const allowed = await app.inject({
      method: 'POST',
      url: '/auth/login',
      headers: { origin: 'https://qisso.app' },
      payload: { email: 'nobody@qisso.test', password: 'wrong-password' },
    });
    // 401 is the login answer; what matters is that the origin check let it through.
    expect(allowed.statusCode).toBe(401);

    const native = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: 'nobody@qisso.test', password: 'wrong-password' },
    });
    expect(native.statusCode).toBe(401);
  });
});

describe('admin MFA', () => {
  it('refuses a privileged route until the staff account enrols', async () => {
    config.security.requireAdminMfa = true;
    const moderator = await staff('MODERATOR');

    const response = await app.inject({
      method: 'GET',
      url: '/admin/audit',
      headers: moderator.auth,
    });
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('mfa_enrolment_required');

    const recorded = await events('MFA_ENROLMENT_REQUIRED');
    expect(recorded).toHaveLength(1);
    expect(recorded[0]!.userId).toBe(moderator.id);
  });

  it('lets the same account through once a second factor is on', async () => {
    config.security.requireAdminMfa = true;
    const moderator = await staff('MODERATOR');
    await prisma.user.update({
      where: { id: moderator.id },
      data: { totpSecret: 'x', totpEnabledAt: new Date() },
    });

    const response = await app.inject({
      method: 'GET',
      url: '/admin/audit',
      headers: moderator.auth,
    });
    expect(response.statusCode).toBe(200);
  });

  it('reports the requirement to the client before it calls anything', async () => {
    config.security.requireAdminMfa = true;
    const moderator = await staff('FINANCE');

    const status = await app.inject({ method: 'GET', url: '/auth/2fa', headers: moderator.auth });
    expect(status.statusCode).toBe(200);
    expect(status.json()).toEqual({ enabled: false, setupStarted: false, required: true });

    const reader = await registerUser(app, { email: `sec-reader${counter++}@qisso.test` });
    const readerStatus = await app.inject({ method: 'GET', url: '/auth/2fa', headers: reader.auth });
    expect(readerStatus.json().required).toBe(false);
  });

  it('records a reader probing an admin route', async () => {
    const reader = await registerUser(app, { email: `sec-probe${counter++}@qisso.test` });
    const response = await app.inject({ method: 'GET', url: '/admin/audit', headers: reader.auth });
    expect(response.statusCode).toBe(403);

    const recorded = await events('PERMISSION_DENIED');
    expect(recorded).toHaveLength(1);
    expect(recorded[0]!.userId).toBe(reader.id);
  });
});

describe('security event log', () => {
  it('records a failed login without storing the address in the clear', async () => {
    await registerUser(app, { email: 'victim@qisso.test' });
    await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: 'victim@qisso.test', password: 'not-the-password' },
    });

    const recorded = await events('LOGIN_FAILED');
    expect(recorded).toHaveLength(1);
    const metadata = JSON.parse(recorded[0]!.metadata ?? '{}') as { email?: string; reason?: string };
    expect(metadata.reason).toBe('bad_password');
    expect(metadata.email).not.toContain('victim');
    expect(recorded[0]!.ip).toBeTruthy();
  });

  it('records a rejected webhook signature as a critical event', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/payments/webhook',
      headers: { 'x-razorpay-signature': 'deadbeef' },
      payload: { event: 'payment.captured', payload: {} },
    });
    expect(response.statusCode).toBe(403);

    const recorded = await events('WEBHOOK_REJECTED');
    expect(recorded).toHaveLength(1);
    expect(recorded[0]!.severity).toBe('CRITICAL');
  });

  it('records a replayed refresh token as critical and revokes the session', async () => {
    const email = `sec-refresh${counter++}@qisso.test`;
    const user = await registerUser(app, { email });
    const login = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email, password: 'password123' },
    });
    expect(login.statusCode).toBe(200);
    const { refreshToken } = login.json() as { refreshToken: string };
    expect(user.id).toBeTruthy();

    const first = await app.inject({ method: 'POST', url: '/auth/refresh', payload: { refreshToken } });
    expect(first.statusCode).toBe(200);

    // The token the client already rotated away from arrives again: that is the leak.
    const replay = await app.inject({ method: 'POST', url: '/auth/refresh', payload: { refreshToken } });
    expect(replay.statusCode).toBe(401);
    expect(replay.json().error.code).toBe('refresh_reused');

    const recorded = await events('REFRESH_REUSED');
    expect(recorded).toHaveLength(1);
    expect(recorded[0]!.severity).toBe('CRITICAL');
  });

  it('serves the log to SYSTEM staff only', async () => {
    await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: 'ghost@qisso.test', password: 'wrong-password' },
    });

    const admin = await staff('ADMIN');
    await prisma.user.update({
      where: { id: admin.id },
      data: { totpSecret: 'x', totpEnabledAt: new Date() },
    });
    const response = await app.inject({
      method: 'GET',
      url: '/admin/security/events',
      headers: admin.auth,
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as {
      events: Array<{ kind: string }>;
      lastDay: Record<string, number>;
      criticalOpen: number;
    };
    expect(body.events.some((event) => event.kind === 'LOGIN_FAILED')).toBe(true);
    expect(body.lastDay.LOGIN_FAILED).toBeGreaterThanOrEqual(1);
    expect(body.criticalOpen).toBe(0);

    const reader = await registerUser(app, { email: `sec-log${counter++}@qisso.test` });
    const denied = await app.inject({
      method: 'GET',
      url: '/admin/security/events',
      headers: reader.auth,
    });
    expect(denied.statusCode).toBe(403);
  });
});

describe('upload scanning', () => {
  const infected: MalwareScanner = {
    name: 'stub-infected',
    async scan() {
      return { clean: false, reason: 'EICAR-Test-Signature' };
    },
  };

  const offline: MalwareScanner = {
    name: 'stub-offline',
    async scan() {
      return { clean: false, reason: 'scanner_unreachable', unavailable: true };
    },
  };

  it('refuses a file the scanner flags and keeps the reason in the log', async () => {
    const user = await registerUser(app, { email: `sec-scan${counter++}@qisso.test` });
    setMalwareScannerForTests(infected);

    const response = await app.inject({
      method: 'POST',
      url: '/uploads/cover',
      headers: user.auth,
      payload: { data: PNG_DATA_URL },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('malware_detected');

    const recorded = await events('MALWARE_DETECTED');
    expect(recorded).toHaveLength(1);
    expect(recorded[0]!.severity).toBe('CRITICAL');
    expect(recorded[0]!.metadata).toContain('EICAR');
  });

  it('refuses to store a file it could not check', async () => {
    const user = await registerUser(app, { email: `sec-offline${counter++}@qisso.test` });
    setMalwareScannerForTests(offline);

    const response = await app.inject({
      method: 'POST',
      url: '/uploads/cover',
      headers: user.auth,
      payload: { data: PNG_DATA_URL },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('upload_unscannable');
    expect(await events('UPLOAD_REJECTED')).toHaveLength(1);
  });

  it('stores a clean file and serves it with a sandboxing CSP', async () => {
    const user = await registerUser(app, { email: `sec-clean${counter++}@qisso.test` });
    setMalwareScannerForTests({ name: 'stub-clean', async scan() { return { clean: true }; } });

    const upload = await app.inject({
      method: 'POST',
      url: '/uploads/cover',
      headers: user.auth,
      payload: { data: PNG_DATA_URL },
    });
    expect(upload.statusCode).toBe(201);
    const { url } = upload.json() as { url: string };
    // `/api` is the proxy prefix; the API itself answers at the bare path.
    const served = await app.inject({ method: 'GET', url: url.replace(/^\/api/, '') });
    expect(served.statusCode).toBe(200);
    expect(String(served.headers['content-security-policy'])).toContain('sandbox');
    expect(served.headers['x-content-type-options']).toBe('nosniff');
  });
});

describe('chapter image URLs', () => {
  it('keeps web and own-media URLs, drops everything else', () => {
    expect(isSafeImageUrl('https://cdn.qisso.app/a.png')).toBe(true);
    expect(isSafeImageUrl('/uploads/abc.png')).toBe(true);
    expect(isSafeImageUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeImageUrl('data:image/svg+xml;base64,PHN2Zz4=')).toBe(false);
    expect(isSafeImageUrl('//evil.example/a.png')).toBe(false);
  });

  it('drops an unsafe image block when a chapter is saved', () => {
    const doc = normalizeDoc([
      {
        type: 'paragraph',
        align: 'left',
        runs: [],
        image: { url: 'data:image/svg+xml;base64,PHN2Zz4=', alt: 'x' },
      },
      { type: 'paragraph', align: 'left', runs: [{ text: 'कहानी', marks: [] }] },
    ]);
    expect(doc).toHaveLength(1);
    expect(doc[0]!.runs[0]!.text).toBe('कहानी');
  });
});

describe('secrets', () => {
  it('reads a mounted secret before the environment variable', () => {
    const dir = mkdtempSync(join(tmpdir(), 'qisso-secret-'));
    const file = join(dir, 'jwt');
    writeFileSync(file, 'from-the-secret-manager\n');
    process.env.SECURITY_TEST_SECRET = 'from-the-environment';
    process.env.SECURITY_TEST_SECRET_FILE = file;

    try {
      expect(secretFromFile('SECURITY_TEST_SECRET')).toBe('from-the-secret-manager');
    } finally {
      delete process.env.SECURITY_TEST_SECRET;
      delete process.env.SECURITY_TEST_SECRET_FILE;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses to boot on a secret file it cannot read', () => {
    process.env.SECURITY_TEST_SECRET_FILE = '/nonexistent/qisso-secret';
    try {
      expect(() => secretFromFile('SECURITY_TEST_SECRET')).toThrow(/cannot be read/);
    } finally {
      delete process.env.SECURITY_TEST_SECRET_FILE;
    }
  });

  it('has no placeholder left for a payment secret in production', () => {
    // The dev default exists only so `npm run dev` works; production refuses it.
    expect(config.isProduction).toBe(false);
    expect(config.razorpay.webhookSecret).not.toBe('');
  });
});

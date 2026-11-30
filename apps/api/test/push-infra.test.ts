import { createDecipheriv, createECDH, generateKeyPairSync, hkdfSync, randomBytes } from 'node:crypto';
import http2 from 'node:http2';
import { createServer as createHttpServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/db.js';
import {
  createApnsSender,
  createExpoSender,
  createFcmSender,
  createWebPushSender,
  providerFor,
  sendPush,
  setPushSendersForTests,
  type PushSender,
} from '../src/modules/notifications/push.js';
import { makeApp, registerUser, resetDb } from './helpers.js';

interface Captured {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

/** One server for every provider in this file; the path decides who is answering. */
function startStub(handler: (req: Captured, res: import('node:http').ServerResponse) => void) {
  const captured: Captured[] = [];
  const server: Server = createHttpServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const entry = {
        method: req.method ?? 'GET',
        url: req.url ?? '/',
        headers: req.headers,
        body: Buffer.concat(chunks),
      };
      captured.push(entry);
      handler(entry, res);
    });
  });
  return { server, captured };
}

function p256(): { publicKey: Buffer; privateKey: string } {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return { publicKey: ecdh.getPublicKey(), privateKey: ecdh.getPrivateKey().toString('base64url') };
}

/** The browser's half of RFC 8291: if this cannot read the body, Chrome cannot either. */
function decryptWebPush(body: Buffer, privateKey: string, auth: string): string {
  const salt = body.subarray(0, 16);
  const idLength = body.readUInt8(20);
  const asPublic = body.subarray(21, 21 + idLength);
  const ciphertext = body.subarray(21 + idLength);

  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(Buffer.from(privateKey, 'base64url'));
  const shared = ecdh.computeSecret(asPublic);

  const prk = Buffer.from(
    hkdfSync(
      'sha256',
      shared,
      Buffer.from(auth, 'base64url'),
      Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), asPublic]),
      32,
    ),
  );
  const cek = Buffer.from(hkdfSync('sha256', prk, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', prk, salt, Buffer.from('Content-Encoding: nonce\0'), 12));

  const decipher = createDecipheriv('aes-128-gcm', cek, nonce);
  decipher.setAuthTag(ciphertext.subarray(ciphertext.length - 16));
  const plaintext = Buffer.concat([
    decipher.update(ciphertext.subarray(0, ciphertext.length - 16)),
    decipher.final(),
  ]);
  // The last byte is the RFC 8188 padding delimiter.
  return plaintext.subarray(0, plaintext.length - 1).toString('utf8');
}

describe('Push routing (PRD §42)', () => {
  it('sends each platform down its own rail', () => {
    expect(providerFor({ platform: 'web', token: 'https://push.example/abc' })).toBe('WEBPUSH');
    expect(providerFor({ platform: 'ios', token: 'a'.repeat(64) })).toBe('APNS');
    expect(providerFor({ platform: 'android', token: 'fcm-token' })).toBe('FCM');
    expect(providerFor({ platform: 'ios', token: 'ExponentPushToken[abc]' })).toBe('EXPO');
  });
});

describe('FCM sender (Android)', () => {
  let stub: ReturnType<typeof startStub>;
  let endpoint = '';

  beforeAll(async () => {
    const account = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const serviceAccountJson = JSON.stringify({
      client_email: 'push@qisso.test',
      private_key: account.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    });
    stub = startStub((req, res) => {
      if (req.url === '/token') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ access_token: 'ya29.test', expires_in: 3600 }));
        return;
      }
      if (req.url?.endsWith('/messages:send')) {
        if (req.body.toString('utf8').includes('dead-device')) {
          res.writeHead(404, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: { status: 'NOT_FOUND', message: 'Requested entity was not found.' } }));
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ name: 'projects/qisso/messages/1' }));
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => stub.server.listen(0, resolve));
    const port = (stub.server.address() as AddressInfo).port;
    endpoint = `http://127.0.0.1:${port}`;
    (globalThis as { __fcm?: unknown }).__fcm = { endpoint, serviceAccountJson };
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => stub.server.close(() => resolve()));
  });

  it('mints an OAuth token from the service account and sends the message', async () => {
    const { endpoint: base, serviceAccountJson } = (globalThis as {
      __fcm: { endpoint: string; serviceAccountJson: string };
    }).__fcm;
    const sender = createFcmSender({ projectId: 'qisso', serviceAccountJson, endpoint: base, tokenUrl: `${base}/token` });
    expect(sender.configured()).toBe(true);

    const outcome = await sender.send(
      { id: 't1', userId: 'u1', token: 'device-ok', platform: 'android' },
      { title: 'नई कहानी', body: 'आपकी कहानी को 5 लाइक मिले', category: 'engagement', url: '/stories/x' },
    );
    expect(outcome.ok).toBe(true);

    const send = stub.captured.find((req) => req.url?.endsWith('/messages:send'))!;
    expect(String(send.headers.authorization)).toBe('Bearer ya29.test');
    const payload = JSON.parse(send.body.toString('utf8')) as {
      message: { token: string; notification: { title: string }; android: { priority: string } };
    };
    expect(payload.message.token).toBe('device-ok');
    expect(payload.message.notification.title).toBe('नई कहानी');
    expect(payload.message.android.priority).toBe('high');
  });

  it('calls a 404 an invalid token so the row can be pruned', async () => {
    const { endpoint: base, serviceAccountJson } = (globalThis as {
      __fcm: { endpoint: string; serviceAccountJson: string };
    }).__fcm;
    const sender = createFcmSender({ projectId: 'qisso', serviceAccountJson, endpoint: base, tokenUrl: `${base}/token` });
    const outcome = await sender.send(
      { id: 't2', userId: 'u1', token: 'dead-device', platform: 'android' },
      { title: 'a', body: 'b' },
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.invalid).toBe(true);
    expect(outcome.statusCode).toBe(404);
  });

  it('reports itself unconfigured without a service account', () => {
    expect(createFcmSender({ projectId: 'qisso', serviceAccountJson: undefined, endpoint }).configured()).toBe(false);
  });
});

describe('APNs sender (iOS)', () => {
  let server: http2.Http2Server;
  let endpoint = '';
  const captured: { path: string; headers: http2.IncomingHttpHeaders; body: string }[] = [];

  beforeAll(async () => {
    const key = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const privateKey = key.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    (globalThis as { __apns?: unknown }).__apns = { privateKey };

    server = http2.createServer();
    server.on('stream', (stream, headers) => {
      const chunks: Buffer[] = [];
      stream.on('data', (chunk: Buffer) => chunks.push(chunk));
      stream.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        captured.push({ path: String(headers[':path']), headers, body });
        if (String(headers[':path']).includes('gone')) {
          stream.respond({ ':status': 410, 'content-type': 'application/json' });
          stream.end(JSON.stringify({ reason: 'Unregistered' }));
          return;
        }
        stream.respond({ ':status': 200, 'apns-id': 'test' });
        stream.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('signs an ES256 provider token and posts the alert', async () => {
    const { privateKey } = (globalThis as { __apns: { privateKey: string } }).__apns;
    const sender = createApnsSender({
      keyId: 'KEY123456',
      teamId: 'TEAM123456',
      bundleId: 'app.qisso',
      privateKey,
      endpoint,
    });
    expect(sender.configured()).toBe(true);

    const outcome = await sender.send(
      { id: 'a1', userId: 'u1', token: 'a'.repeat(64), platform: 'ios' },
      { title: 'सदस्यता', body: 'आपकी सदस्यता शुरू हुई', category: 'monetization' },
    );
    expect(outcome.ok).toBe(true);

    const request = captured.at(-1)!;
    expect(request.path).toBe(`/3/device/${'a'.repeat(64)}`);
    expect(request.headers['apns-topic']).toBe('app.qisso');
    const [scheme, jwt] = String(request.headers.authorization).split(' ');
    expect(scheme).toBe('bearer');
    const header = JSON.parse(Buffer.from(jwt.split('.')[0]!, 'base64url').toString()) as { alg: string; kid: string };
    expect(header).toMatchObject({ alg: 'ES256', kid: 'KEY123456' });
    expect(JSON.parse(request.body).aps.alert.title).toBe('सदस्यता');
  });

  it('treats a 410 Unregistered as a dead device', async () => {
    const { privateKey } = (globalThis as { __apns: { privateKey: string } }).__apns;
    const sender = createApnsSender({ keyId: 'k', teamId: 't', bundleId: 'app.qisso', privateKey, endpoint });
    const outcome = await sender.send(
      { id: 'a2', userId: 'u1', token: 'gone-device', platform: 'ios' },
      { title: 'a', body: 'b' },
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.invalid).toBe(true);
    expect(outcome.statusCode).toBe(410);
  });
});

describe('Web Push sender', () => {
  let stub: ReturnType<typeof startStub>;
  let endpoint = '';
  const keys = p256();
  const auth = randomBytes(16).toString('base64url');

  beforeAll(async () => {
    stub = startStub((req, res) => {
      if (req.url === '/gone') {
        res.writeHead(410).end('gone');
        return;
      }
      res.writeHead(201).end();
    });
    await new Promise<void>((resolve) => stub.server.listen(0, resolve));
    endpoint = `http://127.0.0.1:${(stub.server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => stub.server.close(() => resolve()));
  });

  it('encrypts the payload so only the subscribed browser can read it', async () => {
    const vapid = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const sender = createWebPushSender({
      publicKey: vapid.publicKey.export({ type: 'spki', format: 'der' }).subarray(26).toString('base64url'),
      privateKey: vapid.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      subject: 'mailto:push@qisso.test',
    });
    expect(sender.configured()).toBe(true);

    const outcome = await sender.send(
      {
        id: 'w1',
        userId: 'u1',
        token: `${endpoint}/subscription`,
        platform: 'web',
        p256dh: keys.publicKey.toString('base64url'),
        auth,
      },
      { title: 'नया अध्याय', body: 'अध्याय 4 प्रकाशित', url: '/read/1/4', category: 'content' },
    );
    expect(outcome.ok).toBe(true);

    const request = stub.captured.at(-1)!;
    expect(request.headers['content-encoding']).toBe('aes128gcm');
    expect(String(request.headers.authorization)).toMatch(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]+$/);

    const plaintext = decryptWebPush(request.body, keys.privateKey, auth);
    expect(JSON.parse(plaintext)).toMatchObject({ title: 'नया अध्याय', body: 'अध्याय 4 प्रकाशित', url: '/read/1/4' });
  });

  it('treats a 410 from the push service as a dead subscription', async () => {
    const vapid = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const sender = createWebPushSender({
      publicKey: vapid.publicKey.export({ type: 'spki', format: 'der' }).subarray(26).toString('base64url'),
      privateKey: vapid.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    });
    const outcome = await sender.send(
      { id: 'w2', userId: 'u1', token: `${endpoint}/gone`, platform: 'web', p256dh: keys.publicKey.toString('base64url'), auth },
      { title: 'a', body: 'b' },
    );
    expect(outcome.invalid).toBe(true);
    expect(outcome.statusCode).toBe(410);
  });

  it('refuses a web row that never carried its keys', async () => {
    const vapid = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const sender = createWebPushSender({
      publicKey: vapid.publicKey.export({ type: 'spki', format: 'der' }).subarray(26).toString('base64url'),
      privateKey: vapid.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    });
    const outcome = await sender.send(
      { id: 'w3', userId: 'u1', token: `${endpoint}/x`, platform: 'web' },
      { title: 'a', body: 'b' },
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.invalid).toBe(true);
  });
});

describe('Delivery fan-out, pruning and preferences', () => {
  let app: Awaited<ReturnType<typeof makeApp>>;
  let stub: ReturnType<typeof startStub>;
  let apnsServer: http2.Http2Server;
  let base = '';
  let senders: PushSender[] = [];

  beforeAll(async () => {
    app = await makeApp();
    stub = startStub((req, res) => {
      if (req.url === '/token') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ access_token: 'ya29.test', expires_in: 3600 }));
        return;
      }
      if (req.body.toString('utf8').includes('dead')) {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { status: 'NOT_FOUND', message: 'not found' } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: { status: 'ok' } }));
    });
    await new Promise<void>((resolve) => stub.server.listen(0, resolve));
    base = `http://127.0.0.1:${(stub.server.address() as AddressInfo).port}`;

    apnsServer = http2.createServer();
    apnsServer.on('stream', (stream, headers) => {
      if (String(headers[':path']).includes('dead')) {
        stream.respond({ ':status': 410, 'content-type': 'application/json' });
        stream.end(JSON.stringify({ reason: 'Unregistered' }));
        return;
      }
      stream.respond({ ':status': 200 });
      stream.end();
    });
    await new Promise<void>((resolve) => apnsServer.listen(0, resolve));
    const apnsBase = `http://127.0.0.1:${(apnsServer.address() as AddressInfo).port}`;

    const account = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const vapid = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const apns = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    senders = [
      createFcmSender({
        projectId: 'qisso',
        serviceAccountJson: JSON.stringify({
          client_email: 'push@qisso.test',
          private_key: account.privateKey.export({ type: 'pkcs8', format: 'pem' }),
        }),
        endpoint: base,
        tokenUrl: `${base}/token`,
      }),
      createApnsSender({
        keyId: 'k',
        teamId: 't',
        bundleId: 'app.qisso',
        privateKey: apns.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
        endpoint: apnsBase,
      }),
      createWebPushSender({
        publicKey: vapid.publicKey.export({ type: 'spki', format: 'der' }).subarray(26).toString('base64url'),
        privateKey: vapid.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      }),
      createExpoSender({ endpoint: `${base}/expo` }),
    ];
  });

  afterEach(async () => {
    setPushSendersForTests(null);
    await prisma.pushDelivery.deleteMany({});
    await prisma.pushToken.deleteMany({});
  });

  afterAll(async () => {
    setPushSendersForTests(null);
    await new Promise<void>((resolve) => stub.server.close(() => resolve()));
    await new Promise<void>((resolve) => apnsServer.close(() => resolve()));
    await app.close();
    await resetDb();
  });

  it('records one receipt per device and reports how many went out', async () => {
    const user = await registerUser(app);
    const keys = p256();
    await prisma.pushToken.createMany({
      data: [
        { userId: user.id, token: 'fcm-device', platform: 'android' },
        { userId: user.id, token: 'b'.repeat(64), platform: 'ios' },
        {
          userId: user.id,
          token: `${base}/web/1`,
          platform: 'web',
          p256dh: keys.publicKey.toString('base64url'),
          auth: randomBytes(16).toString('base64url'),
        },
        { userId: user.id, token: 'ExponentPushToken[abc]', platform: 'android' },
      ],
    });
    setPushSendersForTests(senders);

    const result = await sendPush([user.id], {
      title: 'नई कहानी',
      body: 'पढ़ने के लिए तैयार',
      category: 'content',
    });

    expect(result.sent).toBe(4);
    const logs = await prisma.pushDelivery.findMany({ where: { userId: user.id } });
    expect(logs).toHaveLength(4);
    expect(logs.every((row) => row.status === 'SENT')).toBe(true);
    expect(logs.map((row) => row.provider).sort()).toEqual(['APNS', 'EXPO', 'FCM', 'WEBPUSH']);
    expect(logs.every((row) => row.category === 'content')).toBe(true);
  });

  it('deletes a token the provider calls gone and keeps the PRUNED receipt', async () => {
    const user = await registerUser(app);
    await prisma.pushToken.create({ data: { userId: user.id, token: 'dead-device', platform: 'android' } });
    setPushSendersForTests(senders);

    const result = await sendPush([user.id], { title: 'a', body: 'b', category: 'content' });

    expect(result.pruned).toBe(1);
    expect(await prisma.pushToken.count({ where: { userId: user.id } })).toBe(0);
    const [log] = await prisma.pushDelivery.findMany({ where: { userId: user.id } });
    expect(log).toMatchObject({ status: 'PRUNED', provider: 'FCM', statusCode: 404 });
  });

  it('honours the master switch and the per-category switch', async () => {
    const muted = await registerUser(app);
    const categoryMuted = await registerUser(app);
    for (const user of [muted, categoryMuted]) {
      await prisma.pushToken.create({ data: { userId: user.id, token: `fcm-${user.id}`, platform: 'android' } });
    }
    await prisma.notificationPreference.create({
      data: { userId: muted.id, pushEnabled: false, categories: '{}' },
    });
    await prisma.notificationPreference.create({
      data: { userId: categoryMuted.id, categories: JSON.stringify({ content: { push: false } }) },
    });
    setPushSendersForTests(senders);

    const result = await sendPush([muted.id, categoryMuted.id], {
      title: 'a',
      body: 'b',
      category: 'content',
    });

    expect(result.sent).toBe(0);
    const logs = await prisma.pushDelivery.findMany({ where: { userId: { in: [muted.id, categoryMuted.id] } } });
    expect(logs).toHaveLength(2);
    expect(logs.every((row) => row.status === 'SKIPPED' && row.error === 'preferences_off')).toBe(true);
  });

  it('skips a device whose rail has no credentials instead of failing the batch', async () => {
    const user = await registerUser(app);
    await prisma.pushToken.create({ data: { userId: user.id, token: 'c'.repeat(64), platform: 'ios' } });
    const unconfigured = createApnsSender({ keyId: undefined, teamId: undefined, bundleId: undefined, privateKey: undefined });
    setPushSendersForTests([unconfigured]);

    const result = await sendPush([user.id], { title: 'a', body: 'b', category: 'content' });

    expect(result.sent).toBe(0);
    expect(result.skipped).toBe(1);
    const [log] = await prisma.pushDelivery.findMany({ where: { userId: user.id } });
    expect(log).toMatchObject({ status: 'SKIPPED', error: 'provider_not_configured' });
  });
});

describe('Device management and delivery logs over HTTP', () => {
  let app: Awaited<ReturnType<typeof makeApp>>;

  beforeAll(async () => {
    app = await makeApp();
  });

  afterAll(async () => {
    await app.close();
    await resetDb();
  });

  it('refuses a web subscription without its keys', async () => {
    const user = await registerUser(app);
    const response = await app.inject({
      method: 'POST',
      url: '/notifications/push-token',
      headers: user.auth,
      payload: { token: 'https://push.example/sub/1', platform: 'web' },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('web_push_keys_required');
  });

  it('stores a web subscription, lists it and lets the reader remove it', async () => {
    const user = await registerUser(app);
    const keys = p256();
    const created = await app.inject({
      method: 'POST',
      url: '/notifications/push-token',
      headers: user.auth,
      payload: {
        token: 'https://push.example/sub/2',
        platform: 'web',
        p256dh: keys.publicKey.toString('base64url'),
        auth: randomBytes(16).toString('base64url'),
      },
    });
    expect(created.statusCode).toBe(200);

    const devices = await app.inject({ method: 'GET', url: '/notifications/devices', headers: user.auth });
    const list = devices.json() as { id: string; provider: string; suffix: string }[];
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ provider: 'WEBPUSH', suffix: 'ub/2' });

    const removed = await app.inject({
      method: 'DELETE',
      url: `/notifications/devices/${list[0]!.id}`,
      headers: user.auth,
    });
    expect(removed.json()).toEqual({ removed: true });
    expect(await prisma.pushToken.count({ where: { userId: user.id } })).toBe(0);
  });

  it('never hands a device token back to the client', async () => {
    const user = await registerUser(app);
    await prisma.pushToken.create({ data: { userId: user.id, token: 'secret-fcm-token-value', platform: 'android' } });
    const devices = await app.inject({ method: 'GET', url: '/notifications/devices', headers: user.auth });
    expect(devices.body).not.toContain('secret-fcm-token-value');
    expect(devices.json()[0]).toMatchObject({ provider: 'FCM', suffix: 'alue' });
  });

  it('shows staff the delivery log and keeps it away from readers', async () => {
    const reader = await registerUser(app);
    const admin = await registerUser(app);
    await prisma.user.update({ where: { id: admin.id }, data: { role: 'ADMIN' } });
    const fresh = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: (await prisma.user.findUnique({ where: { id: admin.id } }))!.email, password: 'password123' },
    });
    const adminAuth = { authorization: `Bearer ${(fresh.json() as { token: string }).token}` };

    await prisma.pushDelivery.create({
      data: {
        userId: reader.id,
        provider: 'FCM',
        platform: 'android',
        status: 'SENT',
        statusCode: 200,
        category: 'content',
      },
    });

    const forbidden = await app.inject({ method: 'GET', url: '/admin/push/deliveries', headers: reader.auth });
    expect(forbidden.statusCode).toBe(403);

    const allowed = await app.inject({ method: 'GET', url: '/admin/push/deliveries', headers: adminAuth });
    expect(allowed.statusCode).toBe(200);
    const body = allowed.json() as { deliveries: { status: string }[]; summary: Record<string, number> };
    expect(body.deliveries[0]!.status).toBe('SENT');
    expect(body.summary.SENT).toBeGreaterThanOrEqual(1);
    expect(body.summary['provider:FCM']).toBeGreaterThanOrEqual(1);
  });

  it('publishes which rails are live and the VAPID key for the browser', async () => {
    const user = await registerUser(app);
    const response = await app.inject({ method: 'GET', url: '/notifications/push/config', headers: user.auth });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { providers: Record<string, boolean>; webPushPublicKey: string | null };
    expect(Object.keys(body.providers).sort()).toEqual(['APNS', 'EXPO', 'FCM', 'WEBPUSH']);
    expect(body.webPushPublicKey).toBeNull();
  });
});

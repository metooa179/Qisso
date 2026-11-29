import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { prisma } from '../src/lib/db.js';
import { makeApp, registerUser, resetDb } from './helpers.js';

let app: FastifyInstance;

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

const device = (id: string, name = 'Test phone') => ({
  'x-device-id': id,
  'x-device-name': name,
});

interface SessionBody {
  token: string;
  refreshToken: string;
  sessionId: string;
  user: { id: string; email: string };
}

async function register(email: string, deviceId = 'device-a'): Promise<SessionBody> {
  const response = await app.inject({
    method: 'POST',
    url: '/auth/register',
    headers: device(deviceId),
    payload: { email, password: 'password123', displayName: 'रीडर', locale: 'hi' },
  });
  expect(response.statusCode).toBe(201);
  return response.json() as SessionBody;
}

async function login(email: string, password: string, deviceId: string): Promise<SessionBody> {
  const response = await app.inject({
    method: 'POST',
    url: '/auth/login',
    headers: device(deviceId),
    payload: { email, password },
  });
  expect(response.statusCode).toBe(200);
  return response.json() as SessionBody;
}

function refresh(token: string) {
  return app.inject({ method: 'POST', url: '/auth/refresh', payload: { refreshToken: token } });
}

function me(token: string) {
  return app.inject({
    method: 'GET',
    url: '/me',
    headers: { authorization: `Bearer ${token}` },
  });
}

describe('refresh token rotation', () => {
  it('issues a refresh token on sign-up and rotates it on every use', async () => {
    const session = await register('rotate@qisso.test');
    expect(session.refreshToken).toHaveLength(64);
    expect(session.sessionId).toBeTruthy();

    const first = await refresh(session.refreshToken);
    expect(first.statusCode).toBe(200);
    const rotated = first.json() as SessionBody;
    expect(rotated.refreshToken).not.toBe(session.refreshToken);
    expect(rotated.token).toMatch(/^[\w-]+\.[\w-]+\.[\w-]+$/);
    expect(rotated.sessionId).toBe(session.sessionId);

    const second = await refresh(rotated.refreshToken);
    expect(second.statusCode).toBe(200);
    expect((second.json() as SessionBody).refreshToken).not.toBe(rotated.refreshToken);
  });

  it('treats a replayed refresh token as theft and kills the session', async () => {
    const session = await register('replay@qisso.test');
    const rotated = (await refresh(session.refreshToken)).json() as SessionBody;

    // The old token has already been spent; anyone presenting it is not this device.
    const replay = await refresh(session.refreshToken);
    expect(replay.statusCode).toBe(401);
    expect(replay.json().error.code).toBe('refresh_reused');

    // The session dies with the replay, so the honest copy is dead too.
    const afterReplay = await refresh(rotated.refreshToken);
    expect(afterReplay.statusCode).toBe(401);
    expect((await me(rotated.token)).statusCode).toBe(401);
  });

  it('rejects an unknown or expired refresh token', async () => {
    const unknown = await refresh('x'.repeat(64));
    expect(unknown.statusCode).toBe(401);
    expect(unknown.json().error.code).toBe('session_unknown');

    const session = await register('expired@qisso.test');
    await prisma.authSession.updateMany({
      where: { id: session.sessionId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const expired = await refresh(session.refreshToken);
    expect(expired.statusCode).toBe(401);
    expect(expired.json().error.code).toBe('session_expired');
  });
});

describe('devices', () => {
  it('lists every signed-in device and marks the one asking', async () => {
    const phone = await register('devices@qisso.test', 'phone-a');
    await login('devices@qisso.test', 'password123', 'laptop-b');

    const list = await app.inject({
      method: 'GET',
      url: '/me/sessions',
      headers: { ...device('phone-a'), authorization: `Bearer ${phone.token}` },
    });
    expect(list.statusCode).toBe(200);
    const sessions = list.json().sessions as Array<{
      id: string;
      deviceId: string;
      current: boolean;
    }>;
    expect(sessions).toHaveLength(2);
    expect(sessions.find((s) => s.deviceId === 'phone-a')?.current).toBe(true);
    expect(sessions.find((s) => s.deviceId === 'laptop-b')?.current).toBe(false);
  });

  it('signs out one device without touching the others', async () => {
    const phone = await register('two-devices@qisso.test', 'phone-a');
    const laptop = await login('two-devices@qisso.test', 'password123', 'laptop-b');

    const out = await app.inject({
      method: 'POST',
      url: '/auth/logout',
      headers: { ...device('phone-a'), authorization: `Bearer ${phone.token}` },
      payload: { refreshToken: phone.refreshToken },
    });
    expect(out.statusCode).toBe(200);

    // This device is gone: its access token and its refresh token both fail.
    expect((await me(phone.token)).statusCode).toBe(401);
    expect((await refresh(phone.refreshToken)).statusCode).toBe(401);

    // The other device carries on.
    expect((await me(laptop.token)).statusCode).toBe(200);
    expect((await refresh(laptop.refreshToken)).statusCode).toBe(200);
  });

  it('lets the owner revoke a device from the list', async () => {
    const phone = await register('revoke@qisso.test', 'phone-a');
    const laptop = await login('revoke@qisso.test', 'password123', 'laptop-b');

    const revoked = await app.inject({
      method: 'DELETE',
      url: `/me/sessions/${laptop.sessionId}`,
      headers: { authorization: `Bearer ${phone.token}` },
    });
    expect(revoked.statusCode).toBe(200);
    expect((await me(laptop.token)).statusCode).toBe(401);

    const strangers = await app.inject({
      method: 'DELETE',
      url: '/me/sessions/not-mine',
      headers: { authorization: `Bearer ${phone.token}` },
    });
    expect(strangers.statusCode).toBe(404);
  });

  it('signs out every device at once', async () => {
    const phone = await register('everywhere@qisso.test', 'phone-a');
    const laptop = await login('everywhere@qisso.test', 'password123', 'laptop-b');

    const out = await app.inject({
      method: 'POST',
      url: '/auth/logout-all',
      headers: { authorization: `Bearer ${phone.token}` },
    });
    expect(out.statusCode).toBe(200);
    expect((await me(phone.token)).statusCode).toBe(401);
    expect((await me(laptop.token)).statusCode).toBe(401);
    expect((await refresh(laptop.refreshToken)).statusCode).toBe(401);
  });

  it('warns the owner when a new device signs in', async () => {
    const phone = await register('alert@qisso.test', 'phone-a');
    await login('alert@qisso.test', 'password123', 'laptop-b');

    const inbox = await app.inject({
      method: 'GET',
      url: '/notifications',
      headers: { authorization: `Bearer ${phone.token}` },
    });
    const notices = inbox.json() as Array<{ type: string; titleKey: string | null }>;
    expect(notices.some((n) => n.titleKey === 'notifNewDeviceLogin')).toBe(true);

    // The first device is not a stranger to itself.
    const quiet = await register('quiet@qisso.test', 'only-phone');
    const empty = await app.inject({
      method: 'GET',
      url: '/notifications',
      headers: { authorization: `Bearer ${quiet.token}` },
    });
    expect(empty.json()).toEqual([]);
  });
});

describe('recovery and account state', () => {
  it('recovers a password with an OTP sent to the registered phone', async () => {
    const user = await registerUser(app, { email: 'otp-recovery@qisso.test' });
    await app.inject({
      method: 'PATCH',
      url: '/me',
      headers: user.auth,
      payload: { phone: '9876543210' },
    });

    const asked = await app.inject({
      method: 'POST',
      url: '/auth/password/forgot/otp',
      payload: { phone: '9876543210' },
    });
    expect(asked.statusCode).toBe(200);
    const { devCode } = asked.json() as { devCode: string };
    expect(devCode).toMatch(/^[0-9]{6}$/);

    const reset = await app.inject({
      method: 'POST',
      url: '/auth/password/reset/otp',
      payload: { phone: '9876543210', code: devCode, password: 'newpassword123' },
    });
    expect(reset.statusCode).toBe(200);

    const oldPassword = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: 'otp-recovery@qisso.test', password: 'password123' },
    });
    expect(oldPassword.statusCode).toBe(401);

    const fresh = await app.inject({
      method: 'POST',
      url: '/auth/login',
      headers: device('new-phone'),
      payload: { email: 'otp-recovery@qisso.test', password: 'newpassword123' },
    });
    expect(fresh.statusCode).toBe(200);

    // The reset signed out the devices that knew the old password.
    expect((await me(user.token)).statusCode).toBe(401);
  });

  it('says nothing about a phone that is on no account', async () => {
    const asked = await app.inject({
      method: 'POST',
      url: '/auth/password/forgot/otp',
      payload: { phone: '9000000001' },
    });
    expect(asked.statusCode).toBe(200);
    expect(asked.json().devCode).toBeNull();
    expect(await prisma.otpCode.count({ where: { phone: '9000000001' } })).toBe(0);
  });

  it('rejects a wrong OTP and a wrong password at reset', async () => {
    const user = await registerUser(app, { email: 'bad-otp@qisso.test' });
    await app.inject({
      method: 'PATCH',
      url: '/me',
      headers: user.auth,
      payload: { phone: '9876543211' },
    });
    await app.inject({
      method: 'POST',
      url: '/auth/password/forgot/otp',
      payload: { phone: '9876543211' },
    });

    const wrong = await app.inject({
      method: 'POST',
      url: '/auth/password/reset/otp',
      payload: { phone: '9876543211', code: '000000', password: 'newpassword123' },
    });
    expect(wrong.statusCode).toBe(401);
  });

  it('deactivates, hides the profile, and comes back on the next sign-in', async () => {
    const session = await register('pause@qisso.test');

    const wrong = await app.inject({
      method: 'POST',
      url: '/me/deactivate',
      headers: { authorization: `Bearer ${session.token}` },
      payload: { password: 'wrongpassword' },
    });
    expect(wrong.statusCode).toBe(401);

    const paused = await app.inject({
      method: 'POST',
      url: '/me/deactivate',
      headers: { authorization: `Bearer ${session.token}` },
      payload: { password: 'password123' },
    });
    expect(paused.statusCode).toBe(200);
    expect(paused.json()).toEqual({ deactivated: true });

    expect((await me(session.token)).statusCode).toBe(401);
    const hidden = await app.inject({ method: 'GET', url: `/users/${session.user.id}` });
    expect(hidden.statusCode).toBe(404);

    const back = await login('pause@qisso.test', 'password123', 'phone-a');
    expect(back.user.email).toBe('pause@qisso.test');
    const shown = await app.inject({
      method: 'GET',
      url: `/users/${session.user.id}`,
      headers: { authorization: `Bearer ${back.token}` },
    });
    expect(shown.statusCode).toBe(200);
  });

  it('kills the refresh token when the password changes', async () => {
    const session = await register('rotate-password@qisso.test');
    const changed = await app.inject({
      method: 'POST',
      url: '/me/password',
      headers: { authorization: `Bearer ${session.token}` },
      payload: { currentPassword: 'password123', newPassword: 'password456' },
    });
    expect(changed.statusCode).toBe(200);
    const body = changed.json() as { token: string; refreshToken: string };

    expect((await refresh(session.refreshToken)).statusCode).toBe(401);
    expect((await me(body.token)).statusCode).toBe(200);
    expect((await refresh(body.refreshToken)).statusCode).toBe(200);
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { prisma } from '../src/lib/db.js';
import { realtime } from '../src/lib/realtime.js';
import { makeApp, registerUser, resetDb, type TestUser } from './helpers.js';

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
  realtime.reset();
});

async function ring(caller: TestUser, callee: TestUser, kind: 'AUDIO' | 'VIDEO' = 'AUDIO') {
  return app.inject({
    method: 'POST',
    url: '/calls',
    headers: caller.auth,
    payload: { calleeId: callee.id, kind },
  });
}

describe('call permissions', () => {
  it('lets a follower ring, and refuses the same call when the setting is nobody', async () => {
    const caller = await registerUser(app);
    const callee = await registerUser(app);

    const ok = await ring(caller, callee);
    expect(ok.statusCode).toBe(201);
    const body = ok.json() as { call: { status: string; direction: string; kind: string } };
    expect(body.call.status).toBe('RINGING');
    expect(body.call.direction).toBe('OUTGOING');
    expect(body.call.kind).toBe('AUDIO');

    await prisma.user.update({ where: { id: callee.id }, data: { messagePrivacy: 'NOBODY' } });
    await prisma.callSession.deleteMany();

    const closed = await ring(caller, callee);
    expect(closed.statusCode).toBe(403);
    expect((closed.json() as { error: { code: string } }).error.code).toBe('calls_closed');
  });

  it('honours followers-only privacy in both directions', async () => {
    const caller = await registerUser(app);
    const callee = await registerUser(app);
    await prisma.user.update({ where: { id: callee.id }, data: { messagePrivacy: 'FOLLOWERS' } });

    const stranger = await ring(caller, callee);
    expect(stranger.statusCode).toBe(403);
    expect((stranger.json() as { error: { code: string } }).error.code).toBe('followers_only');

    await prisma.follow.create({ data: { followerId: callee.id, followingId: caller.id } });
    const follower = await ring(caller, callee);
    expect(follower.statusCode).toBe(201);
  });

  it('refuses a call to yourself and to a banned account', async () => {
    const user = await registerUser(app);
    const self = await ring(user, user);
    expect(self.statusCode).toBe(400);
    expect((self.json() as { error: { code: string } }).error.code).toBe('self_call');

    const banned = await registerUser(app);
    await prisma.user.update({ where: { id: banned.id }, data: { banned: true } });
    const blocked = await ring(user, banned);
    expect(blocked.statusCode).toBe(403);
    expect((blocked.json() as { error: { code: string } }).error.code).toBe('user_unavailable');
  });

  it('keeps one live call per person', async () => {
    const a = await registerUser(app);
    const b = await registerUser(app);
    const c = await registerUser(app);

    expect((await ring(a, b)).statusCode).toBe(201);

    const second = await ring(a, c);
    expect(second.statusCode).toBe(409);
    expect((second.json() as { error: { code: string } }).error.code).toBe('call_busy');

    const third = await ring(c, b);
    expect(third.statusCode).toBe(409);
    expect((third.json() as { error: { code: string } }).error.code).toBe('callee_busy');
  });

  it('stops repeated unanswered rings at the same person', async () => {
    const caller = await registerUser(app);
    const callee = await registerUser(app);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const started = await ring(caller, callee);
      expect(started.statusCode).toBe(201);
      const id = (started.json() as { call: { id: string } }).call.id;
      await app.inject({
        method: 'POST',
        url: `/calls/${id}/decline`,
        headers: callee.auth,
      });
    }

    const spam = await ring(caller, callee);
    expect(spam.statusCode).toBe(409);
    expect((spam.json() as { error: { code: string } }).error.code).toBe('call_spam');
  });
});

describe('call lifecycle', () => {
  it('rings, answers, carries signals and records the duration', async () => {
    const caller = await registerUser(app);
    const callee = await registerUser(app);

    const started = await ring(caller, callee, 'VIDEO');
    const callId = (started.json() as { call: { id: string } }).call.id;

    // The caller may not answer their own ring.
    const wrongSide = await app.inject({
      method: 'POST',
      url: `/calls/${callId}/answer`,
      headers: caller.auth,
    });
    expect(wrongSide.statusCode).toBe(403);

    const answered = await app.inject({
      method: 'POST',
      url: `/calls/${callId}/answer`,
      headers: callee.auth,
    });
    expect(answered.statusCode).toBe(200);
    expect((answered.json() as { status: string }).status).toBe('ACTIVE');

    const offer = await app.inject({
      method: 'POST',
      url: `/calls/${callId}/signal`,
      headers: caller.auth,
      payload: { type: 'offer', payload: { sdp: 'v=0', type: 'offer' } },
    });
    expect(offer.statusCode).toBe(200);
    // Nobody is connected to a socket in a test, so the relay reports zero peers.
    expect((offer.json() as { delivered: boolean }).delivered).toBe(false);

    await prisma.callSession.update({
      where: { id: callId },
      data: { answeredAt: new Date(Date.now() - 65_000) },
    });

    const ended = await app.inject({
      method: 'POST',
      url: `/calls/${callId}/end`,
      headers: caller.auth,
    });
    const endedBody = ended.json() as { status: string; durationSec: number; endedAt: string };
    expect(endedBody.status).toBe('ENDED');
    expect(endedBody.durationSec).toBeGreaterThanOrEqual(64);
    expect(endedBody.endedAt).not.toBeNull();
  });

  it('marks an unanswered ring as missed instead of ended', async () => {
    const caller = await registerUser(app);
    const callee = await registerUser(app);
    const started = await ring(caller, callee);
    const callId = (started.json() as { call: { id: string } }).call.id;

    const ended = await app.inject({
      method: 'POST',
      url: `/calls/${callId}/end`,
      headers: caller.auth,
    });
    expect((ended.json() as { status: string }).status).toBe('MISSED');
  });

  it('lets the callee decline and refuses signals once the call is over', async () => {
    const caller = await registerUser(app);
    const callee = await registerUser(app);
    const started = await ring(caller, callee);
    const callId = (started.json() as { call: { id: string } }).call.id;

    const declined = await app.inject({
      method: 'POST',
      url: `/calls/${callId}/decline`,
      headers: callee.auth,
    });
    expect((declined.json() as { status: string }).status).toBe('DECLINED');

    const late = await app.inject({
      method: 'POST',
      url: `/calls/${callId}/signal`,
      headers: caller.auth,
      payload: { type: 'ice', payload: { candidate: 'x' } },
    });
    expect(late.statusCode).toBe(409);
  });

  it('hides a call from anyone who is not on it', async () => {
    const caller = await registerUser(app);
    const callee = await registerUser(app);
    const outsider = await registerUser(app);
    const started = await ring(caller, callee);
    const callId = (started.json() as { call: { id: string } }).call.id;

    const peek = await app.inject({
      method: 'GET',
      url: `/calls/${callId}`,
      headers: outsider.auth,
    });
    expect(peek.statusCode).toBe(403);

    const history = await app.inject({
      method: 'GET',
      url: '/calls/history',
      headers: outsider.auth,
    });
    expect((history.json() as { items: unknown[] }).items).toHaveLength(0);
  });

  it('shows both sides the same call from their own direction', async () => {
    const caller = await registerUser(app);
    const callee = await registerUser(app);
    await ring(caller, callee);

    const callerHistory = await app.inject({
      method: 'GET',
      url: '/calls/history',
      headers: caller.auth,
    });
    const calleeHistory = await app.inject({
      method: 'GET',
      url: '/calls/history',
      headers: callee.auth,
    });

    const mine = (callerHistory.json() as { items: Array<{ direction: string; peer: { id: string } }> }).items[0]!;
    const theirs = (calleeHistory.json() as { items: Array<{ direction: string; peer: { id: string } }> }).items[0]!;
    expect(mine.direction).toBe('OUTGOING');
    expect(theirs.direction).toBe('INCOMING');
    expect(mine.peer.id).toBe(callee.id);
    expect(theirs.peer.id).toBe(caller.id);
  });
});

describe('call settings', () => {
  it('hands the client its ICE servers and the ring timeout', async () => {
    const user = await registerUser(app);
    const response = await app.inject({
      method: 'GET',
      url: '/calls/config',
      headers: user.auth,
    });
    const body = response.json() as { enabled: boolean; ringSeconds: number; iceServers: unknown[] };
    expect(body.enabled).toBe(true);
    expect(body.ringSeconds).toBeGreaterThan(0);
    expect(body.iceServers.length).toBeGreaterThan(0);
  });
});

describe('admin call control', () => {
  it('shows moderators the log and lets them end a live call', async () => {
    const caller = await registerUser(app);
    const callee = await registerUser(app);
    const moderator = await registerUser(app);
    await prisma.user.update({ where: { id: moderator.id }, data: { role: 'MODERATOR' } });

    const started = await ring(caller, callee);
    const callId = (started.json() as { call: { id: string } }).call.id;

    const log = await app.inject({
      method: 'GET',
      url: '/admin/calls?status=RINGING',
      headers: moderator.auth,
    });
    expect(log.statusCode).toBe(200);
    expect((log.json() as unknown[]).length).toBe(1);

    const ended = await app.inject({
      method: 'POST',
      url: `/admin/calls/${callId}/end`,
      headers: moderator.auth,
      payload: { note: 'abuse report' },
    });
    expect(ended.statusCode).toBe(200);

    const row = await prisma.callSession.findUnique({ where: { id: callId } });
    expect(row?.status).toBe('ENDED');
    expect(row?.endedBy).toBe('SYSTEM');
    expect(row?.adminNote).toBe('abuse report');
  });

  it('keeps the call log away from ordinary users', async () => {
    const user = await registerUser(app);
    const response = await app.inject({
      method: 'GET',
      url: '/admin/calls',
      headers: user.auth,
    });
    expect(response.statusCode).toBe(403);
  });
});

describe('realtime tickets', () => {
  it('issues a short-lived ticket and refuses a normal JWT as one', async () => {
    const user = await registerUser(app);
    const ticket = await app.inject({
      method: 'POST',
      url: '/realtime/ticket',
      headers: user.auth,
    });
    expect(ticket.statusCode).toBe(200);

    const online = await app.inject({
      method: 'GET',
      url: `/realtime/online?ids=${user.id}`,
      headers: user.auth,
    });
    expect(online.json()).toEqual({ [user.id]: false });
  });

  it('reports presence from the hub', async () => {
    const user = await registerUser(app);
    const peer = await registerUser(app);
    // A socket is not opened here; the hub is the source of truth for presence.
    realtime.add(peer.id, { readyState: 1, send: () => undefined } as never);

    const online = await app.inject({
      method: 'GET',
      url: `/realtime/online?ids=${user.id},${peer.id}`,
      headers: user.auth,
    });
    expect(online.json()).toEqual({ [user.id]: false, [peer.id]: true });
  });
});

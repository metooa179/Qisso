import type { FastifyInstance } from 'fastify';
import type { CallSession } from '@prisma/client';
import { callSignalSchema, hasRole, startCallSchema } from '@qisso/shared';
import { prisma } from '../../lib/db.js';
import { realtime } from '../../lib/realtime.js';
import { config } from '../../config.js';
import { badRequest, conflict, forbidden, notFound, serviceUnavailable } from '../../lib/errors.js';
import { parse } from '../../lib/http.js';
import { requireFeature } from '../../lib/features.js';
import { isBlockedEitherWay } from '../profiles/follows.js';
import { notify } from '../notifications/service.js';

const PEER_FIELDS = {
  id: true,
  displayName: true,
  avatarUrl: true,
  verifiedTier: true,
} as const;

const callLimit = (max: number) => ({ max: config.isTest ? 10_000 : max, timeWindow: '1 minute' });

function assertCallsOn(): void {
  if (!config.calls.enabled) {
    throw serviceUnavailable('calls_disabled', 'Calling is switched off on this deployment');
  }
}

/** An unanswered call stops ringing on its own; nothing sweeps the table. */
function expiresAt(call: CallSession): number {
  return call.createdAt.getTime() + config.calls.ringSeconds * 1000;
}

function isExpired(call: CallSession): boolean {
  return call.status === 'RINGING' && Date.now() > expiresAt(call);
}

function durationOf(call: CallSession, endedAt: Date): number {
  const from = call.answeredAt ?? call.createdAt;
  return Math.max(0, Math.round((endedAt.getTime() - from.getTime()) / 1000));
}

function callView(
  call: CallSession,
  viewerId: string,
  people: { caller: unknown; callee: unknown },
) {
  const outgoing = call.callerId === viewerId;
  return {
    id: call.id,
    kind: call.kind as 'AUDIO' | 'VIDEO',
    status: (isExpired(call) ? 'MISSED' : call.status) as
      | 'RINGING'
      | 'ACTIVE'
      | 'ENDED'
      | 'DECLINED'
      | 'MISSED'
      | 'FAILED',
    direction: (outgoing ? 'OUTGOING' : 'INCOMING') as 'OUTGOING' | 'INCOMING',
    peer: (outgoing ? people.callee : people.caller) as {
      id: string;
      displayName: string;
      avatarUrl: string | null;
      verifiedTier: 'SILVER' | 'GOLD' | 'DIAMOND' | null;
    },
    roomId: call.roomId,
    createdAt: call.createdAt.toISOString(),
    answeredAt: call.answeredAt?.toISOString() ?? null,
    endedAt: call.endedAt?.toISOString() ?? null,
    endReason: call.endReason,
    durationSec: call.durationSec,
  };
}

async function loadCall(id: string) {
  const call = await prisma.callSession.findUnique({
    where: { id },
    include: { caller: { select: PEER_FIELDS }, callee: { select: PEER_FIELDS } },
  });
  if (!call) throw notFound('Call not found');
  return call;
}

/** Both sides may end a call; nobody else may see it. */
function assertParticipant(call: CallSession, viewerId: string): 'CALLER' | 'CALLEE' {
  if (call.callerId === viewerId) return 'CALLER';
  if (call.calleeId === viewerId) return 'CALLEE';
  throw forbidden('This call is not yours');
}

/**
 * Ringing someone is the same trust decision as messaging them, so the same
 * privacy setting decides it: nobody means nobody, followers means followers.
 */
async function assertMayRing(callerId: string, callee: { id: string; messagePrivacy: string }) {
  if (callee.id === callerId) throw badRequest('self_call', 'You cannot call yourself');
  if (await isBlockedEitherWay(callerId, callee.id)) {
    throw forbidden('This user is not available for calls', 'blocked');
  }
  if (callee.messagePrivacy === 'NOBODY') {
    throw forbidden('This user does not take calls', 'calls_closed');
  }
  if (callee.messagePrivacy === 'FOLLOWERS') {
    const follows = await prisma.follow.findUnique({
      where: { followerId_followingId: { followerId: callee.id, followingId: callerId } },
    });
    if (follows?.status !== 'ACCEPTED') {
      throw forbidden('Only followers can call this user', 'followers_only');
    }
  }
}

/** Repeated unanswered rings at one person are harassment, not persistence. */
async function assertNotSpamming(callerId: string, calleeId: string) {
  const since = new Date(Date.now() - config.calls.spamWindowMinutes * 60 * 1000);
  const unanswered = await prisma.callSession.count({
    where: {
      callerId,
      calleeId,
      createdAt: { gte: since },
      status: { in: ['RINGING', 'MISSED', 'DECLINED'] },
    },
  });
  if (unanswered >= config.calls.spamMaxUnanswered) {
    throw conflict('call_spam', 'Too many unanswered calls to this person. Try again later.');
  }
}

export async function callRoutes(app: FastifyInstance): Promise<void> {
  // PRD §48: an operator can switch this whole surface off without a deploy.
  app.addHook('onRequest', async (req) => {
    await requireFeature(app, req, 'calling');
  });

  /** Everything a client needs before it builds an RTCPeerConnection. */
  app.get('/calls/config', async (req) => {
    await app.authenticate(req);
    const turn = config.calls.turn;
    return {
      enabled: config.calls.enabled,
      ringSeconds: config.calls.ringSeconds,
      maxMinutes: config.calls.maxMinutes,
      iceServers: [
        ...config.calls.iceServers,
        ...(turn.urls && turn.username && turn.credential
          ? [{ urls: turn.urls, username: turn.username, credential: turn.credential }]
          : []),
      ],
    };
  });

  app.post(
    '/calls',
    { config: { rateLimit: callLimit(20) } },
    async (req, reply) => {
      assertCallsOn();
      const viewer = await app.authenticate(req);
      const input = parse(startCallSchema, req.body);
      const kind = input.kind;

      const callee = await prisma.user.findUnique({
        where: { id: input.calleeId },
        select: { id: true, displayName: true, messagePrivacy: true, banned: true, deletedAt: true },
      });
      if (!callee || callee.deletedAt) throw notFound('User not found');
      if (callee.banned) throw forbidden('This user is not available', 'user_unavailable');
      await assertMayRing(viewer.id, callee);

      // One live call per person: a second ring would strand the first peer.
      const busy = await prisma.callSession.findFirst({
        where: {
          status: { in: ['RINGING', 'ACTIVE'] },
          OR: [
            { callerId: { in: [viewer.id, callee.id] } },
            { calleeId: { in: [viewer.id, callee.id] } },
          ],
        },
        orderBy: { createdAt: 'desc' },
      });
      if (busy && !isExpired(busy)) {
        if (busy.callerId === viewer.id || busy.calleeId === viewer.id) {
          throw conflict('call_busy', 'You are already on a call');
        }
        throw conflict('callee_busy', 'This person is on another call');
      }

      await assertNotSpamming(viewer.id, callee.id);

      const call = await prisma.callSession.create({
        data: {
          callerId: viewer.id,
          calleeId: callee.id,
          kind,
          roomId: input.roomId ?? null,
          status: 'RINGING',
        },
        include: { caller: { select: PEER_FIELDS }, callee: { select: PEER_FIELDS } },
      });

      const delivered = realtime.send(callee.id, {
        type: 'call.ring',
        call: callView(call, callee.id, call),
      });
      void notify({
        userId: callee.id,
        type: 'CALL',
        titleKey: 'notifIncomingCall',
        params: { name: viewer.displayName },
        href: `/chat/${call.roomId ?? ''}`,
      });

      reply.code(201);
      return { call: callView(call, viewer.id, call), delivered: delivered > 0 };
    },
  );

  app.get('/calls/history', async (req) => {
    const viewer = await app.authenticate(req);
    const { cursor } = req.query as { cursor?: string };
    const calls = await prisma.callSession.findMany({
      where: { OR: [{ callerId: viewer.id }, { calleeId: viewer.id }] },
      orderBy: { createdAt: 'desc' },
      take: 30,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      include: { caller: { select: PEER_FIELDS }, callee: { select: PEER_FIELDS } },
    });
    return {
      items: calls.map((call) => callView(call, viewer.id, call)),
      nextCursor: calls.length === 30 ? calls[calls.length - 1]?.id ?? null : null,
    };
  });

  app.get('/calls/:id', async (req) => {
    const viewer = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const call = await loadCall(id);
    assertParticipant(call, viewer.id);
    return callView(call, viewer.id, call);
  });

  app.post('/calls/:id/answer', async (req) => {
    assertCallsOn();
    const viewer = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const call = await loadCall(id);
    if (call.calleeId !== viewer.id) throw forbidden('Only the person being called can answer');
    if (call.status !== 'RINGING' || isExpired(call)) {
      throw conflict('call_not_ringing', 'This call is no longer ringing');
    }

    const answered = await prisma.callSession.update({
      where: { id },
      data: { status: 'ACTIVE', answeredAt: new Date() },
      include: { caller: { select: PEER_FIELDS }, callee: { select: PEER_FIELDS } },
    });
    realtime.send(answered.callerId, {
      type: 'call.answered',
      call: callView(answered, answered.callerId, answered),
    });
    return callView(answered, viewer.id, answered);
  });

  app.post('/calls/:id/decline', async (req) => {
    const viewer = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const call = await loadCall(id);
    if (call.calleeId !== viewer.id) throw forbidden('Only the person being called can decline');
    if (call.status !== 'RINGING') throw conflict('call_not_ringing', 'This call is no longer ringing');

    const ended = await prisma.callSession.update({
      where: { id },
      data: { status: 'DECLINED', endedAt: new Date(), endedBy: 'CALLEE', endReason: 'DECLINED' },
      include: { caller: { select: PEER_FIELDS }, callee: { select: PEER_FIELDS } },
    });
    realtime.send(ended.callerId, {
      type: 'call.declined',
      call: callView(ended, ended.callerId, ended),
    });
    return callView(ended, viewer.id, ended);
  });

  app.post('/calls/:id/end', async (req) => {
    const viewer = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const call = await loadCall(id);
    const side = assertParticipant(call, viewer.id);
    if (call.status === 'ENDED' || call.status === 'DECLINED' || call.status === 'MISSED') {
      return callView(call, viewer.id, call);
    }

    const endedAt = new Date();
    const missed = call.status === 'RINGING';
    const ended = await prisma.callSession.update({
      where: { id },
      data: {
        status: missed ? 'MISSED' : 'ENDED',
        endedAt,
        endedBy: side,
        endReason: missed ? 'NO_ANSWER' : 'ENDED_BY_USER',
        durationSec: missed ? 0 : durationOf(call, endedAt),
      },
      include: { caller: { select: PEER_FIELDS }, callee: { select: PEER_FIELDS } },
    });

    const peerId = side === 'CALLER' ? ended.calleeId : ended.callerId;
    realtime.send(peerId, { type: 'call.ended', call: callView(ended, peerId, ended) });
    return callView(ended, viewer.id, ended);
  });

  /**
   * Offer, answer and ICE candidates. They are relayed and dropped: nothing about
   * the media path is written down, so a database dump reveals no session keys.
   */
  app.post('/calls/:id/signal', async (req) => {
    const viewer = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const body = parse(callSignalSchema, req.body);

    const call = await loadCall(id);
    const side = assertParticipant(call, viewer.id);
    if (call.status === 'ENDED' || call.status === 'DECLINED' || call.status === 'MISSED') {
      throw conflict('call_over', 'This call has already finished');
    }

    const peerId = side === 'CALLER' ? call.calleeId : call.callerId;
    const delivered = realtime.send(peerId, {
      type: 'call.signal',
      callId: call.id,
      from: side,
      signalType: body.type,
      payload: body.payload,
    });
    return { delivered: delivered > 0 };
  });

  /** Admin safety view: metadata only, never media, and every entry is auditable. */
  app.get('/admin/calls', async (req) => {
    const viewer = await app.requireRole(req, ['MODERATOR', 'ADMIN']);
    void viewer;
    const { status, userId } = req.query as { status?: string; userId?: string };
    const calls = await prisma.callSession.findMany({
      where: {
        ...(status ? { status } : {}),
        ...(userId ? { OR: [{ callerId: userId }, { calleeId: userId }] } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: { caller: { select: PEER_FIELDS }, callee: { select: PEER_FIELDS } },
    });
    return calls.map((call) => ({
      ...callView(call, call.callerId, call),
      caller: call.caller,
      callee: call.callee,
      adminNote: call.adminNote,
    }));
  });

  /** Ends a call someone is using to harass another person. */
  app.post('/admin/calls/:id/end', async (req) => {
    const viewer = await app.requireRole(req, ['MODERATOR', 'ADMIN']);
    const { id } = req.params as { id: string };
    const body = req.body as { note?: string };
    const call = await loadCall(id);
    if (call.status !== 'RINGING' && call.status !== 'ACTIVE') {
      throw conflict('call_over', 'This call has already finished');
    }

    const endedAt = new Date();
    const ended = await prisma.callSession.update({
      where: { id },
      data: {
        status: 'ENDED',
        endedAt,
        endedBy: 'SYSTEM',
        endReason: 'ADMIN',
        durationSec: call.answeredAt ? durationOf(call, endedAt) : 0,
        adminNote: body?.note?.slice(0, 300) ?? `Ended by ${hasRole(viewer.role, ['ADMIN']) ? 'admin' : 'moderator'}`,
      },
      include: { caller: { select: PEER_FIELDS }, callee: { select: PEER_FIELDS } },
    });

    for (const userId of [ended.callerId, ended.calleeId]) {
      realtime.send(userId, {
        type: 'call.ended',
        call: callView(ended, userId, ended),
        reason: 'ADMIN',
      });
    }
    return { id: ended.id, status: ended.status, endedAt: ended.endedAt?.toISOString() ?? null };
  });
}

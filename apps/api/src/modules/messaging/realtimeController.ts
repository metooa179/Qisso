import type { FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
import { prisma } from '../../lib/db.js';
import { realtime } from '../../lib/realtime.js';
import { signToken } from '../../lib/crypto.js';
import { userFromToken } from '../../lib/auth.js';

const TICKET_TTL_SECONDS = 60;
const TICKET_SCOPE = 'realtime';

/**
 * A socket may only ping, so a burst is either a broken client or an attempt to
 * burn CPU. 30 frames per 10 seconds is far above a real heartbeat (one per 25s).
 */
const FRAME_BURST = 30;
const FRAME_WINDOW_MS = 10_000;

/** People who already have a direct thread with this user; presence is shown to them only. */
async function directPeers(userId: string): Promise<string[]> {
  const rooms = await prisma.chatMember.findMany({
    where: { userId, room: { kind: 'DIRECT' } },
    select: { roomId: true },
  });
  if (rooms.length === 0) return [];
  const peers = await prisma.chatMember.findMany({
    where: { roomId: { in: rooms.map((room) => room.roomId) }, userId: { not: userId } },
    select: { userId: true },
  });
  return [...new Set(peers.map((peer) => peer.userId))];
}

export async function realtimeRoutes(app: FastifyInstance): Promise<void> {
  await app.register(websocket, {
    options: { maxPayload: 64 * 1024 },
  });

  /**
   * A browser cannot send an Authorization header on a WebSocket upgrade, and a
   * long-lived JWT in a query string ends up in proxy logs. So the client swaps
   * its token for a 60-second, single-purpose ticket instead.
   */
  app.post('/realtime/ticket', async (req) => {
    const viewer = await app.authenticate(req);
    const account = await prisma.user.findUnique({
      where: { id: viewer.id },
      select: { sessionVersion: true },
    });
    const expiresAt = new Date(Date.now() + TICKET_TTL_SECONDS * 1000);
    return {
      ticket: signToken(viewer.id, viewer.role, account?.sessionVersion ?? 0, TICKET_TTL_SECONDS, TICKET_SCOPE),
      expiresAt: expiresAt.toISOString(),
    };
  });

  /** Presence for a handful of ids: the chat header asks, it does not subscribe. */
  app.get('/realtime/online', async (req) => {
    await app.authenticate(req);
    const { ids } = req.query as { ids?: string };
    const wanted = (ids ?? '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean)
      .slice(0, 50);
    return realtime.onlineAmong(wanted);
  });

  app.get('/realtime', { websocket: true }, async (socket, req) => {
    const { ticket } = req.query as { ticket?: string };
    const payload = ticket ? await userFromToken(ticket, 'realtime') : null;
    if (!payload) {
      socket.close(4401, 'unauthorized');
      return;
    }

    const detach = realtime.add(payload.id, socket);
    // `serverTime` lets a client tell how much history it may have missed while
    // it was away, instead of guessing from its own clock.
    socket.send(JSON.stringify({ type: 'ready', userId: payload.id, serverTime: new Date().toISOString() }));

    const peers = await directPeers(payload.id);
    realtime.broadcast(peers, { type: 'presence', userId: payload.id, online: true });

    const heartbeat = setInterval(() => {
      if (socket.readyState === 1) socket.ping();
    }, 30_000);

    let frames: number[] = [];

    socket.on('message', (raw) => {
      // The socket only pushes; every action still goes through REST so the
      // permission checks, rate limits and audit trail stay in one place.
      const now = Date.now();
      frames = frames.filter((at) => now - at < FRAME_WINDOW_MS);
      if (frames.length >= FRAME_BURST) {
        socket.close(4429, 'too many frames');
        return;
      }
      frames.push(now);
      try {
        const message = JSON.parse(String(raw)) as { type?: string };
        if (message.type === 'ping') socket.send(JSON.stringify({ type: 'pong' }));
      } catch {
        /* a malformed frame is not worth a reply */
      }
    });

    // `error` does not always bring a `close` with it, and a peer that still
    // shows as online after a dead socket is worse than a late one. One guarded
    // teardown serves both.
    let detached = false;
    const teardown = () => {
      if (detached) return;
      detached = true;
      clearInterval(heartbeat);
      detach();
      if (!realtime.isOnline(payload.id)) {
        realtime.broadcast(peers, { type: 'presence', userId: payload.id, online: false });
      }
    };

    socket.on('close', teardown);
    socket.on('error', teardown);
  });
}

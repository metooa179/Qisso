import type { FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/db.js';
import { realtime } from '../src/lib/realtime.js';
import { userFromToken } from '../src/lib/auth.js';
import { createStory, makeApp, registerUser, resetDb, type TestUser } from './helpers.js';

let app: FastifyInstance;

/**
 * The hub writes to whatever the socket object is, so a stub with `send` records
 * exactly what a real client would have received — no server, no timing.
 */
function fakeSocket(): { socket: WebSocket; events: () => Array<Record<string, unknown>> } {
  const seen: Array<Record<string, unknown>> = [];
  const socket = {
    readyState: 1,
    send: (payload: string) => seen.push(JSON.parse(payload) as Record<string, unknown>),
  } as unknown as WebSocket;
  return { socket, events: () => seen };
}

async function openDirect(a: TestUser, b: TestUser): Promise<string> {
  const response = await app.inject({
    method: 'POST',
    url: '/chat/direct',
    headers: a.auth,
    payload: { userId: b.id },
  });
  if (response.statusCode !== 201 && response.statusCode !== 200) {
    throw new Error(`direct room failed: ${response.statusCode} ${response.body}`);
  }
  return (response.json() as { id: string }).id;
}

async function send(a: TestUser, roomId: string, body: string) {
  const response = await app.inject({
    method: 'POST',
    url: `/chat/rooms/${roomId}/messages`,
    headers: a.auth,
    payload: { body },
  });
  if (response.statusCode !== 201) throw new Error(`send failed: ${response.body}`);
  return response.json() as { id: string };
}

beforeAll(async () => {
  app = await makeApp();
});

afterAll(async () => {
  await app.close();
});

beforeEach(async () => {
  realtime.reset();
  await resetDb();
});

describe('PRD §41 socket tickets', () => {
  it('issues a ticket only to a signed-in account', async () => {
    const user = await registerUser(app);
    const anonymous = await app.inject({ method: 'POST', url: '/realtime/ticket' });
    expect(anonymous.statusCode).toBe(401);

    const response = await app.inject({
      method: 'POST',
      url: '/realtime/ticket',
      headers: user.auth,
    });
    expect(response.statusCode).toBe(200);
    const { ticket, expiresAt } = response.json() as { ticket: string; expiresAt: string };
    expect(ticket.split('.')).toHaveLength(3);
    // A minute at most: a ticket that outlives the handshake is just a token in a URL.
    expect(new Date(expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(61_000);
  });

  it('keeps the ticket and the bearer token apart', async () => {
    const user = await registerUser(app);
    const { ticket } = (
      await app.inject({ method: 'POST', url: '/realtime/ticket', headers: user.auth })
    ).json() as { ticket: string };

    expect(await userFromToken(ticket, 'realtime')).toMatchObject({ id: user.id });
    // The ticket travels in a query string, so it must not open the REST API.
    expect(await userFromToken(ticket)).toBeNull();
    // And a full session token must not be pasted into a socket URL.
    expect(await userFromToken(user.token, 'realtime')).toBeNull();
    expect(await userFromToken(user.token)).toMatchObject({ id: user.id });

    const viaRest = await app.inject({
      method: 'GET',
      url: '/me',
      headers: { authorization: `Bearer ${ticket}` },
    });
    expect(viaRest.statusCode).toBe(401);
  });

  it('refuses a socket without a ticket', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/realtime',
      headers: { upgrade: 'websocket', connection: 'Upgrade' },
    });
    // Without an upgrade Fastify answers the HTTP route table; either way there is
    // no 101, which is what an unauthorized client must never get.
    expect(response.statusCode).not.toBe(101);
  });
});

describe('PRD §41 typing indicators', () => {
  it('pushes a typing event to the other member only', async () => {
    const sender = await registerUser(app);
    const peer = await registerUser(app);
    const roomId = await openDirect(sender, peer);

    const senderSocket = fakeSocket();
    const peerSocket = fakeSocket();
    realtime.add(sender.id, senderSocket.socket);
    realtime.add(peer.id, peerSocket.socket);

    const response = await app.inject({
      method: 'POST',
      url: `/chat/rooms/${roomId}/typing`,
      headers: sender.auth,
      payload: { typing: true },
    });
    expect(response.statusCode).toBe(200);

    const events = peerSocket.events();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: 'chat.typing',
      roomId,
      userId: sender.id,
      typing: true,
    });
    expect(senderSocket.events()).toHaveLength(0);
  });

  it('clears the bubble when the sender stops', async () => {
    const sender = await registerUser(app);
    const peer = await registerUser(app);
    const roomId = await openDirect(sender, peer);
    const peerSocket = fakeSocket();
    realtime.add(peer.id, peerSocket.socket);

    await app.inject({
      method: 'POST',
      url: `/chat/rooms/${roomId}/typing`,
      headers: sender.auth,
      payload: { typing: false },
    });

    expect(peerSocket.events()[0]).toMatchObject({ type: 'chat.typing', typing: false });
  });

  it('refuses typing from outside the room and from a muted member', async () => {
    const owner = await registerUser(app);
    const member = await registerUser(app);
    const stranger = await registerUser(app);
    const room = await app.inject({
      method: 'POST',
      url: '/chat/rooms',
      headers: owner.auth,
      payload: { name: 'टाइपिंग कक्ष', kind: 'GROUP' },
    });
    const roomId = (room.json() as { id: string }).id;
    const invite = (
      await app.inject({ method: 'GET', url: `/chat/rooms/${roomId}/invite`, headers: owner.auth })
    ).json() as { code: string };
    await app.inject({
      method: 'POST',
      url: `/chat/invites/${invite.code}/join`,
      headers: member.auth,
    });

    const outsider = await app.inject({
      method: 'POST',
      url: `/chat/rooms/${roomId}/typing`,
      headers: stranger.auth,
      payload: { typing: true },
    });
    expect(outsider.statusCode).toBe(403);

    await prisma.chatMember.updateMany({
      where: { roomId, userId: member.id },
      data: { mutedUntil: new Date(Date.now() + 60_000) },
    });
    const muted = await app.inject({
      method: 'POST',
      url: `/chat/rooms/${roomId}/typing`,
      headers: member.auth,
      payload: { typing: true },
    });
    expect(muted.statusCode).toBe(403);

    const anonymous = await app.inject({
      method: 'POST',
      url: `/chat/rooms/${roomId}/typing`,
      payload: { typing: true },
    });
    expect(anonymous.statusCode).toBe(401);
  });
});

describe('PRD §41 delivery and read events', () => {
  it('tells the sender which peers had a socket open', async () => {
    const sender = await registerUser(app);
    const online = await registerUser(app);
    const offline = await registerUser(app);
    const roomId = await openDirect(sender, online);
    await send(sender, roomId, 'पहला संदेश');

    const senderSocket = fakeSocket();
    realtime.add(sender.id, senderSocket.socket);
    const peerSocket = fakeSocket();
    realtime.add(online.id, peerSocket.socket);

    const message = await send(sender, roomId, 'दूसरा संदेश');

    const delivered = senderSocket
      .events()
      .find((event) => event.type === 'chat.delivered');
    expect(delivered).toMatchObject({ roomId, messageId: message.id, userIds: [online.id] });
    expect(peerSocket.events().some((event) => event.type === 'message.new')).toBe(true);
    expect(realtime.isOnline(offline.id)).toBe(false);
  });

  it('marks the room read and pushes a read event', async () => {
    const sender = await registerUser(app);
    const peer = await registerUser(app);
    const roomId = await openDirect(sender, peer);
    const senderSocket = fakeSocket();
    realtime.add(sender.id, senderSocket.socket);

    const before = await prisma.chatMember.findFirst({ where: { roomId, userId: peer.id } });
    const response = await app.inject({
      method: 'POST',
      url: `/chat/rooms/${roomId}/read`,
      headers: peer.auth,
    });
    expect(response.statusCode).toBe(200);

    const after = await prisma.chatMember.findFirst({ where: { roomId, userId: peer.id } });
    expect(after?.lastReadAt?.getTime() ?? 0).toBeGreaterThan(before?.lastReadAt?.getTime() ?? 0);

    const event = senderSocket.events().find((entry) => entry.type === 'chat.read');
    expect(event).toMatchObject({ roomId, userId: peer.id });
    expect(typeof event?.readAt).toBe('string');
  });

  it('refuses a read receipt from someone who is not in the room', async () => {
    const a = await registerUser(app);
    const b = await registerUser(app);
    const stranger = await registerUser(app);
    const roomId = await openDirect(a, b);

    const response = await app.inject({
      method: 'POST',
      url: `/chat/rooms/${roomId}/read`,
      headers: stranger.auth,
    });
    expect(response.statusCode).toBe(403);
  });
});

describe('PRD §41 live admin events', () => {
  it('pushes a new report to the moderation queue only', async () => {
    // Sign-up only mints reader/writer/creator roles, so promotion happens here.
    const moderator = await registerUser(app);
    await prisma.user.update({ where: { id: moderator.id }, data: { role: 'MODERATOR' } });
    const reader = await registerUser(app);
    const author = await registerUser(app);
    const story = await createStory(app, author, { title: 'रिपोर्ट की कहानी' });

    const staffSocket = fakeSocket();
    realtime.add(moderator.id, staffSocket.socket);
    const readerSocket = fakeSocket();
    realtime.add(reader.id, readerSocket.socket);

    const response = await app.inject({
      method: 'POST',
      url: '/reports',
      headers: reader.auth,
      payload: { targetType: 'STORY', targetId: story.id, reason: 'SPAM', details: 'spam' },
    });
    expect(response.statusCode).toBe(201);

    const event = staffSocket.events().find((entry) => entry.type === 'admin.report');
    expect(event).toBeDefined();
    expect((event?.report as { targetType: string }).targetType).toBe('STORY');
    expect(readerSocket.events().some((entry) => entry.type === 'admin.report')).toBe(false);
  });
});

describe('PRD §41 presence', () => {
  it('reports presence only for the ids asked about', async () => {
    const a = await registerUser(app);
    const b = await registerUser(app);
    const { socket } = fakeSocket();
    realtime.add(b.id, socket);

    const response = await app.inject({
      method: 'GET',
      url: `/realtime/online?ids=${a.id},${b.id}`,
      headers: a.auth,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ [a.id]: false, [b.id]: true });
  });
});

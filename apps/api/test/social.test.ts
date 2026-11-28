import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { prisma } from '../src/lib/db.js';
import { makeApp, registerUser, resetDb } from './helpers.js';

let app: FastifyInstance;

beforeEach(async () => {
  app = await makeApp();
  await resetDb();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('posts', () => {
  it('creates a post, likes it once, and notifies the author', async () => {
    const writer = await registerUser(app, { displayName: 'लेखक' });
    const reader = await registerUser(app, { displayName: 'पाठक' });

    const created = await app.inject({
      method: 'POST',
      url: '/posts',
      headers: writer.auth,
      payload: { body: 'आज नया अध्याय लिखा।' },
    });
    expect(created.statusCode).toBe(201);
    const post = created.json() as { id: string; likeCount: number; author: { verifiedTier: null } };
    expect(post.likeCount).toBe(0);
    expect(post.author.verifiedTier).toBeNull();

    const like = await app.inject({
      method: 'POST',
      url: `/posts/${post.id}/like`,
      headers: reader.auth,
    });
    expect(like.json()).toEqual({ liked: true, likeCount: 1 });

    const unlike = await app.inject({
      method: 'POST',
      url: `/posts/${post.id}/like`,
      headers: reader.auth,
    });
    expect(unlike.json()).toEqual({ liked: false, likeCount: 0 });

    await app.inject({ method: 'POST', url: `/posts/${post.id}/like`, headers: reader.auth });

    const feed = await app.inject({ method: 'GET', url: '/posts', headers: reader.auth });
    const rows = feed.json() as Array<{ id: string; likedByMe: boolean }>;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.likedByMe).toBe(true);

    const inbox = await app.inject({ method: 'GET', url: '/notifications', headers: writer.auth });
    const notifications = inbox.json() as Array<{ type: string }>;
    expect(notifications[0]!.type).toBe('POST_LIKE');
  });

  it('rejects an empty post and hides deleted posts from the feed', async () => {
    const author = await registerUser(app);
    const empty = await app.inject({
      method: 'POST',
      url: '/posts',
      headers: author.auth,
      payload: { body: '   ' },
    });
    expect(empty.statusCode).toBe(400);

    const created = await app.inject({
      method: 'POST',
      url: '/posts',
      headers: author.auth,
      payload: { body: 'हटने वाली पोस्ट' },
    });
    const { id } = created.json() as { id: string };
    await app.inject({ method: 'DELETE', url: `/posts/${id}`, headers: author.auth });

    const feed = await app.inject({ method: 'GET', url: '/posts', headers: author.auth });
    expect(feed.json()).toEqual([]);
  });

  it('refuses to delete someone else’s post', async () => {
    const author = await registerUser(app);
    const stranger = await registerUser(app);
    const created = await app.inject({
      method: 'POST',
      url: '/posts',
      headers: author.auth,
      payload: { body: 'मेरी पोस्ट' },
    });
    const { id } = created.json() as { id: string };

    const attempt = await app.inject({
      method: 'DELETE',
      url: `/posts/${id}`,
      headers: stranger.auth,
    });
    expect(attempt.statusCode).toBe(403);
  });
});

describe('chat', () => {
  it('keeps direct conversations private to both members', async () => {
    const a = await registerUser(app, { displayName: 'अमन' });
    const b = await registerUser(app, { displayName: 'बीना' });
    const outsider = await registerUser(app, { displayName: 'सोहन' });

    const opened = await app.inject({
      method: 'POST',
      url: '/chat/direct',
      headers: a.auth,
      payload: { userId: b.id },
    });
    expect(opened.statusCode).toBe(201);
    const room = opened.json() as { id: string; kind: string; peer: { id: string } };
    expect(room.kind).toBe('DIRECT');
    expect(room.peer.id).toBe(b.id);

    const sent = await app.inject({
      method: 'POST',
      url: `/chat/rooms/${room.id}/messages`,
      headers: a.auth,
      payload: { body: 'नमस्ते, यह संदेश सिर्फ़ आपके लिए है' },
    });
    expect(sent.statusCode).toBe(201);

    const peek = await app.inject({
      method: 'GET',
      url: `/chat/rooms/${room.id}/messages`,
      headers: outsider.auth,
    });
    expect(peek.statusCode).toBe(403);

    const unread = await app.inject({ method: 'GET', url: '/chat/rooms', headers: b.auth });
    const rooms = unread.json() as Array<{ id: string; unreadCount: number }>;
    expect(rooms.find((row) => row.id === room.id)?.unreadCount).toBe(1);
  });

  it('respects the message privacy setting', async () => {
    const sender = await registerUser(app);
    const receiver = await registerUser(app);

    await app.inject({
      method: 'PATCH',
      url: '/me/privacy',
      headers: receiver.auth,
      payload: { messagePrivacy: 'NOBODY' },
    });

    const blocked = await app.inject({
      method: 'POST',
      url: '/chat/direct',
      headers: sender.auth,
      payload: { userId: receiver.id },
    });
    expect(blocked.statusCode).toBe(403);

    await app.inject({
      method: 'PATCH',
      url: '/me/privacy',
      headers: receiver.auth,
      payload: { messagePrivacy: 'FOLLOWERS' },
    });

    const notFollowing = await app.inject({
      method: 'POST',
      url: '/chat/direct',
      headers: sender.auth,
      payload: { userId: receiver.id },
    });
    expect(notFollowing.statusCode).toBe(403);

    await prisma.follow.create({
      data: { followerId: receiver.id, followingId: sender.id },
    });

    const allowed = await app.inject({
      method: 'POST',
      url: '/chat/direct',
      headers: sender.auth,
      payload: { userId: receiver.id },
    });
    expect(allowed.statusCode).toBe(201);
  });

  it('tombstones a deleted message instead of erasing history', async () => {
    const author = await registerUser(app);
    const room = await prisma.chatRoom.create({
      data: {
        name: 'Qisso कहानी क्लब',
        kind: 'PUBLIC',
        memberCount: 1,
        members: { create: [{ userId: author.id }] },
      },
    });

    const sent = await app.inject({
      method: 'POST',
      url: `/chat/rooms/${room.id}/messages`,
      headers: author.auth,
      payload: { body: 'यह संदेश हटेगा' },
    });
    const { id } = sent.json() as { id: string };

    await app.inject({ method: 'DELETE', url: `/chat/messages/${id}`, headers: author.auth });

    const list = await app.inject({
      method: 'GET',
      url: `/chat/rooms/${room.id}/messages`,
      headers: author.auth,
    });
    const messages = list.json() as Array<{ deleted: boolean; body: string }>;
    expect(messages[0]!.deleted).toBe(true);
    expect(messages[0]!.body).toBe('');
  });

  it('blocks superfan chat without an active membership', async () => {
    const reader = await registerUser(app);
    const room = await prisma.chatRoom.create({
      data: { name: 'सुपरफैन चैटरूम', kind: 'SUPERFAN', memberCount: 0 },
    });

    const denied = await app.inject({
      method: 'POST',
      url: `/chat/rooms/${room.id}/messages`,
      headers: reader.auth,
      payload: { body: 'मैं सुपरफैन हूँ' },
    });
    expect(denied.statusCode).toBe(403);

    await app.inject({
      method: 'POST',
      url: '/membership',
      headers: reader.auth,
      payload: { tier: 'GOLD' },
    });

    const allowed = await app.inject({
      method: 'POST',
      url: `/chat/rooms/${room.id}/messages`,
      headers: reader.auth,
      payload: { body: 'मैं सुपरफैन हूँ' },
    });
    expect(allowed.statusCode).toBe(201);

    const readable = await app.inject({
      method: 'GET',
      url: `/chat/rooms/${room.id}/messages`,
      headers: reader.auth,
    });
    expect(readable.statusCode).toBe(200);
  });

  it('keeps a superfan room unreadable until the membership is active', async () => {
    const reader = await registerUser(app);
    const room = await prisma.chatRoom.create({
      data: { name: 'सुपरफैन चैटरूम', kind: 'SUPERFAN', memberCount: 0 },
    });
    await prisma.chatMessage.create({
      data: { roomId: room.id, userId: reader.id, body: 'सिर्फ़ मेंबर के लिए' },
    });

    const view = await app.inject({ method: 'GET', url: `/chat/rooms/${room.id}`, headers: reader.auth });
    expect((view.json() as { canRead: boolean }).canRead).toBe(false);

    const denied = await app.inject({
      method: 'GET',
      url: `/chat/rooms/${room.id}/messages`,
      headers: reader.auth,
    });
    expect(denied.statusCode).toBe(403);

    await app.inject({
      method: 'POST',
      url: '/membership',
      headers: reader.auth,
      payload: { tier: 'SILVER' },
    });

    const reopened = await app.inject({ method: 'GET', url: `/chat/rooms/${room.id}`, headers: reader.auth });
    expect((reopened.json() as { canRead: boolean }).canRead).toBe(true);

    const readable = await app.inject({
      method: 'GET',
      url: `/chat/rooms/${room.id}/messages`,
      headers: reader.auth,
    });
    expect(readable.statusCode).toBe(200);
    expect((readable.json() as Array<{ body: string }>)[0]!.body).toBe('सिर्फ़ मेंबर के लिए');
  });

  it('never shows another user a direct room, and marks a public room readable', async () => {
    const outsider = await registerUser(app);
    const owner = await registerUser(app);
    const direct = await prisma.chatRoom.create({
      data: { name: 'निजी बातचीत', kind: 'DIRECT', memberCount: 2 },
    });
    await prisma.chatMember.create({ data: { roomId: direct.id, userId: owner.id } });
    const publicRoom = await prisma.chatRoom.create({
      data: { name: 'सार्वजनिक', kind: 'PUBLIC', memberCount: 0 },
    });

    const hidden = await app.inject({
      method: 'GET',
      url: `/chat/rooms/${direct.id}/messages`,
      headers: outsider.auth,
    });
    expect(hidden.statusCode).toBe(403);

    const open = await app.inject({
      method: 'GET',
      url: `/chat/rooms/${publicRoom.id}`,
      headers: outsider.auth,
    });
    expect((open.json() as { canRead: boolean }).canRead).toBe(true);
  });
});

describe('membership', () => {
  it('grants the tick that matches the plan and cancels cleanly', async () => {
    const reader = await registerUser(app);

    const plans = await app.inject({ method: 'GET', url: '/membership/plans' });
    expect((plans.json() as unknown[]).length).toBe(3);

    const subscribed = await app.inject({
      method: 'POST',
      url: '/membership',
      headers: reader.auth,
      payload: { tier: 'DIAMOND' },
    });
    expect(subscribed.statusCode).toBe(201);
    const membership = subscribed.json() as { tier: string; status: string; daysRemaining: number };
    expect(membership.tier).toBe('DIAMOND');
    expect(membership.status).toBe('ACTIVE');
    expect(membership.daysRemaining).toBeGreaterThan(25);

    const me = await app.inject({ method: 'GET', url: '/me', headers: reader.auth });
    const user = me.json() as { verified: boolean; verifiedTier: string };
    expect(user.verified).toBe(true);
    expect(user.verifiedTier).toBe('DIAMOND');

    const wallet = await prisma.wallet.findUnique({ where: { userId: reader.id } });
    expect(wallet?.coinBalance).toBe(100);

    const cancelled = await app.inject({ method: 'DELETE', url: '/membership', headers: reader.auth });
    expect((cancelled.json() as { status: string }).status).toBe('CANCELLED');

    const after = await app.inject({ method: 'GET', url: '/me', headers: reader.auth });
    expect((after.json() as { verifiedTier: string | null }).verifiedTier).toBeNull();
  });
});

describe('auth methods', () => {
  it('signs in with a phone OTP and reuses the same account', async () => {
    const challenge = await app.inject({
      method: 'POST',
      url: '/auth/phone/request',
      payload: { phone: '9876543210' },
    });
    expect(challenge.statusCode).toBe(200);
    const challengeBody = challenge.json() as { devCode: string | null; sent: boolean };
    // No gateway in development, so the code is handed back instead of texted.
    expect(challengeBody.sent).toBe(false);
    expect(challengeBody.devCode).toMatch(/^\d{6}$/);

    const first = await app.inject({
      method: 'POST',
      url: '/auth/phone/verify',
      payload: { phone: '9876543210', code: challengeBody.devCode },
    });
    expect(first.statusCode).toBe(200);
    const session = first.json() as { token: string; user: { id: string; phone: string } };
    expect(session.user.phone).toBe('9876543210');

    // A code is single use: replaying it must fail.
    const replay = await app.inject({
      method: 'POST',
      url: '/auth/phone/verify',
      payload: { phone: '9876543210', code: challengeBody.devCode },
    });
    expect(replay.statusCode).toBe(401);

    const secondChallenge = await app.inject({
      method: 'POST',
      url: '/auth/phone/request',
      payload: { phone: '9876543210' },
    });
    const secondCode = (secondChallenge.json() as { devCode: string }).devCode;
    const second = await app.inject({
      method: 'POST',
      url: '/auth/phone/verify',
      payload: { phone: '9876543210', code: secondCode },
    });
    expect((second.json() as { user: { id: string } }).user.id).toBe(session.user.id);

    const thirdChallenge = await app.inject({
      method: 'POST',
      url: '/auth/phone/request',
      payload: { phone: '9876543210' },
    });
    const thirdCode = (thirdChallenge.json() as { devCode: string }).devCode;
    const wrong = await app.inject({
      method: 'POST',
      url: '/auth/phone/verify',
      payload: { phone: '9876543210', code: thirdCode === '000000' ? '111111' : '000000' },
    });
    expect(wrong.statusCode).toBe(401);
  });

  it('refuses a social sign-in that carries no authorization code', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/auth/social',
      payload: { provider: 'google' },
    });
    // Demo shortcuts are compiled out of the test/production path, so a bare
    // provider name can no longer mint a session.
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('forbidden');
  });

  it('refuses the demo email shortcut without a code as well', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/auth/social',
      payload: { provider: 'google', email: 'someone@gmail.com' },
    });
    expect(response.statusCode).toBe(403);
  });
});

describe('cover uploads', () => {
  it('stores a png and serves it back, and refuses other payloads', async () => {
    const user = await registerUser(app);
    // 1×1 transparent PNG.
    const png =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

    const upload = await app.inject({
      method: 'POST',
      url: '/uploads/cover',
      headers: user.auth,
      payload: { data: png },
    });
    expect(upload.statusCode).toBe(201);
    const { url } = upload.json() as { url: string };
    expect(url).toMatch(/^\/api\/uploads\/.+\.png$/);

    const file = await app.inject({ method: 'GET', url: url.replace('/api', '') });
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-type']).toBe('image/png');

    const text = await app.inject({
      method: 'POST',
      url: '/uploads/cover',
      headers: user.auth,
      payload: { data: 'data:image/png;base64,aGVsbG8gd29ybGQ=' },
    });
    expect(text.statusCode).toBe(400);
  });
});

describe('post media', () => {
  const PNG =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

  it('uploads a photo and keeps it on the post', async () => {
    const user = await registerUser(app);
    const upload = await app.inject({
      method: 'POST',
      url: '/uploads/media',
      headers: user.auth,
      payload: { data: PNG },
    });
    expect(upload.statusCode).toBe(201);
    const media = upload.json() as { url: string; kind: string };
    expect(media.kind).toBe('image');

    const created = await app.inject({
      method: 'POST',
      url: '/posts',
      headers: user.auth,
      payload: { body: 'तस्वीर के साथ', imageUrl: media.url },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().imageUrl).toBe(media.url);
  });

  it('detects a video by its signature and serves it with the right type', async () => {
    const user = await registerUser(app);
    const video = Buffer.concat([
      Buffer.from([0x00, 0x00, 0x00, 0x18]),
      Buffer.from('ftypmp42', 'ascii'),
      Buffer.alloc(2048),
    ]);
    const upload = await app.inject({
      method: 'POST',
      url: '/uploads/media',
      headers: user.auth,
      payload: { data: `data:video/mp4;base64,${video.toString('base64')}` },
    });
    expect(upload.statusCode).toBe(201);
    const media = upload.json() as { url: string; kind: string };
    expect(media.kind).toBe('video');
    expect(media.url).toMatch(/\.mp4$/);

    const file = await app.inject({ method: 'GET', url: media.url.replace('/api', '') });
    expect(file.headers['content-type']).toBe('video/mp4');

    const created = await app.inject({
      method: 'POST',
      url: '/posts',
      headers: user.auth,
      payload: { body: 'वीडियो के साथ', videoUrl: media.url },
    });
    expect(created.statusCode).toBe(201);
    expect(created.body).toContain(media.url);
  });

  it('rejects a text file dressed up as media', async () => {
    const user = await registerUser(app);
    const upload = await app.inject({
      method: 'POST',
      url: '/uploads/media',
      headers: user.auth,
      payload: { data: 'data:image/png;base64,aGVsbG8gd29ybGQ=' },
    });
    expect(upload.statusCode).toBe(400);
  });
});

describe('notifications', () => {
  it('marks one and then all notifications as read', async () => {
    const reader = await registerUser(app);
    await prisma.notification.createMany({
      data: [
        { userId: reader.id, type: 'SYSTEM', title: 'स्वागत है' },
        { userId: reader.id, type: 'SYSTEM', title: 'नई सुविधा' },
      ],
    });

    const list = await app.inject({ method: 'GET', url: '/notifications', headers: reader.auth });
    const rows = list.json() as Array<{ id: string; readAt: string | null }>;
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.readAt === null)).toBe(true);

    const one = await app.inject({
      method: 'POST',
      url: `/notifications/${rows[0]!.id}/read`,
      headers: reader.auth,
    });
    expect(one.json()).toEqual({ id: rows[0]!.id, read: true });

    const all = await app.inject({
      method: 'POST',
      url: '/notifications/read-all',
      headers: reader.auth,
    });
    expect(all.json()).toEqual({ updated: 1 });
  });
});

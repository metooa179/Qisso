import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { ERROR_KEYS, STRINGS, errorText, notificationBody, notificationTitle } from '@qisso/shared';
import type { NotificationView } from '@qisso/shared';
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

function inboxItem(json: unknown): NotificationView {
  const rows = json as NotificationView[];
  expect(rows).toHaveLength(1);
  return rows[0]!;
}

describe('error codes', () => {
  it('answers a locked superfan room with a code the client can translate', async () => {
    const reader = await registerUser(app);
    const room = await prisma.chatRoom.create({
      data: { name: 'सुपरफैन चैटरूम', kind: 'SUPERFAN', memberCount: 0 },
    });

    const denied = await app.inject({
      method: 'POST',
      url: `/chat/rooms/${room.id}/messages`,
      headers: reader.auth,
      payload: { body: 'नमस्ते' },
    });
    expect(denied.statusCode).toBe(403);
    expect((denied.json() as { error: { code: string } }).error.code).toBe('membership_required');
    expect(errorText('en', denied.json())).toBe(STRINGS.en.errRoomNeedsMembership);
    expect(errorText('hi', denied.json())).toBe(STRINGS.hi.errRoomNeedsMembership);
  });

  it('separates the two message-privacy refusals by code', async () => {
    const sender = await registerUser(app);
    const receiver = await registerUser(app);
    await app.inject({
      method: 'PATCH',
      url: '/me/privacy',
      headers: receiver.auth,
      payload: { messagePrivacy: 'NOBODY' },
    });

    const closed = await app.inject({
      method: 'POST',
      url: '/chat/direct',
      headers: sender.auth,
      payload: { userId: receiver.id },
    });
    expect((closed.json() as { error: { code: string } }).error.code).toBe('messages_closed');

    await app.inject({
      method: 'PATCH',
      url: '/me/privacy',
      headers: receiver.auth,
      payload: { messagePrivacy: 'FOLLOWERS' },
    });
    const strangers = await app.inject({
      method: 'POST',
      url: '/chat/direct',
      headers: sender.auth,
      payload: { userId: receiver.id },
    });
    expect((strangers.json() as { error: { code: string } }).error.code).toBe('followers_only');
  });

  it('gives a missing story its own code rather than a generic 404', async () => {
    const writer = await registerUser(app);
    const response = await app.inject({
      method: 'POST',
      url: '/stories/does-not-exist/publish',
      headers: writer.auth,
    });
    expect(response.statusCode).toBe(404);
    expect((response.json() as { error: { code: string } }).error.code).toBe('story_not_found');
  });

  it('maps every code it publishes to a string the reader can see', () => {
    for (const [code, key] of Object.entries(ERROR_KEYS)) {
      expect(STRINGS.hi[key], `hi.${key} for ${code}`).toBeTruthy();
      expect(STRINGS.en[key], `en.${key} for ${code}`).toBeTruthy();
    }
    expect(errorText('en', { code: 'never_heard_of_it' })).toBe(STRINGS.en.error);
  });
});

describe('notifications', () => {
  it('stores the key and its params, not a finished Hindi sentence', async () => {
    const writer = await registerUser(app, { displayName: 'लेखक' });
    const reader = await registerUser(app, { displayName: 'पाठक' });

    const post = await app.inject({
      method: 'POST',
      url: '/posts',
      headers: writer.auth,
      payload: { body: 'आज की कहानी' },
    });
    const postId = (post.json() as { id: string }).id;
    await app.inject({ method: 'POST', url: `/posts/${postId}/like`, headers: reader.auth });

    const inbox = await app.inject({ method: 'GET', url: '/notifications', headers: writer.auth });
    const item = inboxItem(inbox.json());

    expect(item.type).toBe('POST_LIKE');
    expect(item.titleKey).toBe('notifPostLike');
    expect(item.params).toEqual({ name: 'पाठक' });
    expect(item.title).toBe(STRINGS.hi.notifPostLike.replace('{name}', 'पाठक'));

    expect(notificationTitle('en', item)).toBe('पाठक liked your post');
    expect(notificationTitle('hi', item)).toBe('पाठक ने आपकी पोस्ट पसंद की');
  });

  it('keeps a member name out of the sentence and inside the params', async () => {
    const reader = await registerUser(app, { displayName: 'नयी' });
    await app.inject({
      method: 'POST',
      url: '/membership',
      headers: reader.auth,
      payload: { tier: 'GOLD' },
    });

    const inbox = await app.inject({ method: 'GET', url: '/notifications', headers: reader.auth });
    const item = inboxItem(inbox.json());
    expect(item.titleKey).toBe('notifMembershipActive');
    expect(item.bodyKey).toBe('notifMembershipFor');
    expect(Object.keys(item.params ?? {})).toEqual(['plan']);
    expect(notificationTitle('en', item)).toMatch(/membership is now active$/);
    expect(notificationBody('en', item)).toMatch(/^For \d+ days · /);
  });

  it('falls back for a broadcast an admin typed by hand', async () => {
    const legacy: NotificationView = {
      id: 'legacy',
      type: 'SYSTEM',
      category: 'system',
      titleKey: null,
      params: null,
      bodyKey: null,
      bodyParams: null,
      title: 'नई सुविधा',
      body: 'अब ऑफ़लाइन पढ़ें',
      href: null,
      readAt: null,
      createdAt: new Date().toISOString(),
    };
    expect(notificationTitle('hi', legacy)).toBe('नई सुविधा');
    expect(notificationTitle('en', legacy)).toBe(STRINGS.en.notificationFallbackTitle);
    expect(notificationBody('en', legacy)).toBeNull();
  });
});

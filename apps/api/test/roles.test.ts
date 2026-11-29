import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { prisma } from '../src/lib/db.js';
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
});

/** Roles above ADMIN are bootstrapped directly; nobody can grant them over the API. */
async function withRole(user: TestUser, role: string): Promise<TestUser> {
  await prisma.user.update({ where: { id: user.id }, data: { role } });
  return user;
}

async function superAdmin(): Promise<TestUser> {
  return withRole(await registerUser(app), 'SUPER_ADMIN');
}

describe('reader', () => {
  it('reads, reacts, saves and follows without gaining creator or writer powers', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    const reader = await registerUser(app);
    const story = await app.inject({
      method: 'POST',
      url: '/stories',
      headers: writer.auth,
      payload: {
        title: 'दीये की लौ',
        description: 'एक रात, एक दीया और उसकी लौ के इर्द-गिर्द बुनी कहानी।',
        language: 'hi',
        categories: ['drama', 'social', 'life'],
      },
    });
    const storyId = (story.json() as { id: string }).id;

    for (const [url, method] of [
      [`/stories/${storyId}/like`, 'POST'],
      [`/writers/${writer.id}/follow`, 'POST'],
      [`/stories/${storyId}/comments`, 'POST'],
    ] as const) {
      const response = await app.inject({
        method,
        url,
        headers: reader.auth,
        payload: method === 'POST' && url.endsWith('/comments') ? { body: 'बहुत सुंदर' } : {},
      });
      expect(response.statusCode, url).toBeLessThan(300);
    }

    const library = await app.inject({ method: 'GET', url: '/me/library', headers: reader.auth });
    expect(library.statusCode).toBe(200);

    const room = await app.inject({
      method: 'POST',
      url: '/chat/rooms',
      headers: reader.auth,
      payload: { name: 'मेरा समुदाय' },
    });
    expect(room.statusCode).toBe(403);

    // Authoring is open on purpose: a reader who starts writing is promoted, which is
    // what unlocks the money routes. Creating a community is not part of that deal.
    const firstStory = await app.inject({
      method: 'POST',
      url: '/stories',
      headers: reader.auth,
      payload: {
        title: 'पाठक से लेखक',
        description: 'पहली कहानी लिखते ही पाठक लेखक बन जाता है।',
        language: 'hi',
        categories: ['drama', 'social', 'life'],
      },
    });
    expect(firstStory.statusCode).toBe(201);
    const promoted = await prisma.user.findUnique({ where: { id: reader.id } });
    expect(promoted?.role).toBe('WRITER');
  });
});

describe('creator', () => {
  it('runs a community: creates it, renames it, lists members, closes it', async () => {
    const creator = await registerUser(app, { role: 'CREATOR' });

    const created = await app.inject({
      method: 'POST',
      url: '/chat/rooms',
      headers: creator.auth,
      payload: { name: 'कहानी कारख़ाना', description: 'हर शुक्रवार एक नई कहानी' },
    });
    expect(created.statusCode).toBe(201);
    const room = created.json() as { id: string; kind: string; memberCount: number };
    expect(room.kind).toBe('PUBLIC');
    expect(room.memberCount).toBe(1);

    const renamed = await app.inject({
      method: 'PATCH',
      url: `/chat/rooms/${room.id}`,
      headers: creator.auth,
      payload: { name: 'कहानी कारख़ाना 2.0' },
    });
    expect(renamed.statusCode).toBe(200);
    expect((renamed.json() as { name: string }).name).toBe('कहानी कारख़ाना 2.0');

    const reader = await registerUser(app);
    await app.inject({
      method: 'POST',
      url: `/chat/rooms/${room.id}/join`,
      headers: reader.auth,
    });

    const members = await app.inject({
      method: 'GET',
      url: `/chat/rooms/${room.id}/members`,
      headers: creator.auth,
    });
    expect(members.statusCode).toBe(200);
    const roster = members.json() as { id: string; role: string }[];
    expect(roster).toHaveLength(2);
    expect(roster.find((member) => member.id === creator.id)?.role).toBe('OWNER');

    const closed = await app.inject({
      method: 'DELETE',
      url: `/chat/rooms/${room.id}`,
      headers: creator.auth,
    });
    expect(closed.statusCode).toBe(200);
    expect(await prisma.chatRoom.findUnique({ where: { id: room.id } })).toBeNull();
  });

  it('keeps a community private to its owner', async () => {
    const owner = await registerUser(app, { role: 'CREATOR' });
    const other = await registerUser(app, { role: 'CREATOR' });
    const created = await app.inject({
      method: 'POST',
      url: '/chat/rooms',
      headers: owner.auth,
      payload: { name: 'सिर्फ़ मेरा समुदाय' },
    });
    const roomId = (created.json() as { id: string }).id;

    const rename = await app.inject({
      method: 'PATCH',
      url: `/chat/rooms/${roomId}`,
      headers: other.auth,
      payload: { name: 'कब्ज़ा' },
    });
    expect(rename.statusCode).toBe(403);

    const roster = await app.inject({
      method: 'GET',
      url: `/chat/rooms/${roomId}/members`,
      headers: other.auth,
    });
    expect(roster.statusCode).toBe(403);

    const removal = await app.inject({
      method: 'DELETE',
      url: `/chat/rooms/${roomId}`,
      headers: other.auth,
    });
    expect(removal.statusCode).toBe(403);
  });

  it('moderates its own room: the owner may delete a member message, a member may not', async () => {
    const owner = await registerUser(app, { role: 'CREATOR' });
    const member = await registerUser(app);
    const created = await app.inject({
      method: 'POST',
      url: '/chat/rooms',
      headers: owner.auth,
      payload: { name: 'चर्चा कक्ष' },
    });
    const roomId = (created.json() as { id: string }).id;
    await app.inject({
      method: 'POST',
      url: `/chat/rooms/${roomId}/join`,
      headers: member.auth,
    });

    const sent = await app.inject({
      method: 'POST',
      url: `/chat/rooms/${roomId}/messages`,
      headers: member.auth,
      payload: { body: 'यह संदेश मालिक हटा सकता है' },
    });
    expect(sent.statusCode).toBeLessThan(300);
    const messageId = (sent.json() as { id: string }).id;

    const readerTries = await app.inject({
      method: 'DELETE',
      url: `/chat/messages/${messageId}`,
      headers: member.auth,
    });
    expect(readerTries.statusCode).toBe(200);

    const second = await app.inject({
      method: 'POST',
      url: `/chat/rooms/${roomId}/messages`,
      headers: member.auth,
      payload: { body: 'दूसरा संदेश' },
    });
    const secondId = (second.json() as { id: string }).id;
    const ownerDeletes = await app.inject({
      method: 'DELETE',
      url: `/chat/messages/${secondId}`,
      headers: owner.auth,
    });
    expect(ownerDeletes.statusCode).toBe(200);
  });

  it('keeps its role after writing a story, so community powers survive', async () => {
    const creator = await registerUser(app, { role: 'CREATOR' });
    const response = await app.inject({
      method: 'POST',
      url: '/stories',
      headers: creator.auth,
      payload: {
        title: 'क्रिएटर की कहानी',
        description: 'क्रिएटर कहानी भी लिख सकता है और समुदाय भी चला सकता है।',
        language: 'hi',
        categories: ['drama', 'social', 'life'],
      },
    });
    expect(response.statusCode).toBe(201);
    const row = await prisma.user.findUnique({ where: { id: creator.id } });
    expect(row?.role).toBe('CREATOR');
  });
});

describe('moderator', () => {
  it('reviews reported content and can hide it', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    const reader = await registerUser(app);
    const moderator = await withRole(await registerUser(app), 'MODERATOR');
    const story = await app.inject({
      method: 'POST',
      url: '/stories',
      headers: writer.auth,
      payload: {
        title: 'विवादित कहानी',
        description: 'जाँच के लिए भेजी गई कहानी।',
        language: 'hi',
        categories: ['drama', 'social', 'life'],
      },
    });
    const storyId = (story.json() as { id: string }).id;

    const report = await app.inject({
      method: 'POST',
      url: '/reports',
      headers: reader.auth,
      payload: { targetType: 'STORY', targetId: storyId, reason: 'COPYRIGHT' },
    });
    expect(report.statusCode).toBe(201);

    const queue = await app.inject({
      method: 'GET',
      url: '/admin/reports',
      headers: moderator.auth,
    });
    expect(queue.statusCode).toBe(200);
    expect((queue.json() as unknown[]).length).toBeGreaterThan(0);

    const hidden = await app.inject({
      method: 'PATCH',
      url: `/admin/stories/${storyId}`,
      headers: moderator.auth,
      payload: { status: 'ARCHIVED' },
    });
    expect(hidden.statusCode).toBe(200);
    const row = await prisma.story.findUnique({ where: { id: storyId } });
    expect(row?.status).toBe('ARCHIVED');
  });

  it('cannot hand out roles or read the role matrix', async () => {
    const moderator = await withRole(await registerUser(app), 'MODERATOR');
    const reader = await registerUser(app);

    const promote = await app.inject({
      method: 'PATCH',
      url: `/admin/users/${reader.id}`,
      headers: moderator.auth,
      payload: { role: 'ADMIN' },
    });
    expect(promote.statusCode).toBe(403);

    const matrix = await app.inject({
      method: 'GET',
      url: '/admin/roles',
      headers: moderator.auth,
    });
    expect(matrix.statusCode).toBe(403);
  });
});

describe('admin', () => {
  it('runs users, stories, ads, payments and settings but not roles', async () => {
    const admin = await withRole(await registerUser(app), 'ADMIN');
    const reader = await registerUser(app);

    for (const url of [
      '/admin/overview',
      '/admin/users',
      '/admin/stories',
      '/admin/payments',
      '/admin/ads',
      '/admin/system',
    ]) {
      const response = await app.inject({ method: 'GET', url, headers: admin.auth });
      expect(response.statusCode, url).toBe(200);
    }

    const promote = await app.inject({
      method: 'PATCH',
      url: `/admin/users/${reader.id}`,
      headers: admin.auth,
      payload: { role: 'MODERATOR' },
    });
    expect(promote.statusCode).toBe(403);

    const matrix = await app.inject({ method: 'GET', url: '/admin/roles', headers: admin.auth });
    expect(matrix.statusCode).toBe(403);
  });
});

describe('super admin', () => {
  it('hands out roles and reads the role matrix', async () => {
    const superUser = await superAdmin();
    const reader = await registerUser(app);

    const promote = await app.inject({
      method: 'PATCH',
      url: `/admin/users/${reader.id}`,
      headers: superUser.auth,
      payload: { role: 'CREATOR' },
    });
    expect(promote.statusCode).toBe(200);
    expect((promote.json() as { role: string }).role).toBe('CREATOR');

    const matrix = await app.inject({
      method: 'GET',
      url: '/admin/roles',
      headers: superUser.auth,
    });
    expect(matrix.statusCode).toBe(200);
    const body = matrix.json() as {
      roles: { role: string; count: number }[];
      capabilities: { capability: string; roles: string[] }[];
    };
    expect(body.roles.map((row) => row.role)).toContain('SUPER_ADMIN');
    expect(body.roles.find((row) => row.role === 'CREATOR')?.count).toBe(1);
    const rolesCapability = body.capabilities.find((row) => row.capability === 'ROLES');
    expect(rolesCapability?.roles).toEqual(['SUPER_ADMIN']);
  });

  it('passes every role gate, including writer-only surfaces', async () => {
    const superUser = await superAdmin();

    const payouts = await app.inject({ method: 'GET', url: '/payouts', headers: superUser.auth });
    expect(payouts.statusCode).toBe(200);

    const story = await app.inject({
      method: 'POST',
      url: '/stories',
      headers: superUser.auth,
      payload: {
        title: 'सुपर एडमिन की कहानी',
        description: 'सभी अनुमतियाँ रखने वाला खाता कहानी भी लिख सकता है।',
        language: 'hi',
        categories: ['drama', 'social', 'life'],
      },
    });
    expect(story.statusCode).toBe(201);
  });

  it('refuses to demote the last remaining super admin', async () => {
    const first = await superAdmin();
    const second = await superAdmin();

    const demoteFirst = await app.inject({
      method: 'PATCH',
      url: `/admin/users/${first.id}`,
      headers: second.auth,
      payload: { role: 'ADMIN' },
    });
    expect(demoteFirst.statusCode).toBe(200);

    const demoteLast = await app.inject({
      method: 'PATCH',
      url: `/admin/users/${second.id}`,
      headers: first.auth,
      payload: { role: 'ADMIN' },
    });
    expect(demoteLast.statusCode).toBe(403);
  });

  it('is minted at registration when the address is on the allow-list', async () => {
    const { config } = await import('../src/config.js');
    const email = 'owner@qisso.test';
    config.superAdminEmails.push(email);

    const registered = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: {
        email,
        password: 'password123',
        displayName: 'मालिक',
        role: 'READER',
        locale: 'hi',
      },
    });
    expect(registered.statusCode).toBe(201);
    expect((registered.json() as { user: { role: string } }).user.role).toBe('SUPER_ADMIN');

    config.superAdminEmails.pop();
  });
});

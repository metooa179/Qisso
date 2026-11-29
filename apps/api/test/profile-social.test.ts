import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { prisma } from '../src/lib/db.js';
import {
  addChapter,
  createStory,
  makeApp,
  publishStory,
  registerUser,
  resetDb,
  type TestUser,
} from './helpers.js';

let app: FastifyInstance;

beforeAll(async () => {
  app = await makeApp();
});
afterAll(async () => {
  await app.close();
});
beforeEach(async () => {
  await resetDb();
});

interface ProfileBody {
  id: string;
  displayName: string;
  username: string | null;
  bio: string | null;
  coverUrl: string | null;
  country: string | null;
  profileVisibility: 'PUBLIC' | 'PRIVATE';
  followerCount: number;
  followingCount: number;
  storyCount: number;
  postCount: number;
  totalLikes: number;
  isFollowing: boolean;
  isRequested: boolean;
  canViewContent: boolean;
  isSelf: boolean;
}

async function patchMe(user: TestUser, payload: Record<string, unknown>) {
  return app.inject({ method: 'PATCH', url: '/me', headers: user.auth, payload });
}

async function profile(id: string, viewer?: TestUser): Promise<ProfileBody> {
  const response = await app.inject({
    method: 'GET',
    url: `/users/${id}`,
    ...(viewer ? { headers: viewer.auth } : {}),
  });
  expect(response.statusCode).toBe(200);
  return response.json() as ProfileBody;
}

async function follow(user: TestUser, id: string) {
  const response = await app.inject({
    method: 'POST',
    url: `/users/${id}/follow`,
    headers: user.auth,
  });
  expect(response.statusCode).toBe(200);
  return response.json() as { following: boolean; requested: boolean; followerCount: number };
}

async function publishStoryFor(user: TestUser, title: string) {
  const story = await createStory(app, user, { title });
  await addChapter(app, user, story.id, { publish: true });
  await publishStory(app, user, story.id);
  return story;
}

describe('profile identity', () => {
  it('saves handle, bio, country, cover and visibility', async () => {
    const user = await registerUser(app);
    const response = await patchMe(user, {
      username: 'Meera.Writes',
      bio: 'कहानियाँ लिखती हूँ।',
      country: 'in',
      coverUrl: 'https://cdn.qisso.test/cover.jpg',
      profileVisibility: 'PRIVATE',
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { username: string; country: string; bio: string };
    // Stored lowercase and uppercase respectively, so a reader never sees two
    // spellings of one handle or one country.
    expect(body.username).toBe('meera.writes');
    expect(body.country).toBe('IN');
    expect(body.bio).toBe('कहानियाँ लिखती हूँ।');

    const view = await profile(user.id, user);
    expect(view.profileVisibility).toBe('PRIVATE');
    expect(view.coverUrl).toBe('https://cdn.qisso.test/cover.jpg');
  });

  it('rejects a handle someone else already holds', async () => {
    const first = await registerUser(app);
    const second = await registerUser(app);
    expect((await patchMe(first, { username: 'katha.kar' })).statusCode).toBe(200);

    const response = await patchMe(second, { username: 'katha.kar' });
    expect(response.statusCode).toBe(409);
    expect((response.json() as { error: { code: string } }).error.code).toBe('username_taken');
  });

  it('rejects handles that break the pattern and keeps the old one', async () => {
    const user = await registerUser(app);
    await patchMe(user, { username: 'good.handle' });

    for (const bad of ['9starts.with.digit', 'has space', 'ab', 'x'.repeat(25)]) {
      const response = await patchMe(user, { username: bad });
      expect(response.statusCode).toBe(400);
    }
    const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row.username).toBe('good.handle');
  });

  it('counts posts and likes on the profile', async () => {
    const writer = await registerUser(app);
    await publishStoryFor(writer, 'गिनती की कहानी');
    await prisma.story.updateMany({ where: { authorId: writer.id }, data: { likeCount: 7 } });
    await app.inject({
      method: 'POST',
      url: '/posts',
      headers: writer.auth,
      payload: { body: 'आज की पहली पोस्ट' },
    });

    const view = await profile(writer.id, writer);
    expect(view.storyCount).toBe(1);
    expect(view.postCount).toBe(1);
    expect(view.totalLikes).toBe(7);
  });
});

describe('private profiles', () => {
  it('hides the shelf until a request is accepted', async () => {
    const owner = await registerUser(app);
    const reader = await registerUser(app);
    await patchMe(owner, { profileVisibility: 'PRIVATE' });
    await publishStoryFor(owner, 'निजी कहानी');

    const before = await profile(owner.id, reader);
    expect(before.canViewContent).toBe(false);
    expect(before.profileVisibility).toBe('PRIVATE');

    const storiesBefore = await app.inject({
      method: 'GET',
      url: `/users/${owner.id}/stories`,
      headers: reader.auth,
    });
    expect((storiesBefore.json() as { items: unknown[] }).items).toEqual([]);

    const asked = await follow(reader, owner.id);
    expect(asked).toEqual({ following: false, requested: true, followerCount: 0 });

    const pending = await profile(owner.id, reader);
    expect(pending.isRequested).toBe(true);
    expect(pending.canViewContent).toBe(false);
    expect(pending.followerCount).toBe(0);

    const requests = await app.inject({
      method: 'GET',
      url: '/me/follow-requests',
      headers: owner.auth,
    });
    const list = requests.json() as { items: Array<{ id: string }> };
    expect(list.items.map((row) => row.id)).toEqual([reader.id]);

    const accepted = await app.inject({
      method: 'POST',
      url: `/me/follow-requests/${reader.id}`,
      headers: owner.auth,
      payload: { action: 'ACCEPT' },
    });
    expect(accepted.statusCode).toBe(200);

    const after = await profile(owner.id, reader);
    expect(after.canViewContent).toBe(true);
    expect(after.isFollowing).toBe(true);
    expect(after.followerCount).toBe(1);

    const storiesAfter = await app.inject({
      method: 'GET',
      url: `/users/${owner.id}/stories`,
      headers: reader.auth,
    });
    expect((storiesAfter.json() as { items: unknown[] }).items).toHaveLength(1);
  });

  it('drops the edge when the owner declines', async () => {
    const owner = await registerUser(app);
    const reader = await registerUser(app);
    await patchMe(owner, { profileVisibility: 'PRIVATE' });
    await follow(reader, owner.id);

    const declined = await app.inject({
      method: 'POST',
      url: `/me/follow-requests/${reader.id}`,
      headers: owner.auth,
      payload: { action: 'DECLINE' },
    });
    expect(declined.statusCode).toBe(200);
    expect((declined.json() as { status: string }).status).toBe('DECLINED');

    expect(await prisma.follow.count({ where: { followingId: owner.id } })).toBe(0);
    expect((await profile(owner.id, owner)).followerCount).toBe(0);
  });

  it('still lets the owner and admins read their own private shelf', async () => {
    const owner = await registerUser(app);
    const admin = await registerUser(app);
    // Registration only mints reader-facing roles; promotion is an admin action.
    await prisma.user.update({ where: { id: admin.id }, data: { role: 'ADMIN' } });
    await patchMe(owner, { profileVisibility: 'PRIVATE' });

    expect((await profile(owner.id, owner)).canViewContent).toBe(true);
    expect((await profile(owner.id, admin)).canViewContent).toBe(true);
  });

  it('keeps public follows instant and counts them once', async () => {
    const writer = await registerUser(app);
    const reader = await registerUser(app);
    const first = await follow(reader, writer.id);
    expect(first).toEqual({ following: true, requested: false, followerCount: 1 });

    // The same call again unfollows; a toggle has no separate delete verb.
    const second = await follow(reader, writer.id);
    expect(second).toEqual({ following: false, requested: false, followerCount: 0 });
  });

  it('hides a private author’s posts from strangers', async () => {
    const owner = await registerUser(app);
    const reader = await registerUser(app);
    await app.inject({
      method: 'POST',
      url: '/posts',
      headers: owner.auth,
      payload: { body: 'सिर्फ़ फ़ॉलोअर के लिए' },
    });
    await patchMe(owner, { profileVisibility: 'PRIVATE' });

    const strangerView = await app.inject({
      method: 'GET',
      url: `/posts?authorId=${owner.id}`,
      headers: reader.auth,
    });
    expect(strangerView.json()).toEqual([]);

    const ownView = await app.inject({
      method: 'GET',
      url: `/posts?authorId=${owner.id}`,
      headers: owner.auth,
    });
    expect(ownView.json()).toHaveLength(1);
  });
});

describe('blocks', () => {
  it('hides both profiles and cuts the follow edges', async () => {
    const a = await registerUser(app);
    const b = await registerUser(app);
    await follow(a, b.id);

    const blocked = await app.inject({
      method: 'POST',
      url: `/users/${b.id}/block`,
      headers: a.auth,
    });
    expect(blocked.statusCode).toBe(200);

    const hiddenFromBlocker = await app.inject({
      method: 'GET',
      url: `/users/${b.id}`,
      headers: a.auth,
    });
    expect(hiddenFromBlocker.statusCode).toBe(404);

    // The blocked side gets the same 404: it must not learn that it was blocked.
    const hiddenFromBlocked = await app.inject({
      method: 'GET',
      url: `/users/${a.id}`,
      headers: b.auth,
    });
    expect(hiddenFromBlocked.statusCode).toBe(404);

    expect(await prisma.follow.count()).toBe(0);
  });

  it('refuses a follow and a direct message across a block', async () => {
    const a = await registerUser(app);
    const b = await registerUser(app);
    await app.inject({ method: 'POST', url: `/users/${b.id}/block`, headers: a.auth });

    const followAttempt = await app.inject({
      method: 'POST',
      url: `/users/${a.id}/follow`,
      headers: b.auth,
    });
    expect(followAttempt.statusCode).toBe(404);

    const chatAttempt = await app.inject({
      method: 'POST',
      url: '/chat/direct',
      headers: b.auth,
      payload: { userId: a.id },
    });
    expect(chatAttempt.statusCode).toBe(403);
    expect((chatAttempt.json() as { error: { code: string } }).error.code).toBe('blocked');
  });

  it('lists blocks and lets the blocker undo one', async () => {
    const a = await registerUser(app);
    const b = await registerUser(app);
    await app.inject({ method: 'POST', url: `/users/${b.id}/block`, headers: a.auth });

    const list = await app.inject({ method: 'GET', url: '/me/blocks', headers: a.auth });
    const items = (list.json() as { items: Array<{ id: string }> }).items;
    expect(items.map((row) => row.id)).toEqual([b.id]);

    await app.inject({ method: 'DELETE', url: `/users/${b.id}/block`, headers: a.auth });
    const after = await app.inject({ method: 'GET', url: '/me/blocks', headers: a.auth });
    expect((after.json() as { items: unknown[] }).items).toEqual([]);
    expect((await profile(b.id, a)).id).toBe(b.id);
  });

  it('rejects blocking yourself', async () => {
    const user = await registerUser(app);
    const response = await app.inject({
      method: 'POST',
      url: `/users/${user.id}/block`,
      headers: user.auth,
    });
    expect(response.statusCode).toBe(400);
  });
});

describe('reporting a profile', () => {
  it('files a USER report into the moderation queue', async () => {
    const reporter = await registerUser(app);
    const target = await registerUser(app);

    const response = await app.inject({
      method: 'POST',
      url: '/reports',
      headers: reporter.auth,
      payload: {
        targetType: 'USER',
        targetId: target.id,
        reason: 'ABUSE',
        details: 'धमकी भरे संदेश भेज रहे हैं',
      },
    });
    expect(response.statusCode).toBe(201);

    const row = await prisma.report.findFirstOrThrow({ where: { targetId: target.id } });
    expect(row.targetType).toBe('USER');
    expect(row.reason).toBe('ABUSE');
    expect(row.status).toBe('OPEN');
  });
});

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

async function publish(user: TestUser, title: string): Promise<{ id: string; slug: string }> {
  const story = await createStory(app, user, { title });
  await addChapter(app, user, story.id, { publish: true });
  await publishStory(app, user, story.id);
  return story;
}

async function get<T>(url: string, viewer?: TestUser): Promise<T> {
  const response = await app.inject({
    method: 'GET',
    url,
    ...(viewer ? { headers: viewer.auth } : {}),
  });
  expect(response.statusCode).toBe(200);
  return response.json() as T;
}

interface ProfileBody {
  id: string;
  displayName: string;
  role: string;
  followerCount: number;
  followingCount: number;
  storyCount: number;
  totalReads: number;
  isFollowing: boolean;
  isSelf: boolean;
}

interface ListBody {
  items: Array<{
    id: string;
    displayName: string;
    followerCount: number;
    storyCount: number;
    isFollowing: boolean;
    isSelf: boolean;
  }>;
  nextCursor: string | null;
}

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

describe('public profiles', () => {
  it('serves a reader profile with its counters', async () => {
    const reader = await registerUser(app, { displayName: 'रीडर रानी' });
    const writer = await registerUser(app, { role: 'WRITER' });
    await prisma.follow.create({ data: { followerId: reader.id, followingId: writer.id } });

    const body = await get<ProfileBody>(`/users/${reader.id}`, writer);
    expect(body.displayName).toBe('रीडर रानी');
    expect(body.role).toBe('READER');
    expect(body.followingCount).toBe(1);
    expect(body.followerCount).toBe(0);
    expect(body.storyCount).toBe(0);
    expect(body.isSelf).toBe(false);
  });

  it('counts only published stories and their reads', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    const published = await publish(writer, 'प्रकाशित कहानी');
    await createStory(app, writer, { title: 'ड्राफ़्ट कहानी' });
    await prisma.story.update({ where: { id: published.id }, data: { readCount: 42 } });

    const body = await get<ProfileBody>(`/users/${writer.id}`);
    expect(body.storyCount).toBe(1);
    expect(body.totalReads).toBe(42);
  });

  it('reports isSelf for the owner and isFollowing for a viewer', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    const reader = await registerUser(app);

    const mine = await get<ProfileBody>(`/users/${writer.id}`, writer);
    expect(mine.isSelf).toBe(true);

    const before = await get<ProfileBody>(`/users/${writer.id}`, reader);
    expect(before.isFollowing).toBe(false);

    await app.inject({
      method: 'POST',
      url: `/writers/${writer.id}/follow`,
      headers: reader.auth,
    });
    const after = await get<ProfileBody>(`/users/${writer.id}`, reader);
    expect(after.isFollowing).toBe(true);
    expect(after.followerCount).toBe(1);
  });

  it('hides missing and soft-deleted accounts', async () => {
    const reader = await registerUser(app);
    await prisma.user.update({
      where: { id: reader.id },
      data: { deletedAt: new Date() },
    });

    for (const url of [`/users/${reader.id}`, `/users/${reader.id}/followers`, '/users/nope']) {
      const response = await app.inject({ method: 'GET', url });
      expect(response.statusCode).toBe(404);
    }
  });
});

describe('follower and following lists', () => {
  it('lists followers with counters a reader can follow back from', async () => {
    const writer = await registerUser(app, { role: 'WRITER', displayName: 'लेखक जी' });
    const fanA = await registerUser(app, { displayName: 'फ़ैन अ' });
    const fanB = await registerUser(app, { displayName: 'फ़ैन ब' });
    const viewer = await registerUser(app);

    await prisma.follow.createMany({
      data: [
        { followerId: fanA.id, followingId: writer.id },
        { followerId: fanB.id, followingId: writer.id },
        { followerId: writer.id, followingId: fanB.id },
      ],
    });
    await publish(fanB, 'फ़ैन की कहानी');
    await prisma.follow.create({ data: { followerId: viewer.id, followingId: fanA.id } });

    const body = await get<ListBody>(`/users/${writer.id}/followers`, viewer);
    expect(body.items).toHaveLength(2);
    const a = body.items.find((row) => row.id === fanA.id);
    const b = body.items.find((row) => row.id === fanB.id);
    expect(a?.isFollowing).toBe(true);
    expect(a?.isSelf).toBe(false);
    expect(b?.storyCount).toBe(1);
    expect(b?.followerCount).toBe(1);
  });

  it('lists who a reader follows, reader and writer alike', async () => {
    const reader = await registerUser(app);
    const writer = await registerUser(app, { role: 'WRITER' });
    const other = await registerUser(app);

    await prisma.follow.createMany({
      data: [
        { followerId: reader.id, followingId: writer.id },
        { followerId: reader.id, followingId: other.id },
      ],
    });

    const body = await get<ListBody>(`/users/${reader.id}/following`, reader);
    expect(body.items.map((row) => row.id).sort()).toEqual([writer.id, other.id].sort());
    expect(body.items.every((row) => row.isSelf === false)).toBe(true);
  });

  it('pages with a cursor so long lists stay cheap', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    for (let index = 0; index < 5; index += 1) {
      const fan = await registerUser(app, { displayName: `फ़ैन ${index}` });
      await prisma.follow.create({ data: { followerId: fan.id, followingId: writer.id } });
    }

    const first = await get<ListBody>(`/users/${writer.id}/followers?limit=2`);
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).toBeTruthy();

    const second = await get<ListBody>(
      `/users/${writer.id}/followers?limit=2&cursor=${first.nextCursor}`,
    );
    expect(second.items).toHaveLength(2);
    const ids = new Set([...first.items, ...second.items].map((row) => row.id));
    expect(ids.size).toBe(4);
  });

  it('rejects a cursor that was not issued by the API', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    const response = await app.inject({
      method: 'GET',
      url: `/users/${writer.id}/followers?cursor=@@@`,
    });
    expect(response.statusCode).toBe(400);
  });
});

describe('profile stories', () => {
  it('returns only published works, newest first', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    const older = await publish(writer, 'पुरानी कहानी');
    const newer = await publish(writer, 'नई कहानी');
    await createStory(app, writer, { title: 'निजी ड्राफ़्ट' });
    await prisma.story.update({
      where: { id: older.id },
      data: { publishedAt: new Date(Date.now() - 86_400_000) },
    });

    const body = await get<{ items: Array<{ id: string }> }>(`/users/${writer.id}/stories`);
    expect(body.items.map((row) => row.id)).toEqual([newer.id, older.id]);
  });
});

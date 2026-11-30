import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NotificationPreferenceView, NotificationView } from '@qisso/shared';
import { prisma } from '../src/lib/db.js';
import { addChapter, createStory, makeApp, registerUser, resetDb, type TestUser } from './helpers.js';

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

async function staff(role: 'ADMIN' | 'WRITER'): Promise<TestUser> {
  const user = await registerUser(app, role === 'WRITER' ? { role } : {});
  if (role === 'ADMIN') await prisma.user.update({ where: { id: user.id }, data: { role } });
  return user;
}

function inboxOf(user: TestUser) {
  return app.inject({ method: 'GET', url: '/notifications', headers: user.auth });
}

async function items(user: TestUser): Promise<NotificationView[]> {
  const response = await inboxOf(user);
  expect(response.statusCode).toBe(200);
  return response.json() as NotificationView[];
}

/** Fire-and-forget notifications land after the response, so give them a tick. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 50));
}

describe('notification inbox', () => {
  it('labels each row with the category its type belongs to', async () => {
    const writer = await staff('WRITER');
    const story = await createStory(app, writer);
    const reader = await registerUser(app);

    await app.inject({
      method: 'POST',
      url: `/stories/${story.id}/like`,
      headers: reader.auth,
    });
    await settle();

    const rows = await items(writer);
    expect(rows[0]?.type).toBe('STORY_LIKE');
    expect(rows[0]?.category).toBe('like');
  });

  it('filters by category and by unread', async () => {
    const writer = await staff('WRITER');
    const story = await createStory(app, writer);
    const reader = await registerUser(app);

    await app.inject({ method: 'POST', url: `/stories/${story.id}/like`, headers: reader.auth });
    await app.inject({
      method: 'POST',
      url: `/stories/${story.id}/comments`,
      headers: reader.auth,
      payload: { body: 'बहुत सुंदर कहानी' },
    });
    await settle();

    const likes = await app.inject({
      method: 'GET',
      url: '/notifications?category=like',
      headers: writer.auth,
    });
    expect((likes.json() as NotificationView[]).map((row) => row.type)).toEqual(['STORY_LIKE']);

    const comments = await app.inject({
      method: 'GET',
      url: '/notifications?category=comment',
      headers: writer.auth,
    });
    expect((comments.json() as NotificationView[]).map((row) => row.type)).toEqual(['STORY_COMMENT']);

    const unknown = await app.inject({
      method: 'GET',
      url: '/notifications?category=nonsense',
      headers: writer.auth,
    });
    expect(unknown.statusCode).toBe(400);

    await app.inject({ method: 'POST', url: '/notifications/read-all', headers: writer.auth });
    const unread = await app.inject({
      method: 'GET',
      url: '/notifications?unreadOnly=true',
      headers: writer.auth,
    });
    expect((unread.json() as unknown[]).length).toBe(0);
  });

  it('counts the bell badge without loading the inbox', async () => {
    const writer = await staff('WRITER');
    const story = await createStory(app, writer);
    const reader = await registerUser(app);
    await app.inject({ method: 'POST', url: `/stories/${story.id}/like`, headers: reader.auth });
    await settle();

    const summary = await app.inject({
      method: 'GET',
      url: '/notifications/summary',
      headers: writer.auth,
    });
    expect(summary.json()).toEqual({ unread: 1, total: 1 });
  });

  it('deletes only the rows the reader has already seen', async () => {
    const writer = await staff('WRITER');
    const story = await createStory(app, writer);
    const reader = await registerUser(app);
    await app.inject({ method: 'POST', url: `/stories/${story.id}/like`, headers: reader.auth });
    await settle();

    const [row] = await items(writer);
    await app.inject({
      method: 'POST',
      url: `/notifications/${row!.id}/read`,
      headers: writer.auth,
    });
    await app.inject({
      method: 'POST',
      url: `/stories/${story.id}/comments`,
      headers: reader.auth,
      payload: { body: 'दूसरी टिप्पणी' },
    });
    await settle();

    const cleared = await app.inject({
      method: 'DELETE',
      url: '/notifications/read',
      headers: writer.auth,
    });
    expect((cleared.json() as { removed: number }).removed).toBe(1);
    expect((await items(writer)).length).toBe(1);
  });
});

describe('notification preferences', () => {
  it('starts with every switch on', async () => {
    const reader = await registerUser(app);
    const response = await app.inject({
      method: 'GET',
      url: '/notifications/preferences',
      headers: reader.auth,
    });
    const prefs = response.json() as NotificationPreferenceView;
    expect(prefs.pushEnabled).toBe(true);
    expect(prefs.categories.like).toEqual({ inApp: true, push: true });
    expect(prefs.categories.announcement.inApp).toBe(true);
  });

  it('keeps the switches that were not in the patch', async () => {
    const reader = await registerUser(app);
    await app.inject({
      method: 'PATCH',
      url: '/notifications/preferences',
      headers: reader.auth,
      payload: { categories: { like: { inApp: false } } },
    });
    const response = await app.inject({
      method: 'PATCH',
      url: '/notifications/preferences',
      headers: reader.auth,
      payload: { categories: { comment: { inApp: false } }, pushEnabled: false },
    });
    const prefs = response.json() as NotificationPreferenceView;
    expect(prefs.categories.like).toEqual({ inApp: false, push: true });
    expect(prefs.categories.comment).toEqual({ inApp: false, push: true });
    expect(prefs.pushEnabled).toBe(false);
    expect(prefs.categories.follow.inApp).toBe(true);
  });

  it('stops writing rows for a muted category', async () => {
    const writer = await staff('WRITER');
    const story = await createStory(app, writer);
    const reader = await registerUser(app);
    await app.inject({
      method: 'PATCH',
      url: '/notifications/preferences',
      headers: writer.auth,
      payload: { categories: { like: { inApp: false } } },
    });

    await app.inject({ method: 'POST', url: `/stories/${story.id}/like`, headers: reader.auth });
    await app.inject({
      method: 'POST',
      url: `/stories/${story.id}/comments`,
      headers: reader.auth,
      payload: { body: 'टिप्पणी' },
    });
    await settle();

    const rows = await items(writer);
    expect(rows.map((row) => row.type)).toEqual(['STORY_COMMENT']);
  });

  it('leaves the inbox alone when only push is muted', async () => {
    const writer = await staff('WRITER');
    const story = await createStory(app, writer);
    const reader = await registerUser(app);
    await app.inject({
      method: 'PATCH',
      url: '/notifications/preferences',
      headers: writer.auth,
      payload: { pushEnabled: false },
    });

    await app.inject({ method: 'POST', url: `/stories/${story.id}/like`, headers: reader.auth });
    await settle();
    expect((await items(writer)).map((row) => row.type)).toEqual(['STORY_LIKE']);
  });
});

describe('reply notifications', () => {
  it('tells the parent author, not the story author', async () => {
    const writer = await staff('WRITER');
    const story = await createStory(app, writer);
    const first = await registerUser(app);
    const second = await registerUser(app);

    const comment = await app.inject({
      method: 'POST',
      url: `/stories/${story.id}/comments`,
      headers: first.auth,
      payload: { body: 'पहली टिप्पणी' },
    });
    const parentId = (comment.json() as { id: string }).id;

    const reply = await app.inject({
      method: 'POST',
      url: `/stories/${story.id}/comments`,
      headers: second.auth,
      payload: { body: 'जवाब', parentId },
    });
    expect(reply.statusCode).toBe(201);
    const view = reply.json() as { parentId: string | null; replyTo: string | null };
    expect(view.parentId).toBe(parentId);
    const firstRow = await prisma.user.findUniqueOrThrow({
      where: { id: first.id },
      select: { displayName: true },
    });
    expect(view.replyTo).toBe(firstRow.displayName);
    await settle();

    const parentInbox = await items(first);
    expect(parentInbox[0]?.type).toBe('COMMENT_REPLY');
    expect(parentInbox[0]?.category).toBe('reply');
    // The writer already got the top-level comment; a reply is not their news.
    expect((await items(writer)).map((row) => row.type)).toEqual(['STORY_COMMENT']);
  });

  it('treats a parent id from another story as a new thread', async () => {
    const writer = await staff('WRITER');
    const one = await createStory(app, writer, { title: 'कहानी एक' });
    const two = await createStory(app, writer, { title: 'कहानी दो' });
    const reader = await registerUser(app);

    const comment = await app.inject({
      method: 'POST',
      url: `/stories/${one.id}/comments`,
      headers: reader.auth,
      payload: { body: 'टिप्पणी' },
    });
    const foreign = (comment.json() as { id: string }).id;

    const reply = await app.inject({
      method: 'POST',
      url: `/stories/${two.id}/comments`,
      headers: reader.auth,
      payload: { body: 'जवाब', parentId: foreign },
    });
    // The id is not a comment on this story, so nobody gets a stray notification.
    expect(reply.statusCode).toBe(201);
    expect((reply.json() as { parentId: string | null }).parentId).toBeNull();
  });
});

describe('chapter and story fan-out', () => {
  it('rings the bell of every accepted follower when a chapter goes live', async () => {
    const writer = await staff('WRITER');
    const follower = await registerUser(app);
    const story = await createStory(app, writer);
    await prisma.follow.create({
      data: { followerId: follower.id, followingId: writer.id, status: 'ACCEPTED' },
    });

    await addChapter(app, writer, story.id, { title: 'दूसरा अध्याय', publish: true });
    await settle();

    const rows = await items(follower);
    expect(rows[0]?.type).toBe('NEW_CHAPTER');
    expect(rows[0]?.category).toBe('chapter');
  });

  it('announces a story once it leaves draft', async () => {
    const writer = await staff('WRITER');
    const follower = await registerUser(app);
    const story = await createStory(app, writer);
    await prisma.follow.create({
      data: { followerId: follower.id, followingId: writer.id, status: 'ACCEPTED' },
    });
    await addChapter(app, writer, story.id, { publish: true });
    await app.inject({ method: 'POST', url: '/notifications/read-all', headers: follower.auth });

    await app.inject({ method: 'POST', url: `/stories/${story.id}/publish`, headers: writer.auth });
    await settle();

    const rows = await items(follower);
    expect(rows[0]?.type).toBe('STORY_UPDATE');
    expect(rows[0]?.category).toBe('story');
  });
});

describe('admin announcement campaigns', () => {
  it('previews reach and records how many devices were pushed', async () => {
    const admin = await staff('ADMIN');
    await registerUser(app, { role: 'WRITER' });
    await registerUser(app);

    const preview = await app.inject({
      method: 'GET',
      url: '/admin/broadcast/preview?segment=writers',
      headers: admin.auth,
    });
    expect(preview.json()).toEqual({ segment: 'writers', recipients: 1 });

    const sent = await app.inject({
      method: 'POST',
      url: '/admin/broadcast',
      headers: admin.auth,
      payload: { title: 'नई सुविधा', body: 'अब ऑफ़लाइन पढ़ें', segment: 'writers' },
    });
    expect(sent.statusCode).toBe(200);
    // Tests never reach Expo, so nothing was pushed while the inbox row still landed.
    expect(sent.json()).toMatchObject({ recipients: 1, pushed: 0 });

    const history = await app.inject({
      method: 'GET',
      url: '/admin/broadcasts',
      headers: admin.auth,
    });
    const [row] = history.json() as Array<{ recipients: number; pushed: number }>;
    expect(row).toMatchObject({ recipients: 1, pushed: 0 });
  });

  it('tags announcements so a reader can mute them', async () => {
    const admin = await staff('ADMIN');
    const writer = await staff('WRITER');
    await app.inject({
      method: 'PATCH',
      url: '/notifications/preferences',
      headers: writer.auth,
      payload: { categories: { announcement: { inApp: false } } },
    });

    const sent = await app.inject({
      method: 'POST',
      url: '/admin/broadcast',
      headers: admin.auth,
      payload: { title: 'घोषणा', body: 'सूचना', segment: 'writers' },
    });
    expect((sent.json() as { recipients: number }).recipients).toBe(0);
    expect((await items(writer)).length).toBe(0);
  });
});

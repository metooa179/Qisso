import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { prisma } from '../src/lib/db.js';
import {
  addChapter,
  createStory,
  makeApp,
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
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb();
});

/** Signup only mints readers and writers, so staff roles are promoted directly. */
async function staff(role: 'MODERATOR' | 'SUPPORT' | 'ADMIN'): Promise<TestUser> {
  const user = await registerUser(app);
  await prisma.user.update({ where: { id: user.id }, data: { role } });
  return user;
}

function report(user: TestUser, payload: Record<string, unknown>) {
  return app.inject({ method: 'POST', url: '/reports', headers: user.auth, payload });
}

function get(user: TestUser, url: string) {
  return app.inject({ method: 'GET', url, headers: user.auth });
}

function act(user: TestUser, reportId: string, payload: Record<string, unknown>) {
  return app.inject({
    method: 'PATCH',
    url: `/admin/reports/${reportId}`,
    headers: user.auth,
    payload,
  });
}

describe('what a reader can report (PRD §34)', () => {
  it('files a story, a chapter, a comment, a post and a profile', async () => {
    const writer = await registerUser(app);
    const reader = await registerUser(app);
    const story = await createStory(app, writer);
    const chapter = await addChapter(app, writer, story.id);

    const post = await app.inject({
      method: 'POST',
      url: '/posts',
      headers: writer.auth,
      payload: { body: 'आज की पोस्ट' },
    });
    expect(post.statusCode).toBe(201);
    const postId = (post.json() as { id: string }).id;

    const comment = await app.inject({
      method: 'POST',
      url: `/stories/${story.id}/comments`,
      headers: writer.auth,
      payload: { body: 'यह टिप्पणी रिपोर्ट होगी' },
    });
    expect(comment.statusCode).toBe(201);
    const commentId = (comment.json() as { id: string }).id;

    const targets: Array<[string, string, string]> = [
      ['STORY', story.id, 'COPYRIGHT'],
      ['CHAPTER', chapter.id, 'PLAGIARISM'],
      ['COMMENT', commentId, 'ABUSE'],
      ['POST', postId, 'SPAM'],
      ['USER', writer.id, 'IMPERSONATION'],
    ];
    for (const [targetType, targetId, reason] of targets) {
      const response = await report(reader, { targetType, targetId, reason, details: 'जाँच कीजिए' });
      expect(response.statusCode, `${targetType} report`).toBe(201);
      expect((response.json() as { status: string }).status).toBe('OPEN');
    }

    expect(await prisma.report.count()).toBe(targets.length);
  });

  it('files a chat message and a group as members', async () => {
    const owner = await registerUser(app);
    const member = await registerUser(app);

    const room = await app.inject({
      method: 'POST',
      url: '/chat/rooms',
      headers: owner.auth,
      payload: { kind: 'GROUP', name: 'कहानी गली', description: 'चर्चा' },
    });
    expect(room.statusCode).toBe(201);
    const roomId = (room.json() as { id: string }).id;

    const joined = await app.inject({
      method: 'POST',
      url: `/chat/rooms/${roomId}/members`,
      headers: owner.auth,
      payload: { userId: member.id },
    });
    expect([200, 201]).toContain(joined.statusCode);

    const message = await app.inject({
      method: 'POST',
      url: `/chat/rooms/${roomId}/messages`,
      headers: owner.auth,
      payload: { body: 'यह मैसेज रिपोर्ट होगा' },
    });
    expect(message.statusCode).toBe(201);
    const messageId = (message.json() as { id: string }).id;

    const messageReport = await report(member, {
      targetType: 'MESSAGE',
      targetId: messageId,
      reason: 'ABUSE',
    });
    expect(messageReport.statusCode).toBe(201);

    const roomReport = await app.inject({
      method: 'POST',
      url: `/chat/rooms/${roomId}/report`,
      headers: member.auth,
      payload: { reason: 'HATE_SPEECH' },
    });
    expect(roomReport.statusCode).toBe(201);
  });

  it('keeps a description and refuses a category that does not fit the surface', async () => {
    const writer = await registerUser(app);
    const reader = await registerUser(app);
    const story = await createStory(app, writer);

    const withDetails = await report(reader, {
      targetType: 'STORY',
      targetId: story.id,
      reason: 'COPYRIGHT',
      details: 'यह मेरी कहानी है, अध्याय 3 तक शब्द-दर-शब्द कॉपी है।',
    });
    expect(withDetails.statusCode).toBe(201);
    const stored = await prisma.report.findFirstOrThrow({ where: { targetId: story.id } });
    expect(stored.details).toContain('शब्द-दर-शब्द');

    // Copyright is a story/chapter category, not something a chat message can carry.
    const message = await report(reader, {
      targetType: 'USER',
      targetId: writer.id,
      reason: 'COPYRIGHT',
    });
    expect(message.statusCode).toBe(400);
  });

  it('rejects a report on content that does not exist, on your own work, and a duplicate', async () => {
    const writer = await registerUser(app);
    const reader = await registerUser(app);
    const story = await createStory(app, writer);

    expect(
      (await report(reader, { targetType: 'STORY', targetId: 'no-such-story', reason: 'SPAM' }))
        .statusCode,
    ).toBe(404);

    expect(
      (await report(writer, { targetType: 'STORY', targetId: story.id, reason: 'SPAM' })).statusCode,
    ).toBe(400);

    expect(
      (await report(reader, { targetType: 'STORY', targetId: story.id, reason: 'SPAM' })).statusCode,
    ).toBe(201);
    const duplicate = await report(reader, {
      targetType: 'STORY',
      targetId: story.id,
      reason: 'ABUSE',
    });
    expect(duplicate.statusCode).toBe(409);
    expect((duplicate.json() as { error: { code: string } }).error.code).toBe('already_reported');
  });

  it('refuses reports from a signed-out visitor', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/reports',
      payload: { targetType: 'USER', targetId: 'x', reason: 'SPAM' },
    });
    expect(response.statusCode).toBe(401);
  });
});

describe('report status is visible to the reporter (PRD §34)', () => {
  it('shows my own reports with their status and never the moderator note', async () => {
    const writer = await registerUser(app);
    const reader = await registerUser(app);
    const moderator = await staff('MODERATOR');
    const title = 'चुराई हुई कहानी';
    const story = await createStory(app, writer, { title });

    const created = await report(reader, {
      targetType: 'STORY',
      targetId: story.id,
      reason: 'PLAGIARISM',
      details: 'दूसरी कहानी से उठाई गई है',
    });
    const reportId = (created.json() as { id: string }).id;

    const mine = await get(reader, '/me/reports');
    expect(mine.statusCode).toBe(200);
    const rows = mine.json() as Array<{ id: string; status: string; targetPreview: { title: string } }>;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe('OPEN');
    expect(rows[0]?.targetPreview.title).toBe(title);

    await act(moderator, reportId, { action: 'REJECT', note: 'internal note' });

    const after = (await get(reader, '/me/reports')).json() as Array<Record<string, unknown>>;
    expect(after[0]?.status).toBe('REJECTED');
    expect(JSON.stringify(after[0])).not.toContain('internal note');
  });

  it('tells the reporter the outcome in their inbox', async () => {
    const writer = await registerUser(app);
    const reader = await registerUser(app);
    const moderator = await staff('MODERATOR');
    const story = await createStory(app, writer);

    const created = await report(reader, {
      targetType: 'STORY',
      targetId: story.id,
      reason: 'ADULT',
    });
    const reportId = (created.json() as { id: string }).id;
    await act(moderator, reportId, { action: 'RESOLVE', note: 'taken down' });

    const inbox = await get(reader, '/notifications');
    const rows = inbox.json() as Array<{ titleKey: string }>;
    expect(rows.some((row) => row.titleKey === 'notifReportResolved')).toBe(true);
  });
});

describe('the admin review queue (PRD §34)', () => {
  it('lists the queue with a preview, filterable by status, category and surface', async () => {
    const writer = await registerUser(app);
    const reader = await registerUser(app);
    const moderator = await staff('MODERATOR');
    const title = 'साझा कहानी';
    const story = await createStory(app, writer, { title });

    const storyReport = await report(reader, {
      targetType: 'STORY',
      targetId: story.id,
      reason: 'COPYRIGHT',
      details: 'कॉपी है',
    });
    const userReport = await report(reader, {
      targetType: 'USER',
      targetId: writer.id,
      reason: 'SPAM',
    });

    const queue = await get(moderator, '/admin/reports');
    expect(queue.statusCode).toBe(200);
    const rows = queue.json() as Array<{
      id: string;
      targetPreview: { kind: string; title: string; author: { displayName: string } | null };
      targetReportCount: number;
    }>;
    expect(rows).toHaveLength(2);
    const storyRow = rows.find((row) => row.id === (storyReport.json() as { id: string }).id);
    expect(storyRow?.targetPreview.kind).toBe('STORY');
    expect(storyRow?.targetPreview.title).toBe(title);
    expect(storyRow?.targetPreview.author?.displayName).toBeTruthy();

    const onlyUsers = await get(moderator, '/admin/reports?targetType=USER');
    expect((onlyUsers.json() as Array<{ id: string }>).map((row) => row.id)).toEqual([
      (userReport.json() as { id: string }).id,
    ]);

    const onlyCopyright = await get(moderator, '/admin/reports?reason=COPYRIGHT');
    expect(onlyCopyright.json()).toHaveLength(1);

    // A closed report leaves the default queue but stays on record.
    await act(moderator, (userReport.json() as { id: string }).id, { action: 'REJECT' });
    expect((await get(moderator, '/admin/reports')).json()).toHaveLength(1);
    const rejected = await get(moderator, '/admin/reports?status=REJECTED');
    expect(rejected.json()).toHaveLength(1);
  });

  it('opens one report with the target, the reviewer and the sibling reports', async () => {
    const writer = await registerUser(app);
    const first = await registerUser(app);
    const second = await registerUser(app);
    const moderator = await staff('MODERATOR');
    const title = 'बार-बार रिपोर्ट हुई कहानी';
    const story = await createStory(app, writer, { title });

    const a = await report(first, { targetType: 'STORY', targetId: story.id, reason: 'PLAGIARISM' });
    await report(second, { targetType: 'STORY', targetId: story.id, reason: 'ABUSE' });
    const id = (a.json() as { id: string }).id;

    await act(moderator, id, { action: 'CLAIM' });

    const detail = await get(moderator, `/admin/reports/${id}`);
    expect(detail.statusCode).toBe(200);
    const body = detail.json() as {
      status: string;
      targetReportCount: number;
      reviewedBy: { id: string } | null;
      history: Array<{ reason: string }>;
      targetPreview: { title: string };
    };
    expect(body.status).toBe('IN_REVIEW');
    expect(body.reviewedBy?.id).toBe(moderator.id);
    expect(body.targetReportCount).toBe(2);
    expect(body.history).toHaveLength(1);
    expect(body.history[0]?.reason).toBe('ABUSE');
    expect(body.targetPreview.title).toBe(title);
  });

  it('summarises the queue for the panel header', async () => {
    const writer = await registerUser(app);
    const reader = await registerUser(app);
    const moderator = await staff('MODERATOR');
    const story = await createStory(app, writer);

    await report(reader, { targetType: 'STORY', targetId: story.id, reason: 'SPAM' });
    const second = await report(reader, {
      targetType: 'USER',
      targetId: writer.id,
      reason: 'ABUSE',
    });
    await act(moderator, (second.json() as { id: string }).id, { action: 'RESOLVE' });

    const summary = await get(moderator, '/admin/reports/summary');
    expect(summary.statusCode).toBe(200);
    const body = summary.json() as {
      counts: Record<string, number>;
      byReason: Array<{ reason: string; count: number }>;
      oldestOpenHours: number | null;
    };
    expect(body.counts.OPEN).toBe(1);
    expect(body.counts.RESOLVED).toBe(1);
    expect(body.counts.REJECTED).toBe(0);
    expect(body.byReason).toEqual([{ reason: 'SPAM', count: 1 }]);
    expect(body.oldestOpenHours).toBe(0);
  });

  it('takes the content down when the reviewer resolves with a takedown', async () => {
    const writer = await registerUser(app);
    const reader = await registerUser(app);
    const moderator = await staff('MODERATOR');
    const story = await createStory(app, writer);
    const chapter = await addChapter(app, writer, story.id);

    const created = await report(reader, {
      targetType: 'CHAPTER',
      targetId: chapter.id,
      reason: 'ADULT',
    });
    const resolved = await act(moderator, (created.json() as { id: string }).id, {
      action: 'RESOLVE',
      note: 'explicit content',
      hideTarget: true,
    });
    expect(resolved.statusCode).toBe(200);
    expect((resolved.json() as { status: string }).status).toBe('RESOLVED');

    const stored = await prisma.chapter.findUniqueOrThrow({ where: { id: chapter.id } });
    expect(stored.status).toBe('DRAFT');
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'REPORT_RESOLVE', targetId: chapter.id },
    });
    expect(audit?.actorId).toBe(moderator.id);
  });

  it('keeps rejected and resolved reports on record', async () => {
    const writer = await registerUser(app);
    const reader = await registerUser(app);
    const moderator = await staff('MODERATOR');
    const story = await createStory(app, writer);

    const first = await report(reader, { targetType: 'STORY', targetId: story.id, reason: 'SPAM' });
    await act(moderator, (first.json() as { id: string }).id, { action: 'REJECT', note: 'not spam' });

    const other = await registerUser(app);
    const second = await report(other, {
      targetType: 'USER',
      targetId: writer.id,
      reason: 'ABUSE',
    });
    await act(moderator, (second.json() as { id: string }).id, {
      action: 'RESOLVE',
      note: 'warning sent',
    });

    const closed = await prisma.report.findMany({ orderBy: { createdAt: 'asc' } });
    expect(closed).toHaveLength(2);
    expect(closed.map((row) => row.status)).toEqual(['REJECTED', 'RESOLVED']);
    expect(closed.every((row) => row.reviewedBy === moderator.id)).toBe(true);
    expect(closed.every((row) => row.resolvedAt !== null)).toBe(true);
    expect(closed.map((row) => row.adminNote)).toEqual(['not spam', 'warning sent']);
  });

  it('keeps the queue away from readers and support staff', async () => {
    const reader = await registerUser(app);
    const support = await staff('SUPPORT');

    expect((await get(reader, '/admin/reports')).statusCode).toBe(403);
    expect((await get(support, '/admin/reports')).statusCode).toBe(403);
    expect((await get(reader, '/admin/reports/summary')).statusCode).toBe(403);
  });

  it('still honours the older DISMISS / HIDE_TARGET vocabulary', async () => {
    const writer = await registerUser(app);
    const reader = await registerUser(app);
    const moderator = await staff('MODERATOR');
    const story = await createStory(app, writer);

    const created = await report(reader, { targetType: 'STORY', targetId: story.id, reason: 'SPAM' });
    const id = (created.json() as { id: string }).id;

    const dismissed = await act(moderator, id, { action: 'DISMISS', note: 'no issue' });
    expect(dismissed.statusCode).toBe(200);
    expect((dismissed.json() as { status: string }).status).toBe('REJECTED');

    const second = await registerUser(app);
    const again = await report(second, {
      targetType: 'STORY',
      targetId: story.id,
      reason: 'SPAM',
    });
    const hidden = await act(moderator, (again.json() as { id: string }).id, {
      action: 'HIDE_TARGET',
      note: 'spam ring',
    });
    expect(hidden.statusCode).toBe(200);
    expect((hidden.json() as { status: string }).status).toBe('RESOLVED');
    const stored = await prisma.story.findUniqueOrThrow({ where: { id: story.id } });
    expect(stored.status).toBe('REMOVED');
  });
});

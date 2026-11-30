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

/**
 * PRD §45: the categories that must be reportable, a copyright complaint that a
 * rights holder can file without an account, the author's answer, and putting a
 * work back when the claim was wrong.
 */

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

async function staff(role: 'ADMIN' | 'SUPER_ADMIN' | 'MODERATOR' = 'MODERATOR'): Promise<TestUser> {
  const user = await registerUser(app);
  await prisma.user.update({ where: { id: user.id }, data: { role } });
  return user;
}

const NOTICE = {
  claimantName: 'Rights Holder',
  claimantEmail: 'rights@example.com',
  claimantStatement: 'This chapter is a copy of my book "Adha Adhura", published by Rajkamal in 2019.',
  goodFaith: true as const,
  accuracy: true as const,
};

describe('reportable categories (PRD §45)', () => {
  it('offers threats, illegal content and fraud as reasons', async () => {
    const author = await registerUser(app);
    const story = await createStory(app, author);
    const user = await registerUser(app);

    const threats = await app.inject({
      method: 'POST',
      url: '/reports',
      headers: user.auth,
      payload: { targetType: 'STORY', targetId: story.id, reason: 'THREATS' },
    });
    expect(threats.statusCode, threats.body).toBe(201);

    // One open report per reporter per target, so each category gets its own work.
    const otherStory = await createStory(app, author);
    const illegal = await app.inject({
      method: 'POST',
      url: '/reports',
      headers: user.auth,
      payload: { targetType: 'STORY', targetId: otherStory.id, reason: 'ILLEGAL' },
    });
    expect(illegal.statusCode).toBe(201);

    const scammer = await registerUser(app);
    const fraud = await app.inject({
      method: 'POST',
      url: '/reports',
      headers: user.auth,
      payload: { targetType: 'USER', targetId: scammer.id, reason: 'FRAUD' },
    });
    expect(fraud.statusCode).toBe(201);
  });

  it('still refuses a reason that does not apply to the target', async () => {
    const user = await registerUser(app);
    const res = await app.inject({
      method: 'POST',
      url: '/reports',
      headers: user.auth,
      payload: { targetType: 'USER', targetId: user.id, reason: 'PLAGIARISM' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('report_reason_mismatch');
  });
});

describe('copyright notices (PRD §45)', () => {
  it('accepts a notice from someone with no account and queues it', async () => {
    const author = await registerUser(app);
    const story = await createStory(app, author);

    const res = await app.inject({
      method: 'POST',
      url: '/copyright/notices',
      payload: { ...NOTICE, targetType: 'STORY', targetId: story.id },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().duplicate).toBe(false);

    const row = await prisma.report.findUnique({ where: { id: res.json().id } });
    expect(row).toMatchObject({
      reason: 'COPYRIGHT',
      targetType: 'STORY',
      targetId: story.id,
      reporterId: null,
      claimantName: NOTICE.claimantName,
      claimantEmail: NOTICE.claimantEmail,
      status: 'OPEN',
    });
  });

  it('refuses a notice without the good-faith statement', async () => {
    const author = await registerUser(app);
    const story = await createStory(app, author);
    const { goodFaith: _dropped, ...withoutOath } = NOTICE;
    const res = await app.inject({
      method: 'POST',
      url: '/copyright/notices',
      payload: { ...withoutOath, targetType: 'STORY', targetId: story.id },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('validation_failed');
  });

  it('refuses a notice that names a work that does not exist', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/copyright/notices',
      payload: { ...NOTICE, targetType: 'STORY', targetId: 'does-not-exist' },
    });
    expect(res.statusCode).toBe(404);
  });

  it('does not queue the same claimant twice for one work', async () => {
    const author = await registerUser(app);
    const story = await createStory(app, author);

    const first = await app.inject({
      method: 'POST',
      url: '/copyright/notices',
      payload: { ...NOTICE, targetType: 'STORY', targetId: story.id },
    });
    const second = await app.inject({
      method: 'POST',
      url: '/copyright/notices',
      payload: { ...NOTICE, targetType: 'STORY', targetId: story.id },
    });

    expect(second.statusCode).toBe(200);
    expect(second.json()).toMatchObject({ duplicate: true, id: first.json().id });
    expect(await prisma.report.count({ where: { reason: 'COPYRIGHT' } })).toBe(1);
  });

  it('shows the claim in the moderation queue', async () => {
    const author = await registerUser(app);
    const story = await createStory(app, author);
    const created = await app.inject({
      method: 'POST',
      url: '/copyright/notices',
      payload: { ...NOTICE, targetType: 'STORY', targetId: story.id },
    });

    const moderator = await staff();
    const detail = await app.inject({
      method: 'GET',
      url: `/admin/reports/${created.json().id}`,
      headers: moderator.auth,
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().claimant).toMatchObject({
      name: NOTICE.claimantName,
      email: NOTICE.claimantEmail,
    });
    expect(detail.json().reporter).toBeNull();
    expect(detail.json().targetPreview.title).toBeTruthy();
  });

  it('takes the work down, tells the author, then reinstates it when the claim fails', async () => {
    const author = await registerUser(app);
    const story = await createStory(app, author);
    await addChapter(app, author, story.id);
    await publishStory(app, author, story.id);
    const created = await app.inject({
      method: 'POST',
      url: '/copyright/notices',
      payload: { ...NOTICE, targetType: 'STORY', targetId: story.id },
    });
    const reportId = created.json().id as string;

    const moderator = await staff();
    const takedown = await app.inject({
      method: 'PATCH',
      url: `/admin/reports/${reportId}`,
      headers: moderator.auth,
      payload: { action: 'RESOLVE', hideTarget: true, note: 'Copy confirmed' },
    });
    expect(takedown.statusCode).toBe(200);

    const hidden = await prisma.story.findUnique({ where: { id: story.id } });
    expect(hidden?.status).toBe('REMOVED');

    // The author hears about it, and the report remembers what it overwrote.
    const notice = await prisma.notification.findFirst({
      where: { userId: author.id, titleKey: 'notifCopyrightTakedown' },
    });
    expect(notice).toBeTruthy();
    expect((await prisma.report.findUnique({ where: { id: reportId } }))?.restoreState).toBe(
      'ONGOING',
    );

    const reinstated = await app.inject({
      method: 'PATCH',
      url: `/admin/reports/${reportId}`,
      headers: moderator.auth,
      payload: { action: 'REINSTATE', note: 'Claim withdrawn' },
    });
    expect(reinstated.statusCode).toBe(200);

    const back = await prisma.story.findUnique({ where: { id: story.id } });
    expect(back?.status).toBe('ONGOING');
  });

  it('refuses to reinstate a report that never took anything down', async () => {
    const author = await registerUser(app);
    const story = await createStory(app, author);
    const created = await app.inject({
      method: 'POST',
      url: '/copyright/notices',
      payload: { ...NOTICE, targetType: 'STORY', targetId: story.id },
    });

    const moderator = await staff();
    const res = await app.inject({
      method: 'PATCH',
      url: `/admin/reports/${created.json().id}`,
      headers: moderator.auth,
      payload: { action: 'REINSTATE' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('nothing_to_restore');
  });

  it('keeps a counter-notice from anyone but the author', async () => {
    const author = await registerUser(app);
    const story = await createStory(app, author);
    const created = await app.inject({
      method: 'POST',
      url: '/copyright/notices',
      payload: { ...NOTICE, targetType: 'STORY', targetId: story.id },
    });
    const reportId = created.json().id as string;

    const stranger = await registerUser(app);
    const refused = await app.inject({
      method: 'POST',
      url: `/reports/${reportId}/counter-notice`,
      headers: stranger.auth,
      payload: { statement: 'This is my own original work, written in 2021 in Nagpur.' },
    });
    expect(refused.statusCode).toBe(403);

    const answered = await app.inject({
      method: 'POST',
      url: `/reports/${reportId}/counter-notice`,
      headers: author.auth,
      payload: { statement: 'This is my own original work, written in 2021 in Nagpur.' },
    });
    expect(answered.statusCode).toBe(200);
    expect(answered.json().status).toBe('IN_REVIEW');

    const again = await app.inject({
      method: 'POST',
      url: `/reports/${reportId}/counter-notice`,
      headers: author.auth,
      payload: { statement: 'Sending this a second time should not overwrite the first.' },
    });
    expect(again.statusCode).toBe(409);
  });

  it('records the decision in the audit log', async () => {
    const author = await registerUser(app);
    const story = await createStory(app, author);
    const created = await app.inject({
      method: 'POST',
      url: '/copyright/notices',
      payload: { ...NOTICE, targetType: 'STORY', targetId: story.id },
    });
    const reportId = created.json().id as string;

    const moderator = await staff();
    await app.inject({
      method: 'PATCH',
      url: `/admin/reports/${reportId}`,
      headers: moderator.auth,
      payload: { action: 'RESOLVE', hideTarget: true },
    });
    await app.inject({
      method: 'PATCH',
      url: `/admin/reports/${reportId}`,
      headers: moderator.auth,
      payload: { action: 'REINSTATE' },
    });

    const actions = await prisma.auditLog.findMany({ orderBy: { createdAt: 'asc' } });
    expect(actions.map((row) => row.action)).toEqual(
      expect.arrayContaining(['REPORT_RESOLVE', 'REPORT_REINSTATE']),
    );
  });
});

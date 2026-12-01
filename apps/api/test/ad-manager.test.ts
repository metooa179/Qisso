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
  seedStoryWithPremiumChapter,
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

async function adminAuth(): Promise<{ authorization: string }> {
  const admin = await registerUser(app);
  await prisma.user.update({ where: { id: admin.id }, data: { role: 'ADMIN' } });
  return admin.auth;
}

async function writerStory() {
  const writer = await registerUser(app, { role: 'WRITER' });
  const story = await createStory(app, writer);
  const chapter = await addChapter(app, writer, story.id);
  await publishStory(app, writer, story.id);
  return { writer, story, chapter };
}

describe('ad config', () => {
  it('hands every client the placements, units and settings it needs to mount ads', async () => {
    const response = await app.inject({ method: 'GET', url: '/ads/config' });
    expect(response.statusCode).toBe(200);
    const config = response.json() as {
      settings: { revSharePercent: number; rewardedPerDay: number };
      networks: Array<{ key: string; enabled: boolean }>;
      placements: Array<{ key: string; enabled: boolean; formats: string[] }>;
      units: Array<{ unitId: string | null }>;
    };

    expect(config.settings.revSharePercent).toBeGreaterThan(0);
    expect(config.settings.rewardedPerDay).toBeGreaterThan(0);
    expect(config.networks.map((row) => row.key)).toContain('admob');
    expect(config.placements.map((row) => row.key)).toEqual(
      expect.arrayContaining(['home-feed', 'explore', 'chapter-end', 'rewarded', 'app-open']),
    );
    expect(config.placements.every((row) => row.formats.length > 0)).toBe(true);
    expect(config.units.every((row) => row.unitId !== undefined)).toBe(true);
  });

  it('keeps admin writes away from readers', async () => {
    const reader = await registerUser(app);
    const response = await app.inject({
      method: 'PATCH',
      url: '/admin/ads/settings',
      headers: reader.auth,
      payload: { revSharePercent: 90 },
    });
    expect(response.statusCode).toBe(403);
  });
});

describe('admin ad manager', () => {
  it('clamps and saves the global settings, then reports them back', async () => {
    const auth = await adminAuth();
    const saved = await app.inject({
      method: 'PATCH',
      url: '/admin/ads/settings',
      headers: auth,
      payload: { revSharePercent: 150, rewardedPerDay: 7, interstitialEveryNChapters: 0 },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({
      revSharePercent: 100,
      rewardedPerDay: 7,
      interstitialEveryNChapters: 1,
    });

    const config = await app.inject({ method: 'GET', url: '/ads/config' });
    expect((config.json() as { settings: { rewardedPerDay: number } }).settings.rewardedPerDay).toBe(7);
  });

  it('switches a placement off and stops counting its impressions', async () => {
    const auth = await adminAuth();
    const off = await app.inject({
      method: 'PATCH',
      url: '/admin/ads/placements',
      headers: auth,
      payload: { key: 'chapter-end', enabled: false },
    });
    expect(off.statusCode).toBe(200);

    const event = await app.inject({
      method: 'POST',
      url: '/ads/event',
      payload: { placement: 'chapter-end', format: 'banner', network: 'admob' },
    });
    expect(event.json()).toEqual({ status: 'skipped', reason: 'placement_disabled' });
    expect(await prisma.adImpression.count()).toBe(0);
  });

  it('refuses a placement without any format left', async () => {
    const auth = await adminAuth();
    const response = await app.inject({
      method: 'PATCH',
      url: '/admin/ads/placements',
      headers: auth,
      payload: { key: 'explore', formats: [] },
    });
    expect(response.statusCode).toBe(400);
  });

  it('stores one unit per network, placement and format and removes it on request', async () => {
    const auth = await adminAuth();
    const saved = await app.inject({
      method: 'POST',
      url: '/admin/ads/units',
      headers: auth,
      payload: { network: 'admob', placement: 'chapter-end', format: 'banner', unitId: 'ca-app-pub-1/2' },
    });
    expect(saved.statusCode).toBe(200);
    const unit = saved.json() as { id: string; unitId: string };
    expect(unit.unitId).toBe('ca-app-pub-1/2');

    const config = await app.inject({ method: 'GET', url: '/ads/config' });
    expect((config.json() as { units: Array<{ unitId: string }> }).units).toContainEqual(
      expect.objectContaining({ unitId: 'ca-app-pub-1/2' }),
    );

    const removed = await app.inject({
      method: 'DELETE',
      url: `/admin/ads/units/${unit.id}`,
      headers: auth,
    });
    expect(removed.statusCode).toBe(200);
    expect(await prisma.adUnit.count()).toBe(0);
  });

  it('books network revenue and reports the writer share per story', async () => {
    const auth = await adminAuth();
    const { writer, story } = await writerStory();
    // Without the badge gate every writer shares in ad revenue, which is the
    // path this test exercises.
    await app.inject({
      method: 'PATCH',
      url: '/admin/ads/settings',
      headers: auth,
      payload: { writerEligibility: false },
    });
    await app.inject({
      method: 'POST',
      url: '/ads/event',
      payload: {
        placement: 'chapter-end',
        format: 'native',
        storyId: story.id,
        network: 'admob',
      },
    });

    const booked = await app.inject({
      method: 'POST',
      url: '/admin/ads/revenue',
      headers: auth,
      payload: {
        network: 'admob',
        day: new Date().toISOString().slice(0, 10),
        impressions: 1,
        clicks: 0,
        revenuePaise: 100000,
      },
    });
    expect(booked.statusCode).toBe(200);

    const earnings = await app.inject({
      method: 'GET',
      url: '/me/ad-earnings',
      headers: writer.auth,
    });
    expect(earnings.statusCode).toBe(200);
    const body = earnings.json() as {
      impressions: number;
      providerRevenuePaise: number;
      writerRevenuePaise: number;
      sharePercent: number;
      byStory: Array<{ storyId: string; revenuePaise: number }>;
    };
    expect(body.impressions).toBe(1);
    expect(body.providerRevenuePaise).toBe(100000);
    expect(body.writerRevenuePaise).toBe(Math.round((100000 * body.sharePercent) / 100));
    expect(body.byStory[0]).toMatchObject({ storyId: story.id });
  });
});

describe('writer ad controls', () => {
  it('lets the author switch ads off for the story and for a single chapter', async () => {
    const { writer, story, chapter } = await writerStory();

    const off = await app.inject({
      method: 'PATCH',
      url: `/stories/${story.id}/ads`,
      headers: writer.auth,
      payload: { adsEnabled: false, rewardedAdsEnabled: false },
    });
    expect(off.statusCode).toBe(200);
    expect(off.json()).toEqual({ adsEnabled: false, rewardedAdsEnabled: false });

    const chapterOff = await app.inject({
      method: 'PATCH',
      url: `/chapters/${chapter.id}/ads`,
      headers: writer.auth,
      payload: { adEligible: false },
    });
    expect(chapterOff.statusCode).toBe(200);
    expect(chapterOff.json()).toEqual({ id: chapter.id, adEligible: false });

    const settings = await app.inject({
      method: 'GET',
      url: `/stories/${story.id}/ads`,
      headers: writer.auth,
    });
    const body = settings.json() as {
      adsEnabled: boolean;
      chapters: Array<{ id: string; adEligible: boolean }>;
    };
    expect(body.adsEnabled).toBe(false);
    expect(body.chapters[0]).toMatchObject({ id: chapter.id, adEligible: false });

    const event = await app.inject({
      method: 'POST',
      url: '/ads/event',
      payload: { placement: 'chapter-end', format: 'native', storyId: story.id },
    });
    expect(event.json()).toEqual({ status: 'skipped', reason: 'writer_disabled' });
  });

  it('refuses a stranger and a non-boolean chapter flag', async () => {
    const { story, chapter } = await writerStory();
    const stranger = await registerUser(app);

    const storyPatch = await app.inject({
      method: 'PATCH',
      url: `/stories/${story.id}/ads`,
      headers: stranger.auth,
      payload: { adsEnabled: false },
    });
    expect(storyPatch.statusCode).toBe(403);

    const chapterPatch = await app.inject({
      method: 'PATCH',
      url: `/chapters/${chapter.id}/ads`,
      headers: stranger.auth,
      payload: { adEligible: 'no' },
    });
    expect(chapterPatch.statusCode).toBe(400);
  });
});

describe('rewarded eligibility', () => {
  it('explains every reason a reader cannot watch an ad for a chapter', async () => {
    const { writer, story, premiumChapterId } = await seedStoryWithPremiumChapter(app);
    const reader = await registerUser(app);
    const chapter = { id: premiumChapterId };

    const allowed = await app.inject({
      method: 'GET',
      url: `/ads/reward-eligibility/${chapter.id}`,
      headers: reader.auth,
    });
    expect(allowed.json()).toMatchObject({ allowed: true, reason: null, grantedToday: 0 });

    const freeChapter = await prisma.chapter.findFirstOrThrow({
      where: { storyId: story.id, isPremium: false },
      orderBy: { index: 'asc' },
    });
    const free = await app.inject({
      method: 'GET',
      url: `/ads/reward-eligibility/${freeChapter.id}`,
      headers: reader.auth,
    });
    expect(free.json()).toMatchObject({ allowed: false, reason: 'chapter_is_free' });

    await app.inject({
      method: 'PATCH',
      url: `/stories/${story.id}/ads`,
      headers: writer.auth,
      payload: { adsEnabled: false },
    });
    const writerOff = await app.inject({
      method: 'GET',
      url: `/ads/reward-eligibility/${chapter.id}`,
      headers: reader.auth,
    });
    expect(writerOff.json()).toMatchObject({ allowed: false, reason: 'writer_disabled' });

    const auth = await adminAuth();
    await app.inject({
      method: 'PATCH',
      url: `/stories/${story.id}/ads`,
      headers: writer.auth,
      payload: { adsEnabled: true },
    });
    await app.inject({
      method: 'PATCH',
      url: '/admin/ads/placements',
      headers: auth,
      payload: { key: 'rewarded', enabled: false },
    });
    const placementOff = await app.inject({
      method: 'GET',
      url: `/ads/reward-eligibility/${chapter.id}`,
      headers: reader.auth,
    });
    expect(placementOff.json()).toMatchObject({ allowed: false, reason: 'placement_disabled' });
  });

  it('stops at the daily cap an admin sets', async () => {
    const { story, premiumChapterId } = await seedStoryWithPremiumChapter(app);
    const reader = await registerUser(app);
    const auth = await adminAuth();
    await app.inject({
      method: 'PATCH',
      url: '/admin/ads/settings',
      headers: auth,
      payload: { rewardedPerDay: 1 },
    });
    await prisma.adRewardClaim.create({
      data: {
        userId: reader.id,
        chapterId: premiumChapterId,
        storyId: story.id,
        verified: true,
        verifiedAt: new Date(),
      },
    });

    const response = await app.inject({
      method: 'GET',
      url: `/ads/reward-eligibility/${premiumChapterId}`,
      headers: reader.auth,
    });
    expect(response.json()).toMatchObject({
      allowed: false,
      reason: 'daily_limit',
      grantedToday: 1,
      limitPerDay: 1,
    });

  });
});

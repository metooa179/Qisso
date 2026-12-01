import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { AD_NETWORKS, AD_PLACEMENTS, type AdManagerReport, type StoryAdSettings, type WriterAdEarnings } from '@qisso/shared';
import { prisma } from '../../lib/db.js';
import { isUniqueViolation } from '../../lib/db.js';
import { config } from '../../config.js';
import { isFreshTimestamp, loadSsvKeys, parseSsvQuery, verifySsvQuery } from '../../lib/admobSsv.js';
import { recordSecurityEvent } from '../../lib/securityEvents.js';
import { audit, requireCapability } from '../../lib/admin.js';
import { loadUserFromRequest } from '../../lib/auth.js';
import { isAdFree } from '../../lib/serialize.js';
import {
  badRequest,
  conflict,
  forbidden,
  notFound,
  serviceUnavailable,
  tooManyRequests,
} from '../../lib/errors.js';
import { requireFeature } from '../../lib/features.js';
import { hasWriterBatch } from '../writer-studio/writerBadge.js';
import { isFreeTierChapter } from '../chapters/chapterAccess.js';
import { buildAdReport, ensureAdDefaults, isAdFormat, isAdPlacement, loadAdSettings, placementView, settingsView, unitView } from './service.js';

const DAY = 24 * 60 * 60 * 1000;

/**
 * Qisso Ad Manager. One place decides whether an ad may run: the network is on,
 * the placement is on, the writer allows it, the reader is not ad-free, and the
 * frequency has not been used up. Clients ask; the server answers.
 */
export async function adRoutes(app: FastifyInstance): Promise<void> {
  // PRD §48: ads are switched off for a campaign, a store review, or a paying tier.
  app.addHook('onRequest', async (req) => {
    await requireFeature(app, req, 'ads');
  });

  /** Public config every client reads before mounting a slot. */
  app.get('/ads/config', async () => {
    await ensureAdDefaults();
    const [settings, networks, placements, units] = await Promise.all([
      prisma.adSettings.findUniqueOrThrow({ where: { id: 'global' } }),
      prisma.adNetwork.findMany({ orderBy: { key: 'asc' } }),
      prisma.adPlacement.findMany(),
      prisma.adUnit.findMany({ where: { enabled: true } }),
    ]);
    return {
      settings: settingsView(settings),
      networks: networks.map((row) => ({
        key: row.key,
        label: row.label,
        enabled: row.enabled,
        appId: row.appId,
        mediation: row.mediation,
        note: row.note,
      })),
      placements: placements.map(placementView),
      units: units.map(unitView),
    };
  });

  /**
   * Ad event beacon. Impressions and clicks share one table so CTR is exact;
   * an event for a switched-off placement is dropped rather than billed.
   */
  app.post('/ads/event', async (req) => {
    const body = (req.body ?? {}) as {
      kind?: string;
      placement?: string;
      format?: string;
      network?: string;
      storyId?: string;
      chapterId?: string;
      country?: string;
    };
    const placement = body.placement ?? '';
    if (!isAdPlacement(placement)) {
      throw badRequest('unknown_placement', `Unknown ad placement: ${placement || '(none)'}`);
    }
    const kind = body.kind === 'CLICK' ? 'CLICK' : 'IMPRESSION';
    const format = body.format && isAdFormat(body.format) ? body.format : 'banner';

    const viewer = await loadUserFromRequest(req);
    if (viewer && (await viewerIsAdFree(viewer.id))) {
      return { status: 'skipped', reason: 'ad_free' };
    }

    await ensureAdDefaults();
    const rules = await prisma.adPlacement.findUnique({ where: { key: placement } });
    if (!rules?.enabled) return { status: 'skipped', reason: 'placement_disabled' };
    if (!rules.formats.split(',').includes(format)) {
      return { status: 'skipped', reason: 'format_not_allowed' };
    }

    if (body.storyId) {
      const story = await prisma.story.findUnique({
        where: { id: body.storyId },
        select: { adsEnabled: true },
      });
      if (story && !story.adsEnabled) return { status: 'skipped', reason: 'writer_disabled' };
    }

    await prisma.adImpression.create({
      data: {
        kind,
        placement,
        format,
        storyId: body.storyId ?? null,
        chapterId: body.chapterId ?? null,
        userId: viewer?.id ?? null,
        network: body.network ?? 'house',
        country: body.country?.slice(0, 2).toUpperCase() ?? null,
      },
    });
    return { status: 'recorded' };
  });

  /** Old name kept for clients that already ship with it. */
  app.post('/ads/impression', async (req) => {
    const body = (req.body ?? {}) as { placement?: string; storyId?: string; network?: string };
    return forwardEvent(req, body);
  });

  /** Writer controls for one story (PRD 19.6). */
  app.get('/stories/:id/ads', async (req) => {
    const auth = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const story = await prisma.story.findUnique({
      where: { id },
      include: { chapters: { orderBy: { index: 'asc' }, select: { id: true, index: true, title: true, adEligible: true } } },
    });
    if (!story) throw notFound('Story not found');
    if (story.authorId !== auth.id) throw forbidden('Only the writer can change ad settings');

    const settings = await loadAdSettings();
    const eligible = await writerAdEligible(story.authorId);
    return {
      storyId: story.id,
      adsEnabled: story.adsEnabled,
      rewardedAdsEnabled: story.rewardedAdsEnabled,
      revenueEligible: eligible,
      revenueSharePercent: settings.revSharePercent,
      chapters: story.chapters,
    } satisfies StoryAdSettings;
  });

  app.patch('/stories/:id/ads', async (req) => {
    const auth = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const body = (req.body ?? {}) as { adsEnabled?: boolean; rewardedAdsEnabled?: boolean };

    const story = await prisma.story.findUnique({ where: { id }, select: { authorId: true } });
    if (!story) throw notFound('Story not found');
    if (story.authorId !== auth.id) throw forbidden('Only the writer can change ad settings');

    const updated = await prisma.story.update({
      where: { id },
      data: {
        ...(typeof body.adsEnabled === 'boolean' ? { adsEnabled: body.adsEnabled } : {}),
        ...(typeof body.rewardedAdsEnabled === 'boolean'
          ? { rewardedAdsEnabled: body.rewardedAdsEnabled }
          : {}),
      },
      select: { adsEnabled: true, rewardedAdsEnabled: true },
    });
    return updated;
  });

  app.patch('/chapters/:id/ads', async (req) => {
    const auth = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const body = (req.body ?? {}) as { adEligible?: boolean };
    if (typeof body.adEligible !== 'boolean') {
      throw badRequest('validation_failed', 'adEligible must be a boolean');
    }

    const chapter = await prisma.chapter.findUnique({
      where: { id },
      select: { story: { select: { authorId: true } } },
    });
    if (!chapter) throw notFound('Chapter not found');
    if (chapter.story.authorId !== auth.id) throw forbidden('Only the writer can change ad settings');

    const updated = await prisma.chapter.update({
      where: { id },
      data: { adEligible: body.adEligible },
      select: { id: true, adEligible: true },
    });
    return updated;
  });

  /** Writer-facing ad earnings with the split spelled out. */
  app.get('/me/ad-earnings', async (req): Promise<WriterAdEarnings> => {
    const auth = await app.authenticate(req);
    const settings = await loadAdSettings();
    const eligible = await writerAdEligible(auth.id);

    const stories = await prisma.story.findMany({
      where: { authorId: auth.id },
      select: { id: true, title: true },
    });
    const storyIds = stories.map((row) => row.id);
    const events = storyIds.length
      ? await prisma.adImpression.findMany({
          where: { storyId: { in: storyIds } },
          select: { kind: true, storyId: true, network: true },
        })
      : [];

    const revenueByNetwork = await prisma.adRevenueDay.groupBy({
      by: ['network'],
      _sum: { revenuePaise: true },
    });
    const networkShare = new Map(
      revenueByNetwork.map((row) => [row.network, row._sum.revenuePaise ?? 0]),
    );

    const impressions = events.filter((row) => row.kind === 'IMPRESSION');
    const clicks = events.filter((row) => row.kind === 'CLICK');

    // Revenue cannot be attributed per story by the provider, so the writer sees
    // their share of the platform total pro-rated by their own impressions.
    const totalImpressions = await prisma.adImpression.count({ where: { kind: 'IMPRESSION' } });
    const providerTotal = [...networkShare.values()].reduce((sum, value) => sum + value, 0);
    const ownShareOfTraffic =
      totalImpressions === 0 ? 0 : impressions.length / totalImpressions;
    const attributable = Math.round(providerTotal * ownShareOfTraffic);
    const writerPaise = eligible
      ? Math.round((attributable * settings.revSharePercent) / 100)
      : 0;

    const byStory = stories
      .map((story) => {
        const rows = impressions.filter((row) => row.storyId === story.id).length;
        return {
          storyId: story.id,
          title: story.title,
          impressions: rows,
          revenuePaise:
            totalImpressions === 0
              ? 0
              : Math.round(
                  ((providerTotal * rows) / totalImpressions) * (settings.revSharePercent / 100),
                ),
        };
      })
      .filter((row) => row.impressions > 0)
      .sort((a, b) => b.impressions - a.impressions);

    return {
      eligible,
      sharePercent: settings.revSharePercent,
      impressions: impressions.length,
      clicks: clicks.length,
      providerRevenuePaise: attributable,
      writerRevenuePaise: writerPaise,
      byStory,
      note: eligible
        ? 'Your share is calculated from provider-reported revenue after reconciliation.'
        : 'The ad revenue share opens once you hold the Qisso लेखक batch.',
    };
  });

  /** Admin report. Same payload the old `/admin/ads` returned, plus the split. */
  app.get('/admin/ads', async (req) => {
    await requireCapability(app, req, 'FINANCE');
    const query = req.query as { days?: string };
    const days = Math.min(Math.max(Number.parseInt(query.days ?? '14', 10) || 14, 1), 180);
    const report: AdManagerReport = await buildAdReport(days);
    return { ...report, total: report.totals.impressions };
  });

  app.patch('/admin/ads/settings', async (req) => {
    const auth = await requireCapability(app, req, 'FINANCE');
    const body = (req.body ?? {}) as Record<string, unknown>;
    await ensureAdDefaults();

    const data: Record<string, number | boolean> = {};
    if (typeof body.revSharePercent === 'number') {
      data.revSharePercent = Math.min(Math.max(Math.round(body.revSharePercent), 0), 100);
    }
    for (const key of ['premiumExcluded', 'writerEligibility', 'consentRequired'] as const) {
      if (typeof body[key] === 'boolean') data[key] = body[key] as boolean;
    }
    if (typeof body.rewardedPerDay === 'number') {
      data.rewardedPerDay = Math.min(Math.max(Math.round(body.rewardedPerDay), 0), 100);
    }
    if (typeof body.interstitialEveryNChapters === 'number') {
      data.interstitialEveryNChapters = Math.min(
        Math.max(Math.round(body.interstitialEveryNChapters), 1),
        50,
      );
    }
    if (Object.keys(data).length === 0) {
      throw badRequest('validation_failed', 'Nothing to update');
    }

    const updated = await prisma.adSettings.update({ where: { id: 'global' }, data });
    await audit(auth.id, 'AD_SETTINGS_UPDATED', 'AD', 'settings', data);
    return settingsView(updated);
  });

  app.patch('/admin/ads/networks', async (req) => {
    const auth = await requireCapability(app, req, 'FINANCE');
    const body = (req.body ?? {}) as {
      key?: string;
      enabled?: boolean;
      appId?: string | null;
      mediation?: boolean;
    };
    const key = body.key ?? '';
    if (!(AD_NETWORKS as readonly string[]).includes(key)) {
      throw badRequest('unknown_network', `Unknown ad network: ${key || '(none)'}`);
    }
    await ensureAdDefaults();

    const updated = await prisma.adNetwork.update({
      where: { key },
      data: {
        ...(typeof body.enabled === 'boolean' ? { enabled: body.enabled } : {}),
        ...(body.appId !== undefined ? { appId: body.appId } : {}),
        ...(typeof body.mediation === 'boolean' ? { mediation: body.mediation } : {}),
      },
    });
    await audit(auth.id, 'AD_NETWORK_UPDATED', 'AD', key, {
      enabled: updated.enabled,
      mediation: updated.mediation,
    });
    return {
      key: updated.key,
      label: updated.label,
      enabled: updated.enabled,
      appId: updated.appId,
      mediation: updated.mediation,
      note: updated.note,
    };
  });

  app.patch('/admin/ads/placements', async (req) => {
    const auth = await requireCapability(app, req, 'FINANCE');
    const body = (req.body ?? {}) as {
      key?: string;
      enabled?: boolean;
      formats?: string[];
      everyN?: number | null;
    };
    const key = body.key ?? '';
    if (!(AD_PLACEMENTS as readonly string[]).includes(key)) {
      throw badRequest('unknown_placement', `Unknown ad placement: ${key || '(none)'}`);
    }
    await ensureAdDefaults();

    const formats = Array.isArray(body.formats)
      ? body.formats.filter((item) => isAdFormat(item))
      : undefined;
    if (Array.isArray(body.formats) && formats && formats.length === 0) {
      throw badRequest('validation_failed', 'A placement needs at least one format');
    }

    const updated = await prisma.adPlacement.update({
      where: { key },
      data: {
        ...(typeof body.enabled === 'boolean' ? { enabled: body.enabled } : {}),
        ...(formats ? { formats: formats.join(',') } : {}),
        ...(body.everyN !== undefined ? { everyN: body.everyN } : {}),
      },
    });
    await audit(auth.id, 'AD_PLACEMENT_UPDATED', 'AD', key, {
      enabled: updated.enabled,
      formats: updated.formats,
      everyN: updated.everyN,
    });
    return placementView(updated);
  });

  app.post('/admin/ads/units', async (req) => {
    const auth = await requireCapability(app, req, 'FINANCE');
    const body = (req.body ?? {}) as {
      network?: string;
      placement?: string;
      format?: string;
      unitId?: string | null;
      enabled?: boolean;
    };
    if (!(AD_NETWORKS as readonly string[]).includes(body.network ?? '')) {
      throw badRequest('unknown_network', 'Unknown ad network');
    }
    if (!isAdPlacement(body.placement ?? '')) throw badRequest('unknown_placement', 'Unknown placement');
    if (!isAdFormat(body.format ?? '')) throw badRequest('unknown_format', 'Unknown ad format');

    const unit = await prisma.adUnit.upsert({
      where: {
        network_placement_format: {
          network: body.network as string,
          placement: body.placement as string,
          format: body.format as string,
        },
      },
      update: {
        unitId: body.unitId ?? null,
        ...(typeof body.enabled === 'boolean' ? { enabled: body.enabled } : {}),
      },
      create: {
        network: body.network as string,
        placement: body.placement as string,
        format: body.format as string,
        unitId: body.unitId ?? null,
        enabled: body.enabled ?? true,
      },
    });
    await audit(auth.id, 'AD_UNIT_SAVED', 'AD', unit.id, {
      network: unit.network,
      placement: unit.placement,
      format: unit.format,
    });
    return unitView(unit);
  });

  app.delete('/admin/ads/units/:id', async (req) => {
    const auth = await requireCapability(app, req, 'FINANCE');
    const { id } = req.params as { id: string };
    const unit = await prisma.adUnit.findUnique({ where: { id } });
    if (!unit) throw notFound('Ad unit not found');
    await prisma.adUnit.delete({ where: { id } });
    await audit(auth.id, 'AD_UNIT_DELETED', 'AD', id, {
      network: unit.network,
      placement: unit.placement,
    });
    return { deleted: true };
  });

  /** Provider revenue import. Qisso never invents what a network did not report. */
  app.post('/admin/ads/revenue', async (req) => {
    const auth = await requireCapability(app, req, 'FINANCE');
    const body = (req.body ?? {}) as {
      network?: string;
      day?: string;
      country?: string;
      impressions?: number;
      clicks?: number;
      revenuePaise?: number;
      fillRateBp?: number;
    };
    if (!(AD_NETWORKS as readonly string[]).includes(body.network ?? '')) {
      throw badRequest('unknown_network', 'Unknown ad network');
    }
    const day = new Date(`${body.day ?? ''}T00:00:00.000Z`);
    if (Number.isNaN(day.getTime())) throw badRequest('validation_failed', 'day must be YYYY-MM-DD');

    const row = await prisma.adRevenueDay.upsert({
      where: {
        network_day_country: {
          network: body.network as string,
          day,
          country: (body.country ?? 'ALL').toUpperCase(),
        },
      },
      update: {
        impressions: Math.max(0, Math.round(body.impressions ?? 0)),
        clicks: Math.max(0, Math.round(body.clicks ?? 0)),
        revenuePaise: Math.max(0, Math.round(body.revenuePaise ?? 0)),
        fillRateBp: Math.min(10_000, Math.max(0, Math.round(body.fillRateBp ?? 0))),
      },
      create: {
        network: body.network as string,
        day,
        country: (body.country ?? 'ALL').toUpperCase(),
        impressions: Math.max(0, Math.round(body.impressions ?? 0)),
        clicks: Math.max(0, Math.round(body.clicks ?? 0)),
        revenuePaise: Math.max(0, Math.round(body.revenuePaise ?? 0)),
        fillRateBp: Math.min(10_000, Math.max(0, Math.round(body.fillRateBp ?? 0))),
      },
    });
    await audit(auth.id, 'AD_REVENUE_IMPORTED', 'AD', row.id, {
      network: row.network,
      day: row.day.toISOString().slice(0, 10),
    });
    return {
      network: row.network,
      day: row.day.toISOString().slice(0, 10),
      country: row.country,
      impressions: row.impressions,
      clicks: row.clicks,
      revenuePaise: row.revenuePaise,
      fillRateBp: row.fillRateBp,
    };
  });

  /** Reward eligibility for one chapter, so the client can hide the option. */
  app.get('/ads/reward-eligibility/:chapterId', async (req) => {
    const { chapterId } = req.params as { chapterId: string };
    const viewer = await loadUserFromRequest(req);
    return rewardEligibility(chapterId, viewer?.id ?? null);
  });

  /**
   * Before playing a rewarded ad the client asks for a claim. The nonce it gets
   * back is handed to the ad SDK as custom data, and only the network's signed
   * callback can turn that claim into an unlock.
   */
  app.post('/ads/reward/claim', async (req) => {
    const auth = await app.authenticate(req);
    const { chapterId } = (req.body ?? {}) as { chapterId?: string };
    if (!chapterId) throw badRequest('chapter_required', 'chapterId is required');

    const eligibility = await rewardEligibility(chapterId, auth.id, { throwOnDenied: true });
    const claim = await prisma.adRewardClaim.create({
      data: {
        userId: auth.id,
        chapterId,
        storyId: eligibility.storyId ?? '',
        network: 'admob',
        nonce: randomBytes(18).toString('base64url'),
      },
    });
    return {
      claimId: claim.id,
      nonce: claim.nonce,
      expiresAt: new Date(claim.createdAt.getTime() + config.ads.ssv.claimTtlSeconds * 1000),
    };
  });

  /**
   * AdMob server-side verification. Google signs the query string; the claim in
   * `custom_data` names the reader and the chapter. A valid callback that names a
   * known claim grants the unlock exactly once — replaying the same transaction
   * or the same nonce changes nothing.
   */
  app.get('/ads/ssv', async (req) => {
    const raw = req.raw.url ?? '';
    const query = raw.includes('?') ? raw.slice(raw.indexOf('?') + 1) : '';
    const callback = parseSsvQuery(query);
    const rejection = async (
      reason: string,
      message: string,
      metadata: Record<string, unknown> = {},
    ) => {
      await recordSecurityEvent({
        kind: 'AD_SSV_REJECTED',
        ip: req.ip,
        userAgent: req.headers['user-agent'],
        metadata: { reason, ...metadata },
      });
      return forbidden(message, reason);
    };

    if (!callback) throw await rejection('malformed', 'Not a reward callback.');
    if (!isFreshTimestamp(callback.params.timestamp)) {
      throw await rejection('stale', 'This reward callback is too old.');
    }

    let keys;
    try {
      keys = await loadSsvKeys();
    } catch (error) {
      req.log.warn({ err: error }, 'admob ssv keys unavailable');
      throw serviceUnavailable('ssv_keys_unavailable', 'Reward verification is unavailable.');
    }
    if (!verifySsvQuery(callback, keys)) throw await rejection('bad_signature', 'Signature mismatch.');

    const nonce = callback.params.custom_data ?? '';
    const claim = nonce
      ? await prisma.adRewardClaim.findUnique({ where: { nonce } })
      : null;
    if (!claim) throw await rejection('unknown_claim', 'No such reward claim.');
    if (callback.params.user_id && callback.params.user_id !== claim.userId) {
      throw await rejection('user_mismatch', 'This claim belongs to another reader.');
    }
    const claimAge = Date.now() - claim.createdAt.getTime();
    if (claimAge > config.ads.ssv.claimTtlSeconds * 1000) {
      throw await rejection('claim_expired', 'This claim has expired.');
    }

    const transactionId = callback.params.transaction_id ?? `${claim.id}`;
    const rewardAmount = Number(callback.params.reward_amount ?? 0) || null;

    if (claim.transactionId === transactionId) {
      return { verified: true, granted: true, replay: true };
    }

    try {
      await prisma.$transaction([
        prisma.adRewardClaim.update({
          where: { id: claim.id },
          data: {
            verified: true,
            verifiedAt: new Date(),
            transactionId,
            rewardAmount,
          },
        }),
        prisma.adImpression.create({
          data: {
            placement: 'rewarded',
            storyId: claim.storyId,
            userId: claim.userId,
            network: 'admob',
          },
        }),
        prisma.unlock.upsert({
          where: { userId_chapterId: { userId: claim.userId, chapterId: claim.chapterId } },
          update: {},
          create: {
            userId: claim.userId,
            chapterId: claim.chapterId,
            coinsSpent: 0,
            method: 'AD',
          },
        }),
      ]);
    } catch (error) {
      // A transaction id already spent belongs to an earlier claim. Say what is
      // actually true for *this* claim instead of claiming a grant we skipped.
      if (!isUniqueViolation(error)) throw error;
      const opened = await prisma.unlock.findUnique({
        where: { userId_chapterId: { userId: claim.userId, chapterId: claim.chapterId } },
      });
      return { verified: true, granted: Boolean(opened), replay: true };
    }

    return { verified: true, granted: true };
  });
}

interface RewardEligibility {
  allowed: boolean;
  storyId: string | null;
  /** Unlocks the network has confirmed today — the only thing the cap counts. */
  grantedToday: number;
  /** Claims handed out but not yet confirmed; they hold a slot only briefly. */
  inFlightClaims: number;
  limitPerDay: number;
  reason: string | null;
}

/** An ad that never loaded must not cost the reader one of the day's unlocks. */
const MAX_IN_FLIGHT_CLAIMS = 3;

const DENIAL_CODES: Record<string, { status: number; code: string; message: string }> = {
  chapter_is_free: { status: 409, code: 'chapter_is_free', message: 'This chapter is already free' },
  daily_limit: { status: 403, code: 'daily_limit', message: 'The daily ad allowance is used up.' },
  claim_in_progress: {
    status: 429,
    code: 'claim_in_progress',
    message: 'An ad is already being verified for this reader.',
  },
  ad_free: { status: 403, code: 'ad_free', message: 'This reader has no ads.' },
  writer_disabled: { status: 403, code: 'writer_disabled', message: 'This writer turned rewarded ads off.' },
  placement_disabled: { status: 403, code: 'placement_disabled', message: 'Rewarded ads are off.' },
};

/** One answer for the eligibility card and for the claim that follows it. */
async function rewardEligibility(
  chapterId: string,
  userId: string | null,
  options: { throwOnDenied?: boolean } = {},
): Promise<RewardEligibility> {
  const chapter = await prisma.chapter.findUnique({
    where: { id: chapterId },
    select: {
      id: true,
      storyId: true,
      isPremium: true,
      index: true,
      story: { select: { adsEnabled: true, rewardedAdsEnabled: true } },
    },
  });
  if (!chapter) throw notFound('Chapter not found');

  const settings = await loadAdSettings();
  const adFree = userId ? await viewerIsAdFree(userId) : false;
  const since = new Date(Date.now() - DAY);
  const inFlightSince = new Date(Date.now() - config.ads.ssv.claimTtlSeconds * 1000);
  const [grantedToday, inFlightClaims] = userId
    ? await Promise.all([
        prisma.adRewardClaim.count({
          where: { userId, verified: true, verifiedAt: { gte: since } },
        }),
        prisma.adRewardClaim.count({
          where: { userId, verified: false, createdAt: { gte: inFlightSince } },
        }),
      ])
    : [0, 0];
  const rules = await prisma.adPlacement.findUnique({ where: { key: 'rewarded' } });

  const reason = !rules?.enabled
    ? 'placement_disabled'
    : !chapter.story.adsEnabled || !chapter.story.rewardedAdsEnabled
      ? 'writer_disabled'
      : adFree
        ? 'ad_free'
        : !chapter.isPremium || isFreeTierChapter(chapter.index)
          ? 'chapter_is_free'
          : grantedToday >= settings.rewardedPerDay
            ? 'daily_limit'
            : inFlightClaims >= MAX_IN_FLIGHT_CLAIMS
              ? 'claim_in_progress'
              : null;

  if (options.throwOnDenied && reason) {
    const denial = DENIAL_CODES[reason];
    if (denial?.status === 429) throw tooManyRequests(denial.message, denial.code);
    if (denial?.status === 409) throw conflict(denial.code, denial.message);
    throw forbidden(denial?.message ?? 'This reader cannot unlock with an ad right now.', reason);
  }

  return {
    allowed: reason === null,
    storyId: chapter.storyId,
    grantedToday,
    inFlightClaims,
    limitPerDay: settings.rewardedPerDay,
    reason,
  };
}

/** Ad-free readers never see a unit, so nothing is recorded for them. */
export async function viewerIsAdFree(userId: string): Promise<boolean> {
  const membership = await prisma.membership.findUnique({ where: { userId } });
  return isAdFree(membership);
}

async function writerAdEligible(authorId: string): Promise<boolean> {
  const settings = await loadAdSettings();
  if (!settings.writerEligibility) return true;
  return hasWriterBatch(authorId);
}

/** `/ads/impression` predates `/ads/event`; map the old payload onto the new one. */
async function forwardEvent(
  req: FastifyRequest,
  body: { placement?: string; storyId?: string; network?: string },
) {
  const placement = body.placement ?? '';
  if (!isAdPlacement(placement)) {
    throw badRequest('unknown_placement', `Unknown ad placement: ${placement || '(none)'}`);
  }
  const viewer = await loadUserFromRequest(req);
  if (viewer && (await viewerIsAdFree(viewer.id))) {
    return { status: 'skipped', reason: 'ad_free' };
  }

  await ensureAdDefaults();
  const rules = await prisma.adPlacement.findUnique({ where: { key: placement } });
  if (!rules?.enabled) return { status: 'skipped', reason: 'placement_disabled' };

  if (body.storyId) {
    const story = await prisma.story.findUnique({
      where: { id: body.storyId },
      select: { adsEnabled: true },
    });
    if (story && !story.adsEnabled) return { status: 'skipped', reason: 'writer_disabled' };
  }

  await prisma.adImpression.create({
    data: {
      placement,
      format: rules.formats.split(',')[0] ?? 'banner',
      storyId: body.storyId ?? null,
      userId: viewer?.id ?? null,
      network: body.network === 'adsense' ? 'adsense' : body.network === 'admob' ? 'admob' : 'house',
    },
  });
  return { status: 'recorded' };
}

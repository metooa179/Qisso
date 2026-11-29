import {
  AD_FORMATS,
  AD_NETWORKS,
  AD_PLACEMENTS,
  AD_PLACEMENT_META,
  type AdFormat,
  type AdManagerReport,
  type AdMetrics,
  type AdPlacement,
  type AdPlacementView,
  type AdSettingsView,
  type AdUnitView,
} from '@qisso/shared';
import { prisma } from '../lib/db.js';

/** Planning figure only: what a thousand impressions is assumed to earn. */
export const ESTIMATED_ECPM_PAISE = 4500;
const DAY = 24 * 60 * 60 * 1000;

const NETWORK_LABELS: Record<string, string> = {
  adsense: 'Google AdSense',
  admob: 'Google AdMob',
  meta: 'Meta Audience Network',
};

const NETWORK_NOTES: Record<string, string> = {
  adsense: 'Web only. Never mounted as a mobile SDK.',
  admob: 'Android and iOS applications.',
  meta: 'Only where publisher approval, app eligibility and a supported adapter exist.',
};

/**
 * The Ad Manager ships with every switch in its PRD default. Rows are created
 * on first read so an empty database behaves like a configured one.
 */
export async function ensureAdDefaults(): Promise<void> {
  await prisma.adSettings.upsert({ where: { id: 'global' }, update: {}, create: { id: 'global' } });

  const networks = await prisma.adNetwork.findMany({ select: { key: true } });
  const known = new Set(networks.map((row) => row.key));
  const missing = AD_NETWORKS.filter((key) => !known.has(key));
  if (missing.length > 0) {
    await prisma.adNetwork.createMany({
      data: missing.map((key) => ({
        key,
        label: NETWORK_LABELS[key] ?? key,
        // AdSense and AdMob are live-capable; Meta needs approval first.
        enabled: key !== 'meta',
        note: NETWORK_NOTES[key] ?? null,
      })),
    });
  }

  const placements = await prisma.adPlacement.findMany({ select: { key: true } });
  const knownPlacements = new Set(placements.map((row) => row.key));
  const missingPlacements = AD_PLACEMENTS.filter((key) => !knownPlacements.has(key));
  if (missingPlacements.length > 0) {
    await prisma.adPlacement.createMany({
      data: missingPlacements.map((key) => ({
        key,
        enabled: true,
        formats: AD_PLACEMENT_META[key].formats.join(','),
        everyN: AD_PLACEMENT_META[key].everyN,
      })),
    });
  }
}

export function settingsView(row: {
  revSharePercent: number;
  premiumExcluded: boolean;
  writerEligibility: boolean;
  consentRequired: boolean;
  rewardedPerDay: number;
  interstitialEveryNChapters: number;
}): AdSettingsView {
  return {
    revSharePercent: row.revSharePercent,
    premiumExcluded: row.premiumExcluded,
    writerEligibility: row.writerEligibility,
    consentRequired: row.consentRequired,
    rewardedPerDay: row.rewardedPerDay,
    interstitialEveryNChapters: row.interstitialEveryNChapters,
  };
}

export function placementView(row: { key: string; enabled: boolean; formats: string; everyN: number | null }): AdPlacementView {
  return {
    key: row.key,
    enabled: row.enabled,
    formats: row.formats.split(',').filter(Boolean),
    everyN: row.everyN,
  };
}

export function unitView(row: {
  id: string;
  network: string;
  placement: string;
  format: string;
  unitId: string | null;
  enabled: boolean;
}): AdUnitView {
  return {
    id: row.id,
    network: row.network,
    placement: row.placement,
    format: row.format,
    unitId: row.unitId,
    enabled: row.enabled,
  };
}

export async function loadAdSettings() {
  await ensureAdDefaults();
  return prisma.adSettings.findUniqueOrThrow({ where: { id: 'global' } });
}

/** True when a placement may serve at all right now. */
export async function placementEnabled(placement: string): Promise<boolean> {
  await ensureAdDefaults();
  const row = await prisma.adPlacement.findUnique({ where: { key: placement } });
  return Boolean(row?.enabled);
}

export function isAdFormat(value: string): value is AdFormat {
  return (AD_FORMATS as readonly string[]).includes(value);
}

export function isAdPlacement(value: string): value is AdPlacement {
  return (AD_PLACEMENTS as readonly string[]).includes(value);
}

export function ctrBp(clicks: number, impressions: number): number {
  return impressions === 0 ? 0 : Math.round((clicks / impressions) * 10_000);
}

function metrics(input: {
  impressions: number;
  clicks: number;
  providerRevenuePaise: number;
  fillRateBp?: number;
}): AdMetrics {
  const estimated = Math.round((input.impressions * ESTIMATED_ECPM_PAISE) / 1000);
  return {
    impressions: input.impressions,
    clicks: input.clicks,
    ctrBp: ctrBp(input.clicks, input.impressions),
    providerRevenuePaise: input.providerRevenuePaise,
    estimatedRevenuePaise: estimated,
    fillRateBp: input.fillRateBp ?? 0,
    ecpmPaise:
      input.impressions === 0
        ? 0
        : Math.round((input.providerRevenuePaise / input.impressions) * 1000),
  };
}

/**
 * Revenue is reported per network and day by the provider. Placement and country
 * splits are attributed from those rows, never estimated per slot.
 */
export async function buildAdReport(windowDays = 14): Promise<AdManagerReport> {
  await ensureAdDefaults();
  const since = new Date(Date.now() - windowDays * DAY);

  const [settings, networks, placements, units, events, revenue, reachRows] = await Promise.all([
    prisma.adSettings.findUniqueOrThrow({ where: { id: 'global' } }),
    prisma.adNetwork.findMany({ orderBy: { key: 'asc' } }),
    prisma.adPlacement.findMany(),
    prisma.adUnit.findMany({ orderBy: { createdAt: 'asc' } }),
    prisma.adImpression.findMany({
      where: { createdAt: { gte: since } },
      select: { kind: true, placement: true, network: true, country: true, createdAt: true },
    }),
    prisma.adRevenueDay.findMany({ where: { day: { gte: since } }, orderBy: { day: 'asc' } }),
    prisma.adImpression.findMany({
      where: { createdAt: { gte: since }, userId: { not: null } },
      select: { userId: true },
      distinct: ['userId'],
    }),
  ]);

  const impressions = events.filter((row) => row.kind === 'IMPRESSION');
  const clicks = events.filter((row) => row.kind === 'CLICK');
  const providerTotal = revenue.reduce((sum, row) => sum + row.revenuePaise, 0);
  const fillRateBp =
    revenue.length === 0
      ? 0
      : Math.round(
          revenue.reduce((sum, row) => sum + row.fillRateBp, 0) / revenue.length,
        );

  const writerShare = Math.round((providerTotal * settings.revSharePercent) / 100);

  const group = <K extends string>(rows: typeof events, key: (row: (typeof events)[number]) => K) => {
    const map = new Map<K, { impressions: number; clicks: number }>();
    for (const row of rows) {
      const bucket = map.get(key(row)) ?? { impressions: 0, clicks: 0 };
      if (row.kind === 'IMPRESSION') bucket.impressions += 1;
      else bucket.clicks += 1;
      map.set(key(row), bucket);
    }
    return map;
  };

  const revenueByNetwork = new Map<string, number>();
  for (const row of revenue) {
    revenueByNetwork.set(row.network, (revenueByNetwork.get(row.network) ?? 0) + row.revenuePaise);
  }

  const byNetworkMap = group(events, (row) => row.network);
  const byPlacementMap = group(events, (row) => row.placement);

  const dayKeys: string[] = [];
  for (let offset = windowDays - 1; offset >= 0; offset -= 1) {
    dayKeys.push(new Date(Date.now() - offset * DAY).toISOString().slice(0, 10));
  }

  const revenueByDay = new Map<string, number>();
  for (const row of revenue) {
    const key = row.day.toISOString().slice(0, 10);
    revenueByDay.set(key, (revenueByDay.get(key) ?? 0) + row.revenuePaise);
  }

  const revenueByCountry = new Map<string, number>();
  for (const row of revenue) {
    revenueByCountry.set(row.country, (revenueByCountry.get(row.country) ?? 0) + row.revenuePaise);
  }
  const countryImpressions = new Map<string, { impressions: number; clicks: number }>();
  for (const row of events) {
    const key = row.country ?? 'unknown';
    const bucket = countryImpressions.get(key) ?? { impressions: 0, clicks: 0 };
    if (row.kind === 'IMPRESSION') bucket.impressions += 1;
    else bucket.clicks += 1;
    countryImpressions.set(key, bucket);
  }

  const totals = metrics({
    impressions: impressions.length,
    clicks: clicks.length,
    providerRevenuePaise: providerTotal,
    fillRateBp,
  });

  return {
    totals: {
      ...totals,
      platformRevenuePaise: providerTotal - writerShare,
      writerRevenuePaise: writerShare,
    },
    byNetwork: [...byNetworkMap.entries()].map(([network, bucket]) => ({
      network,
      ...metrics({
        impressions: bucket.impressions,
        clicks: bucket.clicks,
        providerRevenuePaise: revenueByNetwork.get(network) ?? 0,
      }),
    })),
    byPlacement: [...byPlacementMap.entries()].map(([placement, bucket]) => ({
      placement,
      ...metrics({
        impressions: bucket.impressions,
        clicks: bucket.clicks,
        // Provider revenue has no placement dimension; leave it at zero here.
        providerRevenuePaise: 0,
      }),
    })),
    byDay: dayKeys.map((day) => {
      const dayEvents = events.filter((row) => row.createdAt.toISOString().slice(0, 10) === day);
      return {
        day,
        impressions: dayEvents.filter((row) => row.kind === 'IMPRESSION').length,
        clicks: dayEvents.filter((row) => row.kind === 'CLICK').length,
        providerRevenuePaise: revenueByDay.get(day) ?? 0,
      };
    }),
    byCountry: [...countryImpressions.entries()]
      .map(([country, bucket]) => ({
        country,
        impressions: bucket.impressions,
        clicks: bucket.clicks,
        providerRevenuePaise: revenueByCountry.get(country) ?? 0,
      }))
      .sort((a, b) => b.impressions - a.impressions),
    reach: reachRows.length,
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
    settings: settingsView(settings),
    revenueImportedThrough:
      revenue.length === 0
        ? null
        : (revenue[revenue.length - 1]?.day.toISOString().slice(0, 10) ?? null),
  };
}

import type { StringKey, StringVars } from '@qisso/shared';
import { t } from '@qisso/shared';
import { prisma } from './db.js';
import { audit } from './admin.js';

/**
 * PRD §49. These are the knobs that used to need a deploy: the platform's name and
 * logo, the maintenance banner, the minimum app version, which AI provider answers
 * Meera and how often, and the wording of a notification.
 *
 * Everything is stored as one JSON document per key, so a new field is a schema
 * change here rather than a migration. Reads are cached for a few seconds because
 * the maintenance and version checks run on every request.
 */

export interface PlatformBrand {
  name: string;
  logoUrl: string | null;
  theme: 'light' | 'dark' | 'system' | 'festival';
  supportEmail: string;
}

export interface Maintenance {
  on: boolean;
  message: string | null;
  until: string | null;
}

export interface AppVersionPolicy {
  minVersion: string;
  latestVersion: string;
  forceUpdate: boolean;
  androidUrl: string | null;
  iosUrl: string | null;
  desktopUrl: string | null;
}

export interface AiSettings {
  provider: 'none' | 'openai' | 'anthropic' | 'local';
  model: string | null;
  dailyMessagesPerUser: number;
}

export type NotificationTemplates = Record<string, string>;

export interface PlatformSettings {
  brand: PlatformBrand;
  maintenance: Maintenance;
  app: AppVersionPolicy;
  ai: AiSettings;
  notificationTemplates: NotificationTemplates;
}

const KEYS = {
  brand: 'platform.brand',
  maintenance: 'platform.maintenance',
  app: 'platform.app',
  ai: 'platform.ai',
  templates: 'platform.notificationTemplates',
} as const;

export const DEFAULTS: PlatformSettings = {
  brand: {
    name: 'Qisso',
    logoUrl: null,
    theme: 'system',
    supportEmail: 'support@qisso.app',
  },
  maintenance: { on: false, message: null, until: null },
  app: {
    minVersion: '0.1.0',
    latestVersion: '0.1.0',
    forceUpdate: false,
    androidUrl: null,
    iosUrl: null,
    desktopUrl: null,
  },
  ai: { provider: 'none', model: null, dailyMessagesPerUser: 40 },
  notificationTemplates: {},
};

const CACHE_TTL_MS = 5_000;
let cache: { at: number; value: PlatformSettings } | null = null;

export function invalidatePlatformSettings(): void {
  cache = null;
}

async function readSetting<T>(key: string, fallback: T): Promise<T> {
  const row = await prisma.platformSetting.findUnique({ where: { key } });
  if (!row) return fallback;
  try {
    const parsed = JSON.parse(row.value) as Partial<T>;
    // A row written before a field existed must not blank it out.
    return typeof parsed === 'object' && parsed !== null ? { ...fallback, ...parsed } : fallback;
  } catch {
    return fallback;
  }
}

export async function getPlatformSettings(): Promise<PlatformSettings> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.value;
  const [brand, maintenance, app, ai, notificationTemplates] = await Promise.all([
    readSetting(KEYS.brand, DEFAULTS.brand),
    readSetting(KEYS.maintenance, DEFAULTS.maintenance),
    readSetting(KEYS.app, DEFAULTS.app),
    readSetting(KEYS.ai, DEFAULTS.ai),
    readSetting<NotificationTemplates>(KEYS.templates, DEFAULTS.notificationTemplates),
  ]);
  const value: PlatformSettings = { brand, maintenance, app, ai, notificationTemplates };
  cache = { at: Date.now(), value };
  return value;
}

/** What a client may know before it has an account: no limits, no internals. */
export interface PublicPlatformView {
  name: string;
  logoUrl: string | null;
  theme: PlatformBrand['theme'];
  supportEmail: string;
  maintenance: { on: boolean; message: string | null; until: string | null };
  app: { minVersion: string; latestVersion: string; forceUpdate: boolean };
}

export async function publicPlatform(): Promise<PublicPlatformView> {
  const settings = await getPlatformSettings();
  return {
    name: settings.brand.name,
    logoUrl: settings.brand.logoUrl,
    theme: settings.brand.theme,
    supportEmail: settings.brand.supportEmail,
    maintenance: settings.maintenance,
    app: {
      minVersion: settings.app.minVersion,
      latestVersion: settings.app.latestVersion,
      forceUpdate: settings.app.forceUpdate,
    },
  };
}

const WRITE: Record<keyof PlatformSettings, string> = {
  brand: KEYS.brand,
  maintenance: KEYS.maintenance,
  app: KEYS.app,
  ai: KEYS.ai,
  notificationTemplates: KEYS.templates,
};

export async function saveSettings<K extends keyof PlatformSettings>(
  section: K,
  value: PlatformSettings[K],
  actorId: string,
): Promise<PlatformSettings[K]> {
  const key = WRITE[section];
  await prisma.platformSetting.upsert({
    where: { key },
    create: { key, value: JSON.stringify(value), updatedBy: actorId },
    update: { value: JSON.stringify(value), updatedBy: actorId },
  });
  invalidatePlatformSettings();
  await audit(actorId, 'PLATFORM_SETTING_UPDATED', 'PlatformSetting', key, {
    value: value as Record<string, unknown>,
  });
  return value;
}

/**
 * Notification copy override: an admin fixes a sentence in one language without a
 * deploy. Falls back to the shipped string, so a partial override is still safe.
 */
export async function resolveCopy(
  locale: string,
  key: StringKey,
  vars?: StringVars,
): Promise<string> {
  const settings = await getPlatformSettings().catch(() => null);
  const override = settings?.notificationTemplates[`${locale}:${key}`];
  if (!override) return t(locale, key, vars);
  if (!vars) return override;
  return override.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in vars ? String(vars[name]) : match,
  );
}

/** `1.4.10` compares as numbers, not as strings; a short version pads with zeros. */
export function compareVersions(left: string, right: string): number {
  const parse = (value: string): number[] =>
    value
      .split('.')
      .map((part) => Number.parseInt(part.replace(/\D/g, ''), 10) || 0);
  const a = parse(left);
  const b = parse(right);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

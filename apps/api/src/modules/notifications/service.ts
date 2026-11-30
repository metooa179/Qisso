import { NOTIFICATION_CATEGORIES, notificationCategory, type NotificationCategory, type NotificationPreferenceView, type NotificationType, type NotificationView, type StringKey, type StringVars } from '@qisso/shared';
import type { Notification } from '@prisma/client';
import { prisma } from '../../lib/db.js';
import { resolveCopy } from '../../lib/platformSettings.js';
import { realtime } from '../../lib/realtime.js';
import { sendPush } from './push.js';

export interface NotifyInput {
  userId: string;
  type: NotificationType;
  /**
   * Copy goes in as keys, never as a finished sentence: the inbox is read in
   * whichever of the twelve languages the reader picked, and a Hindi string
   * written here would reach all of them.
   */
  titleKey: StringKey;
  params?: StringVars;
  bodyKey?: StringKey;
  bodyParams?: StringVars;
  /** For a body that is already the reader's own data — a post excerpt, a message. */
  body?: string | null;
  href?: string | null;
}

interface PreferenceRow {
  userId: string;
  categories: string;
  pushEnabled: boolean;
  emailEnabled: boolean;
}

function json(value: StringVars | undefined): string | null {
  return value ? JSON.stringify(value) : null;
}

/** Params ride as JSON text; a row written before keys existed has none. */
export function readParams(raw: string | null): Record<string, string | number> | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, string | number>)
      : null;
  } catch {
    return null;
  }
}

export function notificationView(row: Notification): NotificationView {
  return {
    id: row.id,
    type: row.type,
    category: notificationCategory(row.type),
    titleKey: row.titleKey,
    params: readParams(row.params),
    bodyKey: row.bodyKey,
    bodyParams: readParams(row.bodyParams),
    title: row.title,
    body: row.body,
    href: row.href,
    readAt: row.readAt ? row.readAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

type CategorySwitches = Record<NotificationCategory, { inApp: boolean; push: boolean }>;

/** No row yet means everything is on: a new reader should not miss their first follower. */
function parseSwitches(raw: string): CategorySwitches {
  let stored: unknown = null;
  try {
    stored = JSON.parse(raw);
  } catch {
    stored = null;
  }
  const map = (stored ?? {}) as Record<string, { inApp?: unknown; push?: unknown }>;
  const result = {} as CategorySwitches;
  for (const category of NOTIFICATION_CATEGORIES) {
    const row = map[category] ?? {};
    result[category] = { inApp: row.inApp !== false, push: row.push !== false };
  }
  return result;
}

export function toPreferenceView(row: PreferenceRow | null): NotificationPreferenceView {
  return {
    categories: parseSwitches(row?.categories ?? '{}'),
    pushEnabled: row?.pushEnabled ?? true,
    emailEnabled: row?.emailEnabled ?? false,
    updatedAt: row ? new Date().toISOString() : null,
  };
}

export async function notificationPreferences(userId: string): Promise<NotificationPreferenceView> {
  const row = await prisma.notificationPreference.findUnique({ where: { userId } });
  return toPreferenceView(row);
}

/**
 * Notifications are best-effort: a failed insert must never break the action the
 * user actually asked for, so callers fire and forget.
 */
export async function notify(input: NotifyInput): Promise<void> {
  await notifyMany([input]);
}

/**
 * A staff announcement carries free text, not keys: there is no Hindi sentence
 * to translate. It still honours the reader's switches, so muting announcements
 * is respected instead of being overridden by staff.
 */
export async function announceToUsers(
  userIds: string[],
  input: { title: string; body: string; href?: string | null },
): Promise<{ delivered: number; pushed: number }> {
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return { delivered: 0, pushed: 0 };

  const prefRows = await prisma.notificationPreference.findMany({
    where: { userId: { in: ids } },
  });
  const prefs = new Map<string, PreferenceRow>(prefRows.map((row) => [row.userId, row]));
  const reachable = (userId: string, channel: 'inApp' | 'push'): boolean => {
    const row = prefs.get(userId);
    if (channel === 'push' && row && !row.pushEnabled) return false;
    return parseSwitches(row?.categories ?? '{}').announcement[channel];
  };

  const inApp = ids.filter((id) => reachable(id, 'inApp'));
  if (inApp.length > 0) {
    await prisma.notification.createMany({
      data: inApp.map((userId) => ({
        userId,
        type: 'ADMIN_ANNOUNCEMENT',
        title: input.title,
        body: input.body,
        href: input.href ?? null,
      })),
    });
    realtime.broadcast(inApp, { type: 'notification.new' });
  }

  const pushIds = ids.filter((id) => reachable(id, 'push'));
  const push = await sendPush(pushIds, {
    title: input.title,
    body: input.body,
    data: input.href ? { href: input.href } : {},
    category: 'announcement',
  });
  return { delivered: inApp.length, pushed: push.sent };
}

/**
 * Fan-out for events that touch a crowd — a new chapter goes to every follower.
 * One query for the switches, one insert for the inbox and one push per
 * language, so a writer with 50k followers does not cost 50k round trips.
 */
export async function notifyMany(inputs: NotifyInput[]): Promise<void> {
  if (inputs.length === 0) return;
  try {
    const userIds = [...new Set(inputs.map((input) => input.userId))];
    const [prefRows, readers] = await Promise.all([
      prisma.notificationPreference.findMany({ where: { userId: { in: userIds } } }),
      prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, locale: true } }),
    ]);
    const prefs = new Map<string, PreferenceRow>(prefRows.map((row) => [row.userId, row]));
    const locales = new Map(readers.map((row) => [row.id, row.locale]));

    const inbox: Array<{
      userId: string;
      type: string;
      title: string;
      body: string | null;
      titleKey: string;
      params: string | null;
      bodyKey: string | null;
      bodyParams: string | null;
      href: string | null;
    }> = [];
    const pushByLocale = new Map<
      string,
      {
        userIds: string[];
        title: string;
        body: string;
        data: Record<string, unknown>;
        category: NotificationCategory;
      }
    >();

    for (const input of inputs) {
      const switches = parseSwitches(prefs.get(input.userId)?.categories ?? '{}');
      const category = notificationCategory(input.type);

      if (switches[category].inApp) {
        // The legacy columns keep the Hindi rendering so older clients still
        // show something; every current client prefers the key and its params.
        const title = await resolveCopy('hi', input.titleKey, input.params);
        const body = input.bodyKey
          ? await resolveCopy('hi', input.bodyKey, input.bodyParams)
          : (input.body ?? null);
        inbox.push({
          userId: input.userId,
          type: input.type,
          title,
          body,
          titleKey: input.titleKey,
          params: json(input.params),
          bodyKey: input.bodyKey ?? null,
          bodyParams: json(input.bodyParams),
          href: input.href ?? null,
        });
      }

      const master = prefs.get(input.userId);
      if ((master?.pushEnabled ?? true) && switches[category].push) {
        // The phone notification has no client to translate it, so resolve the
        // recipient's language here.
        const locale = locales.get(input.userId) ?? 'hi';
        const group = pushByLocale.get(locale) ?? {
          userIds: [],
          title: await resolveCopy(locale, input.titleKey, input.params),
          body: input.bodyKey
            ? await resolveCopy(locale, input.bodyKey, input.bodyParams)
            : (input.body ?? ''),
          data: input.href ? { href: input.href } : {},
          category,
        };
        group.userIds.push(input.userId);
        pushByLocale.set(locale, group);
      }
    }

    if (inbox.length > 0) {
      await prisma.notification.createMany({ data: inbox });
      // An open app updates its bell without waiting for the next poll.
      realtime.broadcast(
        inbox.map((row) => row.userId),
        { type: 'notification.new' },
      );
    }

    for (const group of pushByLocale.values()) {
      await sendPush(group.userIds, {
        title: group.title,
        body: group.body,
        data: group.data,
        category: group.category,
      });
    }
  } catch {
    /* the inbox is a nicety; the primary write already succeeded */
  }
}

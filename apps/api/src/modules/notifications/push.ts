import { notificationCategory, type NotificationCategory } from '@qisso/shared';
import { config } from '../../config.js';
import { prisma } from '../../lib/db.js';
import { createApnsSender } from './pushProviders/apns.js';
import { createExpoSender } from './pushProviders/expo.js';
import { createFcmSender } from './pushProviders/fcm.js';
import { createWebPushSender } from './pushProviders/webpush.js';
import type { PushMessage, PushProvider, PushSender, PushTarget } from './pushProviders/types.js';

export { createApnsSender, createExpoSender, createFcmSender, createWebPushSender };
export type { PushMessage, PushProvider, PushSender, PushTarget };

export interface PushResult {
  sent: number;
  pruned: number;
  /** Devices we did not send to: a muted switch, or a rail with no credentials. */
  skipped: number;
}

export interface PushOptions extends PushMessage {
  /** The category switch that decides whether this may ring a phone at all. */
  category?: NotificationCategory;
  notificationId?: string;
}

const EXPO_PREFIX = 'ExponentPushToken[';

/**
 * Which rail carries this row (PRD §42). A device that registered an Expo token
 * stays on Expo even when FCM/APNs are configured: only Expo can address it.
 */
export function providerFor(target: Pick<PushTarget, 'platform' | 'token'>): PushProvider {
  if (target.token.startsWith(EXPO_PREFIX)) return 'EXPO';
  if (target.platform === 'web') return 'WEBPUSH';
  if (target.platform === 'ios') return 'APNS';
  return 'FCM';
}

/** The senders cache their OAuth/APNs tokens, so they are built once per process. */
let senders: PushSender[] | null = null;

function defaultSenders(): PushSender[] {
  senders ??= [createFcmSender(), createApnsSender(), createWebPushSender(), createExpoSender()];
  return senders;
}

/** Tests inject senders pointed at a local server; production uses the configured four. */
export function setPushSendersForTests(next: PushSender[] | null): void {
  senders = next;
}

export function pushConfigured(): boolean {
  return defaultSenders().some((sender) => sender.configured());
}

/** What the clients may offer: a rail with no credentials is not advertised. */
export function pushProvidersAvailable(): Record<PushProvider, boolean> {
  const available: Record<PushProvider, boolean> = {
    FCM: false,
    APNS: false,
    WEBPUSH: false,
    EXPO: false,
  };
  for (const sender of defaultSenders()) available[sender.name] = sender.configured();
  return available;
}

interface TokenRow {
  id: string;
  userId: string;
  token: string;
  platform: string;
  p256dh: string | null;
  auth: string | null;
}

async function logDelivery(input: {
  userId: string;
  tokenId: string | null;
  provider: PushProvider;
  platform: string;
  status: 'SENT' | 'FAILED' | 'PRUNED' | 'SKIPPED';
  statusCode?: number | null;
  error?: string | null;
  category?: string | null;
  notificationId?: string | null;
}): Promise<void> {
  await prisma.pushDelivery
    .create({
      data: {
        userId: input.userId,
        tokenId: input.tokenId,
        provider: input.provider,
        platform: input.platform,
        status: input.status,
        statusCode: input.statusCode ?? null,
        error: input.error?.slice(0, 300) ?? null,
        category: input.category ?? null,
        notificationId: input.notificationId ?? null,
      },
    })
    .catch(() => undefined);
}

/**
 * A muted switch must be honoured before the phone buzzes, not after. A reader
 * with no preference row has everything on, which is what the settings screen shows.
 */
async function pushAllowed(userIds: string[], category?: NotificationCategory): Promise<Set<string>> {
  if (!category) return new Set(userIds);
  const rows = await prisma.notificationPreference.findMany({ where: { userId: { in: userIds } } });
  const byUser = new Map(rows.map((row) => [row.userId, row]));

  const allowed = new Set<string>();
  for (const userId of userIds) {
    const row = byUser.get(userId);
    if (row && !row.pushEnabled) continue;
    let switchOn = true;
    if (row) {
      try {
        const parsed = JSON.parse(row.categories) as Record<string, { push?: unknown }>;
        switchOn = parsed?.[category]?.push !== false;
      } catch {
        switchOn = true;
      }
    }
    if (switchOn) allowed.add(userId);
  }
  return allowed;
}

/**
 * Fans a notification out to every device the user has signed in on, over the
 * rail that platform requires, and keeps a receipt for each attempt. PRD §42.
 */
export async function sendPush(userIds: string[], message: PushOptions): Promise<PushResult> {
  // Without injected senders this is the production path; tests never reach a real
  // provider, because a suite must not ring a phone.
  if (config.isTest && !senders) return { sent: 0, pruned: 0, skipped: 0 };
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return { sent: 0, pruned: 0, skipped: 0 };

  const category =
    message.category ??
    (message.data?.type ? notificationCategory(String(message.data.type)) : undefined);
  const allowed = await pushAllowed(ids, category);

  const muted = ids.filter((id) => !allowed.has(id));
  for (const userId of muted) {
    await logDelivery({
      userId,
      tokenId: null,
      provider: 'FCM',
      platform: 'unknown',
      status: 'SKIPPED',
      error: 'preferences_off',
      category,
      notificationId: message.notificationId,
    });
  }
  if (allowed.size === 0) return { sent: 0, pruned: 0, skipped: muted.length };

  const rows: TokenRow[] = await prisma.pushToken.findMany({
    where: { userId: { in: [...allowed] } },
    select: { id: true, userId: true, token: true, platform: true, p256dh: true, auth: true },
  });
  if (rows.length === 0) return { sent: 0, pruned: 0, skipped: muted.length };

  const byName = new Map(defaultSenders().map((sender) => [sender.name, sender]));
  const dead: string[] = [];
  let sent = 0;
  let skipped = muted.length;

  await Promise.all(
    rows.map(async (row) => {
      const provider = providerFor(row);
      const sender = byName.get(provider);
      if (!sender?.configured()) {
        skipped += 1;
        await logDelivery({
          userId: row.userId,
          tokenId: row.id,
          provider,
          platform: row.platform,
          status: 'SKIPPED',
          error: 'provider_not_configured',
          category,
          notificationId: message.notificationId,
        });
        return;
      }

      const outcome = await sender.send(row, {
        title: message.title,
        body: message.body,
        data: message.data,
        category,
        notificationId: message.notificationId,
        url: message.url,
      });

      if (outcome.ok) {
        sent += 1;
        await logDelivery({
          userId: row.userId,
          tokenId: row.id,
          provider,
          platform: row.platform,
          status: 'SENT',
          statusCode: outcome.statusCode,
          category,
          notificationId: message.notificationId,
        });
        return;
      }

      if (outcome.invalid) {
        dead.push(row.token);
        await logDelivery({
          userId: row.userId,
          tokenId: row.id,
          provider,
          platform: row.platform,
          status: 'PRUNED',
          statusCode: outcome.statusCode,
          error: outcome.error,
          category,
          notificationId: message.notificationId,
        });
        return;
      }

      await logDelivery({
        userId: row.userId,
        tokenId: row.id,
        provider,
        platform: row.platform,
        status: 'FAILED',
        statusCode: outcome.statusCode,
        error: outcome.error,
        category,
        notificationId: message.notificationId,
      });
    }),
  );

  // A token the provider calls gone is gone: keeping it only burns quota on every
  // later send, and the device re-registers itself the moment the app opens.
  if (dead.length > 0) {
    await prisma.pushToken.deleteMany({ where: { token: { in: dead } } });
  }

  return { sent, pruned: dead.length, skipped };
}

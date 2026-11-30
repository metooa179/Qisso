import type { FastifyInstance } from 'fastify';
import {
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_TYPES,
  NOTIFICATION_TYPE_CATEGORY,
  notificationPreferenceSchema,
  pushTokenSchema,
  type NotificationCategory,
} from '@qisso/shared';
import { prisma } from '../lib/db.js';
import { badRequest } from '../lib/errors.js';
import { parse } from '../lib/http.js';
import {
  notificationPreferences,
  notificationView,
  toPreferenceView,
} from '../services/notify.js';

export async function notificationRoutes(app: FastifyInstance): Promise<void> {
  /**
   * The inbox. `category` is what the filter chips on the client send; `type`
   * stays for callers that want one exact event, and both are validated so a
   * typo cannot quietly return everything.
   */
  app.get('/notifications', async (req) => {
    const viewer = await app.authenticate(req);
    const query = req.query as {
      type?: string;
      category?: string;
      unreadOnly?: string;
      limit?: string;
    };
    const limit = Math.min(Number(query.limit ?? 50) || 50, 100);
    if (query.type && !NOTIFICATION_TYPES.includes(query.type as never)) {
      throw badRequest('unknown_notification_type', 'Unknown notification type');
    }
    if (query.category && !NOTIFICATION_CATEGORIES.includes(query.category as never)) {
      throw badRequest('unknown_notification_category', 'Unknown notification category');
    }
    // A category is a set of types, so the filter is resolved here rather than
    // stored on the row: the mapping lives in one place, in shared.
    const types = query.category
      ? NOTIFICATION_TYPES.filter(
          (type) => NOTIFICATION_TYPE_CATEGORY[type] === (query.category as NotificationCategory),
        )
      : undefined;

    const rows = await prisma.notification.findMany({
      where: {
        userId: viewer.id,
        ...(query.type ? { type: query.type } : {}),
        ...(types ? { type: { in: types } } : {}),
        ...(query.unreadOnly === 'true' ? { readAt: null } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return rows.map(notificationView);
  });

  /** The bell badge: one small call instead of the whole inbox. */
  app.get('/notifications/summary', async (req) => {
    const viewer = await app.authenticate(req);
    const [unread, total] = await Promise.all([
      prisma.notification.count({ where: { userId: viewer.id, readAt: null } }),
      prisma.notification.count({ where: { userId: viewer.id } }),
    ]);
    return { unread, total };
  });

  app.get('/notifications/preferences', async (req) => {
    const viewer = await app.authenticate(req);
    return notificationPreferences(viewer.id);
  });

  /**
   * A partial update: the settings screen sends the one switch that moved, and
   * the rest of the row keeps its previous value.
   */
  app.patch('/notifications/preferences', async (req) => {
    const viewer = await app.authenticate(req);
    const input = parse(notificationPreferenceSchema, req.body);

    const existing = await prisma.notificationPreference.findUnique({
      where: { userId: viewer.id },
    });
    const current = toPreferenceView(existing);
    const categories = { ...current.categories };
    for (const [category, value] of Object.entries(input.categories ?? {})) {
      const key = category as NotificationCategory;
      const previous = categories[key];
      categories[key] = {
        inApp: value?.inApp ?? previous.inApp,
        push: value?.push ?? previous.push,
      };
    }

    const row = await prisma.notificationPreference.upsert({
      where: { userId: viewer.id },
      create: {
        userId: viewer.id,
        categories: JSON.stringify(categories),
        pushEnabled: input.pushEnabled ?? true,
        emailEnabled: input.emailEnabled ?? false,
      },
      update: {
        categories: JSON.stringify(categories),
        ...(input.pushEnabled === undefined ? {} : { pushEnabled: input.pushEnabled }),
        ...(input.emailEnabled === undefined ? {} : { emailEnabled: input.emailEnabled }),
      },
    });
    return toPreferenceView(row);
  });

  app.post('/notifications/:id/read', async (req) => {
    const viewer = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const result = await prisma.notification.updateMany({
      where: { id, userId: viewer.id },
      data: { readAt: new Date() },
    });
    return { id, read: result.count > 0 };
  });

  app.post('/notifications/read-all', async (req) => {
    const viewer = await app.authenticate(req);
    const result = await prisma.notification.updateMany({
      where: { userId: viewer.id, readAt: null },
      data: { readAt: new Date() },
    });
    return { updated: result.count };
  });

  /** Tidying the inbox only touches rows the reader has already seen. */
  app.delete('/notifications/read', async (req) => {
    const viewer = await app.authenticate(req);
    const result = await prisma.notification.deleteMany({
      where: { userId: viewer.id, readAt: { not: null } },
    });
    return { removed: result.count };
  });

  /** Devices register here so the inbox can reach a locked phone (Expo push). */
  app.post('/notifications/push-token', async (req) => {
    const auth = await app.authenticate(req);
    const input = parse(pushTokenSchema, req.body);
    const row = await prisma.pushToken.upsert({
      where: { token: input.token },
      create: { userId: auth.id, token: input.token, platform: input.platform },
      update: { userId: auth.id, platform: input.platform, lastSeenAt: new Date() },
    });
    return { registered: true, id: row.id, platform: row.platform };
  });

  app.delete('/notifications/push-token', async (req) => {
    const auth = await app.authenticate(req);
    const input = parse(pushTokenSchema.partial({ platform: true }), req.body);
    await prisma.pushToken.deleteMany({ where: { userId: auth.id, token: input.token } });
    return { removed: true };
  });
}

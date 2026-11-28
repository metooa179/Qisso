import type { FastifyInstance } from 'fastify';
import { pushTokenSchema } from '@qisso/shared';
import { prisma } from '../lib/db.js';
import { parse } from '../lib/http.js';

export async function notificationRoutes(app: FastifyInstance): Promise<void> {
  app.get('/notifications', async (req) => {
    const viewer = await app.authenticate(req);
    const rows = await prisma.notification.findMany({
      where: { userId: viewer.id },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return rows.map((row) => ({
      id: row.id,
      type: row.type,
      titleKey: row.titleKey,
      params: readParams(row.params),
      bodyKey: row.bodyKey,
      bodyParams: readParams(row.bodyParams),
      title: row.title,
      body: row.body,
      href: row.href,
      readAt: row.readAt ? row.readAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
    }));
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

/** Params ride as JSON text; a row written before keys existed has none. */
function readParams(raw: string | null): Record<string, string | number> | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string | number>) : null;
  } catch {
    return null;
  }
}

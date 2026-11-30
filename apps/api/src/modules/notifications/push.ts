import { config } from '../../config.js';
import { prisma } from '../../lib/db.js';

const EXPO_ENDPOINT = 'https://exp.host/--/api/v2/push/send';

export function pushConfigured(): boolean {
  return true; // Expo's push service is free; the access token is only needed for enhanced security.
}

export interface PushResult {
  sent: number;
  pruned: number;
}

/** Fans a notification out to every device the user has signed in on. */
export async function sendPush(
  userIds: string[],
  message: { title: string; body: string; data?: Record<string, unknown> },
): Promise<PushResult> {
  // Tests never touch Expo: the network is not part of the contract under test.
  if (config.isTest || userIds.length === 0) return { sent: 0, pruned: 0 };

  const tokens = await prisma.pushToken.findMany({
    where: { userId: { in: userIds } },
    select: { token: true },
  });
  if (tokens.length === 0) return { sent: 0, pruned: 0 };

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (config.push.expoAccessToken) {
    headers.Authorization = `Bearer ${config.push.expoAccessToken}`;
  }

  const response = await fetch(EXPO_ENDPOINT, {
    method: 'POST',
    headers,
    body: JSON.stringify(
      tokens.map(({ token }) => ({
        to: token,
        title: message.title,
        body: message.body,
        data: message.data ?? {},
        sound: 'default',
      })),
    ),
  });
  if (!response.ok) throw new Error(`Expo push failed: ${response.status}`);

  const payload = (await response.json().catch(() => ({ data: [] }))) as {
    data?: { status: string; details?: { error?: string } }[];
  };
  const dead: string[] = [];
  (payload.data ?? []).forEach((ticket, index) => {
    if (ticket.status === 'error' && ticket.details?.error === 'DeviceNotRegistered') {
      const token = tokens[index]?.token;
      if (token) dead.push(token);
    }
  });
  if (dead.length > 0) {
    await prisma.pushToken.deleteMany({ where: { token: { in: dead } } });
  }

  return { sent: tokens.length - dead.length, pruned: dead.length };
}

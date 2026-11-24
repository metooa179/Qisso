import { prisma } from '../lib/db.js';

export interface NotifyInput {
  userId: string;
  type: 'POST_LIKE' | 'POST_COMMENT' | 'FOLLOW' | 'MESSAGE' | 'MEMBERSHIP' | 'SYSTEM';
  title: string;
  body?: string | null;
  href?: string | null;
}

/**
 * Notifications are best-effort: a failed insert must never break the action the
 * user actually asked for, so callers fire and forget.
 */
export async function notify(input: NotifyInput): Promise<void> {
  try {
    await prisma.notification.create({
      data: {
        userId: input.userId,
        type: input.type,
        title: input.title,
        body: input.body ?? null,
        href: input.href ?? null,
      },
    });
  } catch {
    /* the inbox is a nicety; the primary write already succeeded */
  }
}

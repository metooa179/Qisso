import { t, type StringKey, type StringVars } from '@qisso/shared';
import { prisma } from '../lib/db.js';
import { sendPush } from './push.js';

export interface NotifyInput {
  userId: string;
  type:
    | 'POST_LIKE'
    | 'POST_COMMENT'
    | 'FOLLOW'
    | 'MESSAGE'
    | 'CALL'
    | 'MEMBERSHIP'
    | 'SYSTEM';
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

function json(value: StringVars | undefined): string | null {
  return value ? JSON.stringify(value) : null;
}

/**
 * Notifications are best-effort: a failed insert must never break the action the
 * user actually asked for, so callers fire and forget.
 */
export async function notify(input: NotifyInput): Promise<void> {
  // The legacy columns keep the Hindi rendering so older clients still show
  // something; every current client prefers the key and its params.
  const title = t('hi', input.titleKey, input.params);
  const body = input.bodyKey ? t('hi', input.bodyKey, input.bodyParams) : (input.body ?? null);
  try {
    await prisma.notification.create({
      data: {
        userId: input.userId,
        type: input.type,
        title,
        body,
        titleKey: input.titleKey,
        params: json(input.params),
        bodyKey: input.bodyKey ?? null,
        bodyParams: json(input.bodyParams),
        href: input.href ?? null,
      },
    });
    // The phone notification has no client to translate it, so resolve the
    // recipient's language here.
    const reader = await prisma.user.findUnique({
      where: { id: input.userId },
      select: { locale: true },
    });
    await sendPush([input.userId], {
      title: t(reader?.locale, input.titleKey, input.params),
      body: input.bodyKey
        ? t(reader?.locale, input.bodyKey, input.bodyParams)
        : (input.body ?? ''),
      data: input.href ? { href: input.href } : {},
    });
  } catch {
    /* the inbox is a nicety; the primary write already succeeded */
  }
}

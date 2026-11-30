import type { FastifyInstance } from 'fastify';
import { chatTypingSchema, hasRole, openDirectSchema, sendMessageSchema } from '@qisso/shared';
import { prisma } from '../../lib/db.js';
import { realtime } from '../../lib/realtime.js';
import { badRequest, forbidden, notFound } from '../../lib/errors.js';
import { parse } from '../../lib/http.js';
import { requireFeature } from '../../lib/features.js';
import { isBlockedEitherWay } from '../profiles/follows.js';
import { notify } from '../notifications/service.js';
import { memberSelect, roomInclude, hasActiveMembership, messageView, roomView, assertCanPost } from '../chatrooms/service.js';

export async function messagingRoutes(app: FastifyInstance): Promise<void> {
  // PRD §48: an operator can switch this whole surface off without a deploy.
  app.addHook('onRequest', async (req) => {
    await requireFeature(app, req, 'messaging');
  });

  /** People a member may add: the follows in either direction, never a stranger list. */
  app.get('/chat/contacts', async (req) => {
    const viewer = await app.authenticate(req);
    const { q, roomId } = req.query as { q?: string; roomId?: string };
    const search = q?.trim() ?? '';

    const [following, followers] = await Promise.all([
      prisma.follow.findMany({
        where: { followerId: viewer.id, status: 'ACCEPTED' },
        select: { followingId: true },
        take: 200,
      }),
      prisma.follow.findMany({
        where: { followingId: viewer.id, status: 'ACCEPTED' },
        select: { followerId: true },
        take: 200,
      }),
    ]);
    const ids = new Set([
      ...following.map((row) => row.followingId),
      ...followers.map((row) => row.followerId),
    ]);
    ids.delete(viewer.id);
    if (roomId) {
      const members = await prisma.chatMember.findMany({
        where: { roomId },
        select: { userId: true },
      });
      for (const member of members) ids.delete(member.userId);
    }
    if (ids.size === 0) return [];

    const users = await prisma.user.findMany({
      where: {
        id: { in: [...ids] },
        banned: false,
        ...(search ? { displayName: { contains: search } } : {}),
      },
      select: memberSelect,
      orderBy: { displayName: 'asc' },
      take: 20,
    });
    return users.map((user) => ({
      id: user.id,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
      verifiedTier: (user.verifiedTier ?? null) as 'SILVER' | 'GOLD' | 'DIAMOND' | null,
    }));
  });

  app.get('/chat/rooms/:id/messages', async (req) => {
    const viewer = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const { after } = req.query as { after?: string };

    const room = await prisma.chatRoom.findUnique({ where: { id }, include: { members: true } });
    if (!room) throw notFound('Room not found');
    if (room.kind === 'DIRECT' && !room.members.some((member) => member.userId === viewer.id)) {
      throw forbidden('This conversation is private');
    }
    if (room.kind === 'SUPERFAN' && !(await hasActiveMembership(viewer.id))) {
      throw forbidden('Superfan room membership is required to read', 'membership_required');
    }
    if (room.kind === 'GROUP' && !room.members.some((member) => member.userId === viewer.id)) {
      throw forbidden('Join this group first', 'not_a_member');
    }

    const messages = await prisma.chatMessage.findMany({
      where: {
        roomId: id,
        ...(after ? { createdAt: { gt: new Date(after) } } : {}),
      },
      orderBy: { createdAt: 'asc' },
      take: 200,
      include: { user: { select: memberSelect } },
    });

    await prisma.chatMember.updateMany({
      where: { roomId: id, userId: viewer.id },
      data: { lastReadAt: new Date() },
    });

    return messages.map((message) => messageView(message, viewer.id));
  });

  app.post(
    '/chat/rooms/:id/messages',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const viewer = await app.authenticate(req);
      const { id } = req.params as { id: string };
      const input = parse(sendMessageSchema, req.body);
      await assertCanPost(id, viewer.id);

      const message = await prisma.chatMessage.create({
        data: {
          roomId: id,
          userId: viewer.id,
          body: input.body,
          mediaUrl: input.mediaUrl ?? null,
          mediaType: input.mediaUrl ? (input.mediaType ?? null) : null,
        },
        include: { user: { select: memberSelect } },
      });
      await prisma.chatMember.updateMany({
        where: { roomId: id, userId: viewer.id },
        data: { lastReadAt: new Date() },
      });

      const room = await prisma.chatRoom.findUnique({
        where: { id },
        include: { members: true },
      });
      const view = messageView(message, viewer.id);
      realtime.broadcast(
        (room?.members ?? []).map((member) => member.userId),
        { type: 'message.new', roomId: id, message: { ...view, mine: false } },
      );

      // Delivery is "a socket of theirs was open when the message went out". Read
      // is a separate event, sent when they open the room, so a tick that fills in
      // still means what it says.
      const deliveredTo = (room?.members ?? [])
        .filter((member) => member.userId !== viewer.id && realtime.isOnline(member.userId))
        .map((member) => member.userId);
      if (deliveredTo.length > 0) {
        realtime.send(viewer.id, {
          type: 'chat.delivered',
          roomId: id,
          messageId: message.id,
          userIds: deliveredTo,
        });
      }

      for (const member of room?.members ?? []) {
        if (member.userId === viewer.id) continue;
        void notify({
          userId: member.userId,
          type: 'MESSAGE',
          titleKey: 'notifNewMessage',
          params: { name: viewer.displayName },
          body: (input.body || (input.mediaUrl ? '📷' : '')).slice(0, 80),
          href: `/chat/${id}`,
        });
      }

      reply.code(201);
      return view;
    },
  );

  /**
   * PRD §41 typing indicator. It travels over REST rather than as a socket frame
   * so the membership check and the rate limit live with every other write; the
   * socket stays push-only.
   */
  app.post(
    '/chat/rooms/:id/typing',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (req) => {
      const viewer = await app.authenticate(req);
      const { id } = req.params as { id: string };
      const input = parse(chatTypingSchema, req.body ?? {});
      await assertCanPost(id, viewer.id);

      const members = await prisma.chatMember.findMany({
        where: { roomId: id, userId: { not: viewer.id } },
        select: { userId: true },
      });
      realtime.broadcast(
        members.map((member) => member.userId),
        {
          type: 'chat.typing',
          roomId: id,
          userId: viewer.id,
          name: viewer.displayName,
          typing: input.typing,
        },
      );
      return { ok: true };
    },
  );

  /** Opening a room is what marks it read; the peers get the tick on their socket. */
  app.post('/chat/rooms/:id/read', async (req) => {
    const viewer = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const readAt = new Date();
    const updated = await prisma.chatMember.updateMany({
      where: { roomId: id, userId: viewer.id },
      data: { lastReadAt: readAt },
    });
    if (updated.count === 0) throw forbidden('Join this group first', 'not_a_member');

    const members = await prisma.chatMember.findMany({
      where: { roomId: id, userId: { not: viewer.id } },
      select: { userId: true },
    });
    realtime.broadcast(
      members.map((member) => member.userId),
      { type: 'chat.read', roomId: id, userId: viewer.id, readAt: readAt.toISOString() },
    );
    return { readAt: readAt.toISOString() };
  });

  /** Privacy: a sender can erase their own message; everyone else sees a tombstone. */
  app.delete('/chat/messages/:messageId', async (req) => {
    const viewer = await app.authenticate(req);
    const { messageId } = req.params as { messageId: string };
    const message = await prisma.chatMessage.findUnique({ where: { id: messageId } });
    if (!message) throw notFound('Message not found');
    if (message.userId !== viewer.id && !hasRole(viewer.role, ['ADMIN'])) {
      const ownership = await prisma.chatMember.findUnique({
        where: { roomId_userId: { roomId: message.roomId, userId: viewer.id } },
      });
      // Group admins police their own room; community owners keep the old right.
      const canModerate = ownership?.role === 'OWNER' || ownership?.role === 'ADMIN';
      if (!canModerate) {
        throw forbidden('You can only delete your own messages');
      }
    }
    await prisma.chatMessage.update({
      where: { id: messageId },
      data: { deletedAt: new Date(), body: '', mediaUrl: null, mediaType: null },
    });
    return { id: messageId, deleted: true };
  });

  app.post('/chat/direct', async (req, reply) => {
    const viewer = await app.authenticate(req);
    const input = parse(openDirectSchema, req.body);
    if (input.userId === viewer.id) throw badRequest('self_thread', 'You cannot message yourself');

    const target = await prisma.user.findUnique({ where: { id: input.userId } });
    if (!target) throw notFound('User not found');

    if (await isBlockedEitherWay(viewer.id, target.id)) {
      throw forbidden('This user is not available for messages', 'blocked');
    }
    if (target.messagePrivacy === 'NOBODY') {
      throw forbidden('This user does not accept messages', 'messages_closed');
    }
    if (target.messagePrivacy === 'FOLLOWERS') {
      const follows = await prisma.follow.findUnique({
        where: { followerId_followingId: { followerId: target.id, followingId: viewer.id } },
      });
      if (follows?.status !== 'ACCEPTED') {
        throw forbidden('Only followers can send messages', 'followers_only');
      }
    }

    const existing = await prisma.chatRoom.findFirst({
      where: {
        kind: 'DIRECT',
        AND: [
          { members: { some: { userId: viewer.id } } },
          { members: { some: { userId: target.id } } },
        ],
      },
      include: roomInclude,
    });

    if (existing) return roomView(existing, viewer.id, await hasActiveMembership(viewer.id));

    const room = await prisma.chatRoom.create({
      data: {
        name: `${viewer.displayName} · ${target.displayName}`,
        kind: 'DIRECT',
        memberCount: 2,
        members: { create: [{ userId: viewer.id }, { userId: target.id }] },
      },
      include: roomInclude,
    });

    reply.code(201);
    return roomView(room, viewer.id, await hasActiveMembership(viewer.id));
  });
}

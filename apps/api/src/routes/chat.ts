import type { FastifyInstance } from 'fastify';
import {
  createRoomSchema,
  hasRole,
  openDirectSchema,
  sendMessageSchema,
  updateRoomSchema,
} from '@qisso/shared';
import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/db.js';
import { realtime } from '../lib/realtime.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { parse } from '../lib/http.js';
import { isBlockedEitherWay } from '../services/follows.js';
import { notify } from '../services/notify.js';

const peerSelect = {
  id: true,
  displayName: true,
  avatarUrl: true,
  verified: true,
  verifiedTier: true,
} as const;

type RoomRow = Prisma.ChatRoomGetPayload<{
  include: {
    members: { include: { user: { select: typeof peerSelect } } };
    messages: {
      orderBy: { createdAt: 'desc' };
      take: 1;
      include: { user: { select: { displayName: true } } };
    };
  };
}>;

function peerOf(room: RoomRow, viewerId: string) {
  if (room.kind !== 'DIRECT') return null;
  const other = room.members.find((member) => member.userId !== viewerId)?.user;
  if (!other) return null;
  return {
    id: other.id,
    displayName: other.displayName,
    avatarUrl: other.avatarUrl,
    verified: other.verified,
    verifiedTier: (other.verifiedTier ?? null) as 'SILVER' | 'GOLD' | 'DIAMOND' | null,
  };
}

async function hasActiveMembership(userId: string): Promise<boolean> {
  const membership = await prisma.membership.findUnique({ where: { userId } });
  return Boolean(
    membership && membership.status === 'ACTIVE' && membership.expiresAt.getTime() > Date.now(),
  );
}

async function roomView(room: RoomRow, viewerId: string, activeMember: boolean) {
  const membership = room.members.find((member) => member.userId === viewerId);
  const unreadCount = membership
    ? await prisma.chatMessage.count({
        where: {
          roomId: room.id,
          userId: { not: viewerId },
          deletedAt: null,
          ...(membership.lastReadAt ? { createdAt: { gt: membership.lastReadAt } } : {}),
        },
      })
    : 0;
  const last = room.messages[0];
  const peer = peerOf(room, viewerId);
  const canRead = room.kind !== 'SUPERFAN' || activeMember;

  return {
    id: room.id,
    name: peer?.displayName ?? room.name,
    kind: room.kind as 'PUBLIC' | 'SUPERFAN' | 'DIRECT',
    description: room.description,
    memberCount: room.memberCount,
    unreadCount,
    lastMessage: canRead && last
      ? {
          body: last.deletedAt ? 'यह संदेश हटा दिया गया' : last.body,
          createdAt: last.createdAt.toISOString(),
          authorName: last.user.displayName,
        }
      : null,
    peer,
    isMember: Boolean(membership),
    /** The creator who opened a community room; null for rooms the platform seeds. */
    isOwner: membership?.role === 'OWNER',
    canRead,
  };
}

const roomInclude = {
  members: { include: { user: { select: peerSelect } } },
  messages: {
    orderBy: { createdAt: 'desc' },
    take: 1,
    include: { user: { select: { displayName: true } } },
  },
} satisfies Prisma.ChatRoomInclude;

/** SUPERFAN rooms are a membership perk; DIRECT rooms follow the privacy setting. */
async function assertCanPost(roomId: string, viewerId: string): Promise<void> {
  const room = await prisma.chatRoom.findUnique({ where: { id: roomId } });
  if (!room) throw notFound('Room not found');

  if (room.kind === 'SUPERFAN' && !(await hasActiveMembership(viewerId))) {
    throw forbidden('Superfan room membership is required to post', 'membership_required');
  }

  if (room.kind === 'PUBLIC' || room.kind === 'SUPERFAN') {
    await prisma.chatMember.upsert({
      where: { roomId_userId: { roomId, userId: viewerId } },
      create: { roomId, userId: viewerId },
      update: {},
    });
    const memberCount = await prisma.chatMember.count({ where: { roomId } });
    await prisma.chatRoom.update({ where: { id: roomId }, data: { memberCount } });
  }
}

/** A community belongs to the creator who opened it; staff can step in to close one. */
const ROOM_CREATOR_ROLES = ['CREATOR', 'WRITER', 'ADMIN'];

async function ownedRoom(roomId: string, viewerId: string, viewerRole: string) {
  const room = await prisma.chatRoom.findUnique({
    where: { id: roomId },
    include: { members: { where: { userId: viewerId } } },
  });
  if (!room) throw notFound('Room not found');
  if (room.kind === 'DIRECT') throw forbidden('Direct conversations are not communities');
  const isOwner = room.members.some((member) => member.role === 'OWNER');
  if (!isOwner && !hasRole(viewerRole, ['ADMIN'])) {
    throw forbidden('Only the room owner can do this');
  }
  return { room, isOwner };
}

export async function chatRoutes(app: FastifyInstance): Promise<void> {
  app.get('/chat/rooms', async (req) => {
    const viewer = await app.authenticate(req);

    const rooms = await prisma.chatRoom.findMany({
      where: {
        OR: [{ kind: { in: ['PUBLIC', 'SUPERFAN'] } }, { members: { some: { userId: viewer.id } } }],
      },
      orderBy: [{ kind: 'asc' }, { createdAt: 'asc' }],
      include: roomInclude,
    });

    const activeMember = await hasActiveMembership(viewer.id);
    return Promise.all(rooms.map((room) => roomView(room, viewer.id, activeMember)));
  });

  app.get('/chat/rooms/:id', async (req) => {
    const viewer = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const room = await prisma.chatRoom.findUnique({ where: { id }, include: roomInclude });
    if (!room) throw notFound('Room not found');
    if (room.kind === 'DIRECT' && !room.members.some((member) => member.userId === viewer.id)) {
      throw forbidden('This conversation is private');
    }
    return roomView(room, viewer.id, await hasActiveMembership(viewer.id));
  });

  app.post('/chat/rooms/:id/join', async (req) => {
    const viewer = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const room = await prisma.chatRoom.findUnique({ where: { id } });
    if (!room) throw notFound('Room not found');
    if (room.kind === 'DIRECT') throw forbidden('Direct conversations cannot be joined');

    await assertCanPost(id, viewer.id);
    const updated = await prisma.chatRoom.findUnique({ where: { id }, include: roomInclude });
    return roomView(updated!, viewer.id, await hasActiveMembership(viewer.id));
  });

  app.post('/chat/rooms/:id/leave', async (req) => {
    const viewer = await app.authenticate(req);
    const { id } = req.params as { id: string };
    await prisma.chatMember.deleteMany({ where: { roomId: id, userId: viewer.id } });
    const memberCount = await prisma.chatMember.count({ where: { roomId: id } });
    await prisma.chatRoom.update({ where: { id }, data: { memberCount } }).catch(() => undefined);
    return { id, left: true };
  });

  /** Creator communities: the room's owner is the creator, not the platform. */
  app.post('/chat/rooms', async (req, reply) => {
    const viewer = await app.requireRole(req, ROOM_CREATOR_ROLES);
    const input = parse(createRoomSchema, req.body);
    const room = await prisma.chatRoom.create({
      data: {
        name: input.name,
        description: input.description ?? null,
        kind: 'PUBLIC',
        memberCount: 1,
        members: { create: { userId: viewer.id, role: 'OWNER' } },
      },
      include: roomInclude,
    });
    reply.code(201);
    return roomView(room, viewer.id, await hasActiveMembership(viewer.id));
  });

  app.patch('/chat/rooms/:id', async (req) => {
    const viewer = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const input = parse(updateRoomSchema, req.body);
    await ownedRoom(id, viewer.id, viewer.role);
    const room = await prisma.chatRoom.update({
      where: { id },
      data: {
        ...(input.name ? { name: input.name } : {}),
        ...(input.description === undefined ? {} : { description: input.description }),
      },
      include: roomInclude,
    });
    return roomView(room, viewer.id, await hasActiveMembership(viewer.id));
  });

  app.delete('/chat/rooms/:id', async (req) => {
    const viewer = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const { room } = await ownedRoom(id, viewer.id, viewer.role);
    await prisma.chatRoom.delete({ where: { id } });
    return { id: room.id, deleted: true };
  });

  /** Owner-only roster: who is in the community the creator runs. */
  app.get('/chat/rooms/:id/members', async (req) => {
    const viewer = await app.authenticate(req);
    const { id } = req.params as { id: string };
    await ownedRoom(id, viewer.id, viewer.role);
    const members = await prisma.chatMember.findMany({
      where: { roomId: id },
      orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
      take: 200,
      include: {
        user: {
          select: { id: true, displayName: true, avatarUrl: true, verifiedTier: true },
        },
      },
    });
    return members.map((member) => ({
      id: member.user.id,
      displayName: member.user.displayName,
      avatarUrl: member.user.avatarUrl,
      role: member.role === 'OWNER' ? ('OWNER' as const) : ('MEMBER' as const),
      verifiedTier: (member.user.verifiedTier ?? null) as 'SILVER' | 'GOLD' | 'DIAMOND' | null,
      joinedAt: member.createdAt.toISOString(),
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

    const messages = await prisma.chatMessage.findMany({
      where: {
        roomId: id,
        ...(after ? { createdAt: { gt: new Date(after) } } : {}),
      },
      orderBy: { createdAt: 'asc' },
      take: 200,
      include: {
        user: {
          select: { id: true, displayName: true, avatarUrl: true, verifiedTier: true },
        },
      },
    });

    await prisma.chatMember.updateMany({
      where: { roomId: id, userId: viewer.id },
      data: { lastReadAt: new Date() },
    });

    return messages.map((message) => ({
      id: message.id,
      roomId: message.roomId,
      body: message.deletedAt ? '' : message.body,
      createdAt: message.createdAt.toISOString(),
      deleted: Boolean(message.deletedAt),
      mine: message.userId === viewer.id,
      author: {
        id: message.user.id,
        displayName: message.user.displayName,
        avatarUrl: message.user.avatarUrl,
        verifiedTier: (message.user.verifiedTier ?? null) as 'SILVER' | 'GOLD' | 'DIAMOND' | null,
      },
    }));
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
        data: { roomId: id, userId: viewer.id, body: input.body },
        include: {
          user: { select: { id: true, displayName: true, avatarUrl: true, verifiedTier: true } },
        },
      });
      await prisma.chatMember.updateMany({
        where: { roomId: id, userId: viewer.id },
        data: { lastReadAt: new Date() },
      });

      const room = await prisma.chatRoom.findUnique({
        where: { id },
        include: { members: true },
      });
      realtime.broadcast(
        (room?.members ?? []).map((member) => member.userId),
        {
          type: 'message.new',
          roomId: id,
          message: {
            id: message.id,
            roomId: id,
            body: message.body,
            createdAt: message.createdAt.toISOString(),
            deleted: false,
            author: {
              id: message.user.id,
              displayName: message.user.displayName,
              avatarUrl: message.user.avatarUrl,
              verifiedTier: message.user.verifiedTier ?? null,
            },
          },
        },
      );

      for (const member of room?.members ?? []) {
        if (member.userId === viewer.id) continue;
        void notify({
          userId: member.userId,
          type: 'MESSAGE',
          titleKey: 'notifNewMessage',
          params: { name: viewer.displayName },
          body: input.body.slice(0, 80),
          href: `/chat/${id}`,
        });
      }

      reply.code(201);
      return {
        id: message.id,
        roomId: id,
        body: message.body,
        createdAt: message.createdAt.toISOString(),
        deleted: false,
        mine: true,
        author: {
          id: message.user.id,
          displayName: message.user.displayName,
          avatarUrl: message.user.avatarUrl,
          verifiedTier: (message.user.verifiedTier ?? null) as 'SILVER' | 'GOLD' | 'DIAMOND' | null,
        },
      };
    },
  );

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
      if (ownership?.role !== 'OWNER') {
        throw forbidden('You can only delete your own messages');
      }
    }
    await prisma.chatMessage.update({
      where: { id: messageId },
      data: { deletedAt: new Date(), body: '' },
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

import type { FastifyInstance } from 'fastify';
import { randomBytes } from 'node:crypto';
import {
  createRoomSchema,
  groupMemberRoleSchema,
  groupMemberSchema,
  groupMuteSchema,
  groupReportSchema,
  hasRole,
  openDirectSchema,
  sendMessageSchema,
  updateRoomSchema,
} from '@qisso/shared';
import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/db.js';
import { realtime } from '../lib/realtime.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { parse } from '../lib/http.js';
import { isBlockedEitherWay } from '../services/follows.js';
import { notify } from '../services/notify.js';

/** Past this many members a group needs a human, not another invite link. */
const GROUP_MEMBER_LIMIT = 500;
const INVITE_CODE_BYTES = 9;

const peerSelect = {
  id: true,
  displayName: true,
  avatarUrl: true,
  verified: true,
  verifiedTier: true,
} as const;

const memberSelect = {
  id: true,
  displayName: true,
  avatarUrl: true,
  verifiedTier: true,
} as const;

const roomInclude = {
  members: { include: { user: { select: peerSelect } } },
  messages: {
    orderBy: { createdAt: 'desc' },
    take: 1,
    include: { user: { select: { displayName: true } } },
  },
} satisfies Prisma.ChatRoomInclude;

type RoomRow = Prisma.ChatRoomGetPayload<{ include: typeof roomInclude }>;

type MessageRow = Prisma.ChatMessageGetPayload<{
  include: { user: { select: typeof memberSelect } };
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

function newInviteCode(): string {
  return randomBytes(INVITE_CODE_BYTES).toString('base64url');
}

function messageView(message: MessageRow, viewerId: string) {
  return {
    id: message.id,
    roomId: message.roomId,
    body: message.deletedAt ? '' : message.body,
    mediaUrl: message.deletedAt ? null : message.mediaUrl,
    mediaType: (message.mediaType ?? null) as 'IMAGE' | 'VIDEO' | null,
    createdAt: message.createdAt.toISOString(),
    deleted: Boolean(message.deletedAt),
    mine: message.userId === viewerId,
    author: {
      id: message.user.id,
      displayName: message.user.displayName,
      avatarUrl: message.user.avatarUrl,
      verifiedTier: (message.user.verifiedTier ?? null) as 'SILVER' | 'GOLD' | 'DIAMOND' | null,
    },
  };
}

function memberView(member: {
  role: string;
  createdAt: Date;
  mutedUntil: Date | null;
  user: { id: string; displayName: string; avatarUrl: string | null; verifiedTier: string | null };
}) {
  return {
    id: member.user.id,
    displayName: member.user.displayName,
    avatarUrl: member.user.avatarUrl,
    role: member.role as 'MEMBER' | 'ADMIN' | 'OWNER',
    verifiedTier: (member.user.verifiedTier ?? null) as 'SILVER' | 'GOLD' | 'DIAMOND' | null,
    joinedAt: member.createdAt.toISOString(),
    mutedUntil:
      member.mutedUntil && member.mutedUntil.getTime() > Date.now()
        ? member.mutedUntil.toISOString()
        : null,
  };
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
  // A group is closed to outsiders until they take the invite; the join screen
  // still needs the name, rules and member count, so the view stays readable.
  const canRead =
    room.kind === 'GROUP' ? Boolean(membership) : room.kind !== 'SUPERFAN' || activeMember;
  const role = membership?.role ?? null;
  const isGroup = room.kind === 'GROUP';

  return {
    id: room.id,
    name: peer?.displayName ?? room.name,
    kind: room.kind as 'PUBLIC' | 'SUPERFAN' | 'DIRECT' | 'GROUP',
    description: room.description,
    avatarUrl: room.avatarUrl ?? null,
    rules: room.rules ?? null,
    memberCount: room.memberCount,
    unreadCount,
    lastMessage:
      canRead && last
        ? {
            body: last.deletedAt ? '' : last.body || (last.mediaUrl ? '📷' : ''),
            createdAt: last.createdAt.toISOString(),
            authorName: last.user.displayName,
          }
        : null,
    peer,
    isMember: Boolean(membership),
    /** The creator who opened a community room or group; null for seeded rooms. */
    isOwner: role === 'OWNER',
    isAdmin: role === 'OWNER' || role === 'ADMIN',
    canRead,
    status: (room.status === 'SUSPENDED' ? 'SUSPENDED' : 'ACTIVE') as 'ACTIVE' | 'SUSPENDED',
    suspendedReason: room.suspendedReason ?? null,
    mutedUntil:
      membership?.mutedUntil && membership.mutedUntil.getTime() > Date.now()
        ? membership.mutedUntil.toISOString()
        : null,
    inviteEnabled: room.inviteEnabled,
    // Only members of a live group get the join token; it is a door key.
    inviteCode: isGroup && membership && room.inviteEnabled ? room.inviteCode : null,
  };
}

/**
 * Who may write here: a group wants membership and an unmuted pen, a superfan
 * room wants a membership, and a direct thread is closed to everyone else.
 */
async function assertCanPost(roomId: string, viewerId: string): Promise<void> {
  const room = await prisma.chatRoom.findUnique({
    where: { id: roomId },
    include: { members: { where: { userId: viewerId } } },
  });
  if (!room) throw notFound('Room not found');

  if (room.status === 'SUSPENDED') {
    throw forbidden('This group is suspended', 'group_suspended');
  }

  const membership = room.members[0];

  if (room.kind === 'DIRECT') {
    if (!membership) throw forbidden('This conversation is private');
    return;
  }

  if (room.kind === 'GROUP') {
    if (!membership) throw forbidden('Join this group first', 'not_a_member');
    if (membership.mutedUntil && membership.mutedUntil.getTime() > Date.now()) {
      throw forbidden('You are muted in this group', 'muted');
    }
    return;
  }

  if (room.kind === 'SUPERFAN' && !(await hasActiveMembership(viewerId))) {
    throw forbidden('Superfan room membership is required to post', 'membership_required');
  }

  await prisma.chatMember.upsert({
    where: { roomId_userId: { roomId, userId: viewerId } },
    create: { roomId, userId: viewerId },
    update: {},
  });
  const memberCount = await prisma.chatMember.count({ where: { roomId } });
  await prisma.chatRoom.update({ where: { id: roomId }, data: { memberCount } });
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

/** A group's own moderation ladder: owner, then the admins the owner appointed. */
async function groupForModeration(roomId: string, viewerId: string) {
  const room = await prisma.chatRoom.findUnique({
    where: { id: roomId },
    include: { members: { where: { userId: viewerId } } },
  });
  if (!room) throw notFound('Room not found');
  if (room.kind !== 'GROUP') throw forbidden('This room is not a group');
  const membership = room.members[0];
  if (!membership) throw forbidden('Join this group first', 'not_a_member');
  const isOwner = membership.role === 'OWNER';
  return { room, membership, isOwner, isAdmin: isOwner || membership.role === 'ADMIN' };
}

async function roster(roomId: string) {
  const rows = await prisma.chatMember.findMany({
    where: { roomId },
    take: GROUP_MEMBER_LIMIT,
    include: { user: { select: memberSelect } },
  });
  // OWNER sorts before ADMIN before MEMBER so the top of the list is who runs it.
  const rank: Record<string, number> = { OWNER: 0, ADMIN: 1, MEMBER: 2 };
  return rows.sort((a, b) => (rank[a.role] ?? 9) - (rank[b.role] ?? 9)).map(memberView);
}

async function syncMemberCount(roomId: string): Promise<number> {
  const memberCount = await prisma.chatMember.count({ where: { roomId } });
  await prisma.chatRoom.update({ where: { id: roomId }, data: { memberCount } });
  return memberCount;
}

export async function chatRoutes(app: FastifyInstance): Promise<void> {
  app.get('/chat/rooms', async (req) => {
    const viewer = await app.authenticate(req);

    const rooms = await prisma.chatRoom.findMany({
      where: {
        OR: [
          { kind: { in: ['PUBLIC', 'SUPERFAN'] } },
          { members: { some: { userId: viewer.id } } },
        ],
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
    if (room.kind === 'GROUP') {
      throw forbidden('Groups are joined with an invite link', 'invite_required');
    }

    await assertCanPost(id, viewer.id);
    const updated = await prisma.chatRoom.findUnique({ where: { id }, include: roomInclude });
    return roomView(updated!, viewer.id, await hasActiveMembership(viewer.id));
  });

  app.post('/chat/rooms/:id/leave', async (req) => {
    const viewer = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const membership = await prisma.chatMember.findUnique({
      where: { roomId_userId: { roomId: id, userId: viewer.id } },
    });
    // The owner leaving would orphan the group, so they close it instead.
    if (membership?.role === 'OWNER') {
      throw forbidden('Hand the group over or close it instead', 'owner_cannot_leave');
    }
    await prisma.chatMember.deleteMany({ where: { roomId: id, userId: viewer.id } });
    await syncMemberCount(id).catch(() => undefined);
    return { id, left: true };
  });

  /** Anyone may open a group; a public community stays a creator's room. */
  app.post('/chat/rooms', async (req, reply) => {
    const viewer = await app.authenticate(req);
    const input = parse(createRoomSchema, req.body);

    if (input.kind === 'GROUP') {
      const room = await prisma.chatRoom.create({
        data: {
          name: input.name,
          description: input.description ?? null,
          avatarUrl: input.avatarUrl ?? null,
          rules: input.rules ?? null,
          kind: 'GROUP',
          inviteCode: newInviteCode(),
          memberCount: 1,
          members: { create: { userId: viewer.id, role: 'OWNER' } },
        },
        include: roomInclude,
      });
      reply.code(201);
      return roomView(room, viewer.id, await hasActiveMembership(viewer.id));
    }

    if (!hasRole(viewer.role, ROOM_CREATOR_ROLES)) {
      throw forbidden('Only creators can open a community');
    }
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

    const room = await prisma.chatRoom.findUnique({ where: { id } });
    if (!room) throw notFound('Room not found');

    // Group admins keep the room presentable; only the owner opens or closes the door.
    let isOwner = false;
    if (room.kind === 'GROUP') {
      isOwner = (await groupForModeration(id, viewer.id)).isOwner;
    } else {
      isOwner = (await ownedRoom(id, viewer.id, viewer.role)).isOwner;
    }
    if (input.inviteEnabled !== undefined && !isOwner) {
      throw forbidden('Only the group owner can change invites', 'owner_only');
    }

    const updated = await prisma.chatRoom.update({
      where: { id },
      data: {
        ...(input.name ? { name: input.name } : {}),
        ...(input.description === undefined ? {} : { description: input.description }),
        ...(input.avatarUrl === undefined ? {} : { avatarUrl: input.avatarUrl }),
        ...(input.rules === undefined ? {} : { rules: input.rules }),
        ...(input.inviteEnabled === undefined ? {} : { inviteEnabled: input.inviteEnabled }),
      },
      include: roomInclude,
    });
    return roomView(updated, viewer.id, await hasActiveMembership(viewer.id));
  });

  app.delete('/chat/rooms/:id', async (req) => {
    const viewer = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const { room } = await ownedRoom(id, viewer.id, viewer.role);
    await prisma.chatRoom.delete({ where: { id } });
    return { id: room.id, deleted: true };
  });

  /** Roster: the owner and admins moderate; every member may see who is here. */
  app.get('/chat/rooms/:id/members', async (req) => {
    const viewer = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const room = await prisma.chatRoom.findUnique({ where: { id } });
    if (!room) throw notFound('Room not found');

    if (room.kind === 'GROUP') {
      const membership = await prisma.chatMember.findUnique({
        where: { roomId_userId: { roomId: id, userId: viewer.id } },
      });
      if (!membership && !hasRole(viewer.role, ['ADMIN'])) {
        throw forbidden('Join this group first', 'not_a_member');
      }
    } else {
      await ownedRoom(id, viewer.id, viewer.role);
    }
    return roster(id);
  });

  app.post('/chat/rooms/:id/members', async (req) => {
    const viewer = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const input = parse(groupMemberSchema, req.body);
    const { room, isAdmin } = await groupForModeration(id, viewer.id);
    if (!isAdmin) throw forbidden('Only the owner or an admin can add members', 'admin_only');
    if (room.status === 'SUSPENDED') throw forbidden('This group is suspended', 'group_suspended');
    if (room.memberCount >= GROUP_MEMBER_LIMIT) {
      throw conflict('group_full', 'This group is full');
    }

    const target = await prisma.user.findUnique({ where: { id: input.userId } });
    if (!target) throw notFound('User not found');
    if (await isBlockedEitherWay(viewer.id, target.id)) {
      throw forbidden('This user is not available', 'blocked');
    }

    const existing = await prisma.chatMember.findUnique({
      where: { roomId_userId: { roomId: id, userId: target.id } },
    });
    if (existing) throw conflict('already_member', 'This user is already in the group');

    await prisma.chatMember.create({ data: { roomId: id, userId: target.id } });
    await syncMemberCount(id);

    realtime.broadcast([target.id], { type: 'group.added', roomId: id, name: room.name });
    void notify({
      userId: target.id,
      type: 'SYSTEM',
      titleKey: 'notifGroupAdded',
      params: { group: room.name },
      href: `/chat/${id}`,
    });
    return roster(id);
  });

  app.delete('/chat/rooms/:id/members/:userId', async (req) => {
    const viewer = await app.authenticate(req);
    const { id, userId } = req.params as { id: string; userId: string };
    const { isAdmin } = await groupForModeration(id, viewer.id);
    if (!isAdmin) throw forbidden('Only the owner or an admin can remove members', 'admin_only');

    const target = await prisma.chatMember.findUnique({
      where: { roomId_userId: { roomId: id, userId } },
    });
    if (!target) throw notFound('This person is not in the group');
    if (target.role === 'OWNER') throw forbidden('The owner cannot be removed', 'owner_protected');
    // An admin answers to the owner, not to another admin.
    const viewerRow = await prisma.chatMember.findUnique({
      where: { roomId_userId: { roomId: id, userId: viewer.id } },
    });
    if (viewerRow?.role === 'ADMIN' && target.role === 'ADMIN') {
      throw forbidden('Only the owner can remove an admin', 'owner_only');
    }

    await prisma.chatMember.delete({ where: { id: target.id } });
    await syncMemberCount(id);
    realtime.broadcast([userId], { type: 'group.removed', roomId: id });
    return roster(id);
  });

  /** Appointing an admin is the owner's call alone. */
  app.patch('/chat/rooms/:id/members/:userId', async (req) => {
    const viewer = await app.authenticate(req);
    const { id, userId } = req.params as { id: string; userId: string };
    const input = parse(groupMemberRoleSchema, req.body);
    const { room, isOwner } = await groupForModeration(id, viewer.id);
    if (!isOwner) throw forbidden('Only the group owner can appoint admins', 'owner_only');

    const target = await prisma.chatMember.findUnique({
      where: { roomId_userId: { roomId: id, userId } },
    });
    if (!target) throw notFound('This person is not in the group');
    if (target.role === 'OWNER') {
      throw forbidden('The owner role cannot be changed', 'owner_protected');
    }

    await prisma.chatMember.update({ where: { id: target.id }, data: { role: input.role } });
    realtime.broadcast([userId], { type: 'group.role', roomId: id, role: input.role });
    void notify({
      userId,
      type: 'SYSTEM',
      titleKey: input.role === 'ADMIN' ? 'notifGroupRoleAdmin' : 'notifGroupRoleMember',
      params: { group: room.name },
      href: `/chat/${id}`,
    });
    return roster(id);
  });

  app.post('/chat/rooms/:id/members/:userId/mute', async (req) => {
    const viewer = await app.authenticate(req);
    const { id, userId } = req.params as { id: string; userId: string };
    const input = parse(groupMuteSchema, req.body);
    const { isAdmin } = await groupForModeration(id, viewer.id);
    if (!isAdmin) throw forbidden('Only the owner or an admin can mute', 'admin_only');
    if (userId === viewer.id) throw badRequest('self_mute', 'You cannot mute yourself');

    const target = await prisma.chatMember.findUnique({
      where: { roomId_userId: { roomId: id, userId } },
    });
    if (!target) throw notFound('This person is not in the group');
    if (target.role === 'OWNER') throw forbidden('The owner cannot be muted', 'owner_protected');
    const viewerRow = await prisma.chatMember.findUnique({
      where: { roomId_userId: { roomId: id, userId: viewer.id } },
    });
    if (viewerRow?.role === 'ADMIN' && target.role === 'ADMIN') {
      throw forbidden('Only the owner can mute an admin', 'owner_only');
    }

    const mutedUntil = new Date(Date.now() + input.minutes * 60_000);
    await prisma.chatMember.update({
      where: { id: target.id },
      data: { mutedUntil, mutedBy: viewer.id, mutedReason: input.reason ?? null },
    });
    realtime.broadcast([userId], {
      type: 'group.muted',
      roomId: id,
      mutedUntil: mutedUntil.toISOString(),
    });
    return roster(id);
  });

  app.delete('/chat/rooms/:id/members/:userId/mute', async (req) => {
    const viewer = await app.authenticate(req);
    const { id, userId } = req.params as { id: string; userId: string };
    const { isAdmin } = await groupForModeration(id, viewer.id);
    if (!isAdmin) throw forbidden('Only the owner or an admin can unmute', 'admin_only');

    const target = await prisma.chatMember.findUnique({
      where: { roomId_userId: { roomId: id, userId } },
    });
    if (!target) throw notFound('This person is not in the group');

    await prisma.chatMember.update({
      where: { id: target.id },
      data: { mutedUntil: null, mutedBy: null, mutedReason: null },
    });
    realtime.broadcast([userId], { type: 'group.unmuted', roomId: id });
    return roster(id);
  });

  /** The door key. Members can read it; only the owner can rotate or switch it off. */
  app.get('/chat/rooms/:id/invite', async (req) => {
    const viewer = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const { room } = await groupForModeration(id, viewer.id);
    if (!room.inviteCode) throw conflict('invites_unavailable', 'This group has no invite link');
    return {
      code: room.inviteCode,
      url: `/chat/join/${room.inviteCode}`,
      enabled: room.inviteEnabled,
    };
  });

  app.post('/chat/rooms/:id/invite/rotate', async (req) => {
    const viewer = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const { isOwner } = await groupForModeration(id, viewer.id);
    if (!isOwner) throw forbidden('Only the group owner can rotate the link', 'owner_only');

    const code = newInviteCode();
    const room = await prisma.chatRoom.update({
      where: { id },
      data: { inviteCode: code, inviteEnabled: true },
    });
    return { code, url: `/chat/join/${code}`, enabled: room.inviteEnabled };
  });

  app.get('/chat/invites/:code', async (req) => {
    const viewer = await app.authenticate(req);
    const { code } = req.params as { code: string };
    const room = await prisma.chatRoom.findUnique({
      where: { inviteCode: code },
      include: {
        members: {
          where: { role: 'OWNER' },
          include: { user: { select: { displayName: true } } },
        },
      },
    });
    if (!room || room.kind !== 'GROUP') throw notFound('This invite is not valid');
    const joined = await prisma.chatMember.findUnique({
      where: { roomId_userId: { roomId: room.id, userId: viewer.id } },
    });
    return {
      code,
      roomId: room.id,
      name: room.name,
      avatarUrl: room.avatarUrl ?? null,
      description: room.description,
      rules: room.rules,
      memberCount: room.memberCount,
      ownerName: room.members[0]?.user.displayName ?? 'Qisso',
      joined: Boolean(joined),
      status: (room.status === 'SUSPENDED' ? 'SUSPENDED' : 'ACTIVE') as 'ACTIVE' | 'SUSPENDED',
    };
  });

  app.post('/chat/invites/:code/join', async (req, reply) => {
    const viewer = await app.authenticate(req);
    const { code } = req.params as { code: string };
    const room = await prisma.chatRoom.findUnique({ where: { inviteCode: code } });
    if (!room || room.kind !== 'GROUP') throw notFound('This invite is not valid');
    if (room.status === 'SUSPENDED') throw forbidden('This group is suspended', 'group_suspended');
    if (!room.inviteEnabled) throw forbidden('Invites for this group are closed', 'invites_disabled');

    const existing = await prisma.chatMember.findUnique({
      where: { roomId_userId: { roomId: room.id, userId: viewer.id } },
    });
    if (existing) {
      const current = await prisma.chatRoom.findUniqueOrThrow({
        where: { id: room.id },
        include: roomInclude,
      });
      return roomView(current, viewer.id, await hasActiveMembership(viewer.id));
    }
    if (room.memberCount >= GROUP_MEMBER_LIMIT) {
      throw conflict('group_full', 'This group is full');
    }

    await prisma.chatMember.create({ data: { roomId: room.id, userId: viewer.id } });
    await syncMemberCount(room.id);
    const current = await prisma.chatRoom.findUniqueOrThrow({
      where: { id: room.id },
      include: roomInclude,
    });
    reply.code(201);
    return roomView(current, viewer.id, await hasActiveMembership(viewer.id));
  });

  /** Members report the room itself; the group report reaches staff with a preview. */
  app.post('/chat/rooms/:id/report', async (req, reply) => {
    const viewer = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const input = parse(groupReportSchema, req.body);
    const membership = await prisma.chatMember.findUnique({
      where: { roomId_userId: { roomId: id, userId: viewer.id } },
    });
    if (!membership) throw forbidden('Only members can report a group', 'not_a_member');

    const existing = await prisma.report.findFirst({
      where: { reporterId: viewer.id, targetType: 'GROUP', targetId: id, status: 'OPEN' },
    });
    if (existing) throw conflict('already_reported', 'You already reported this group');

    const report = await prisma.report.create({
      data: {
        reporterId: viewer.id,
        targetType: 'GROUP',
        targetId: id,
        reason: input.reason,
        details: input.details ?? null,
      },
    });
    reply.code(201);
    return { id: report.id, status: report.status };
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

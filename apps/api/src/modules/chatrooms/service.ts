
import { randomBytes } from 'node:crypto';
import { hasRole } from '@qisso/shared';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../lib/db.js';

import { forbidden, notFound } from '../../lib/errors.js';






/** Past this many members a group needs a human, not another invite link. */
export const GROUP_MEMBER_LIMIT = 500;
export const INVITE_CODE_BYTES = 9;

export const peerSelect = {
  id: true,
  displayName: true,
  avatarUrl: true,
  verified: true,
  verifiedTier: true,
} as const;

export const memberSelect = {
  id: true,
  displayName: true,
  avatarUrl: true,
  verifiedTier: true,
} as const;

export const roomInclude = {
  members: { include: { user: { select: peerSelect } } },
  messages: {
    orderBy: { createdAt: 'desc' },
    take: 1,
    include: { user: { select: { displayName: true } } },
  },
} satisfies Prisma.ChatRoomInclude;

export type RoomRow = Prisma.ChatRoomGetPayload<{ include: typeof roomInclude }>;

export type MessageRow = Prisma.ChatMessageGetPayload<{
  include: { user: { select: typeof memberSelect } };
}>;

export function peerOf(room: RoomRow, viewerId: string) {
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

export async function hasActiveMembership(userId: string): Promise<boolean> {
  const membership = await prisma.membership.findUnique({ where: { userId } });
  return Boolean(
    membership && membership.status === 'ACTIVE' && membership.expiresAt.getTime() > Date.now(),
  );
}

export function newInviteCode(): string {
  return randomBytes(INVITE_CODE_BYTES).toString('base64url');
}

export function messageView(message: MessageRow, viewerId: string) {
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

export function memberView(member: {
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

export async function roomView(room: RoomRow, viewerId: string, activeMember: boolean) {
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
export async function assertCanPost(roomId: string, viewerId: string): Promise<void> {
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
export const ROOM_CREATOR_ROLES = ['CREATOR', 'WRITER', 'ADMIN'];

export async function ownedRoom(roomId: string, viewerId: string, viewerRole: string) {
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
export async function groupForModeration(roomId: string, viewerId: string) {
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

export async function roster(roomId: string) {
  const rows = await prisma.chatMember.findMany({
    where: { roomId },
    take: GROUP_MEMBER_LIMIT,
    include: { user: { select: memberSelect } },
  });
  // OWNER sorts before ADMIN before MEMBER so the top of the list is who runs it.
  const rank: Record<string, number> = { OWNER: 0, ADMIN: 1, MEMBER: 2 };
  return rows.sort((a, b) => (rank[a.role] ?? 9) - (rank[b.role] ?? 9)).map(memberView);
}

export async function syncMemberCount(roomId: string): Promise<number> {
  const memberCount = await prisma.chatMember.count({ where: { roomId } });
  await prisma.chatRoom.update({ where: { id: roomId }, data: { memberCount } });
  return memberCount;
}

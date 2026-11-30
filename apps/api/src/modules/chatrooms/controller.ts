import type { FastifyInstance } from 'fastify';
import { createRoomSchema, groupMemberRoleSchema, groupMemberSchema, groupMuteSchema, groupReportSchema, hasRole, updateRoomSchema } from '@qisso/shared';
import { prisma } from '../../lib/db.js';
import { realtime } from '../../lib/realtime.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { createReport } from '../reports/service.js';
import type { ReportReason } from '@qisso/shared';
import { parse } from '../../lib/http.js';
import { requireFeature } from '../../lib/features.js';
import { isBlockedEitherWay } from '../profiles/follows.js';
import { notify } from '../notifications/service.js';
import { roomInclude, hasActiveMembership, roomView, assertCanPost, ROOM_CREATOR_ROLES, ownedRoom, groupForModeration, roster, syncMemberCount, GROUP_MEMBER_LIMIT, newInviteCode } from './service.js';

export async function chatRoutes(app: FastifyInstance): Promise<void> {
  // PRD §48: an operator can switch this whole surface off without a deploy.
  app.addHook('onRequest', async (req) => {
    await requireFeature(app, req, 'messaging');
  });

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

  /**
   * Members report the room itself. Membership is checked here because only a
   * member knows what goes on inside; everything else is the shared report path.
   */
  app.post('/chat/rooms/:id/report', async (req, reply) => {
    const viewer = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const input = parse(groupReportSchema, req.body);
    const membership = await prisma.chatMember.findUnique({
      where: { roomId_userId: { roomId: id, userId: viewer.id } },
    });
    if (!membership) throw forbidden('Only members can report a group', 'not_a_member');

    const report = await createReport({
      reporterId: viewer.id,
      targetType: 'GROUP',
      targetId: id,
      reason: input.reason as ReportReason,
      details: input.details,
    });
    reply.code(201);
    return report;
  });
}

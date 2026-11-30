import { prisma } from '../../lib/db.js';

import { realtime } from '../../lib/realtime.js';
import { notify } from '../notifications/service.js';


/**
 * Suspending freezes a group without deleting it: members keep the history, the
 * owner gets told why, and nothing new can be posted while staff look at it.
 */
export async function suspendGroup(
  groupId: string,
  actorId: string | null,
  reason: string,
): Promise<void> {
  const group = await prisma.chatRoom.update({
    where: { id: groupId },
    data: {
      status: 'SUSPENDED',
      suspendedReason: reason,
      suspendedAt: new Date(),
      suspendedBy: actorId,
    },
  });
  const members = await prisma.chatMember.findMany({
    where: { roomId: groupId },
    select: { userId: true, role: true },
  });
  realtime.broadcast(
    members.map((member) => member.userId),
    { type: 'group.suspended', roomId: groupId, reason },
  );
  const owner = members.find((member) => member.role === 'OWNER');
  if (owner) {
    void notify({
      userId: owner.userId,
      type: 'SYSTEM',
      titleKey: 'notifGroupSuspended',
      params: { group: group.name },
      href: `/chat/${groupId}`,
    });
  }
}

export async function reinstateGroup(groupId: string): Promise<void> {
  await prisma.chatRoom.update({
    where: { id: groupId },
    data: { status: 'ACTIVE', suspendedReason: null, suspendedAt: null, suspendedBy: null },
  });
  const members = await prisma.chatMember.findMany({
    where: { roomId: groupId },
    select: { userId: true },
  });
  realtime.broadcast(
    members.map((member) => member.userId),
    { type: 'group.reinstated', roomId: groupId },
  );
}

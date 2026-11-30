import { prisma } from '../../lib/db.js';
import { notFound } from '../../lib/errors.js';
import { notify } from '../notifications/service.js';

/**
 * Every count, feed and badge means the same thing by "follower": an edge the
 * target accepted. A pending request is a question, not a relationship, so it
 * is filtered out everywhere through this constant.
 */
export const ACCEPTED = { status: 'ACCEPTED' } as const;

export interface FollowTarget {
  id: string;
  displayName: string;
  profileVisibility: string;
}

/** A block hides both profiles from each other, whichever side created it. */
export async function isBlockedEitherWay(a: string, b: string): Promise<boolean> {
  if (a === b) return false;
  const edge = await prisma.block.findFirst({
    where: {
      OR: [
        { blockerId: a, blockedId: b },
        { blockerId: b, blockedId: a },
      ],
    },
    select: { id: true },
  });
  return Boolean(edge);
}

export async function isAcceptedFollower(followerId: string, followingId: string): Promise<boolean> {
  const edge = await prisma.follow.findUnique({
    where: { followerId_followingId: { followerId, followingId } },
    select: { status: true },
  });
  return edge?.status === 'ACCEPTED';
}

/**
 * A private profile keeps its shelf for accepted followers, its owner and the
 * moderators; everyone else only gets the header.
 */
export async function canViewProfileContent(
  viewer: { id: string; role: string } | null,
  target: { id: string; profileVisibility: string },
): Promise<boolean> {
  if (target.profileVisibility !== 'PRIVATE') return true;
  if (!viewer) return false;
  if (viewer.id === target.id) return true;
  if (viewer.role === 'ADMIN') return true;
  return isAcceptedFollower(viewer.id, target.id);
}

export async function followerCountOf(userId: string): Promise<number> {
  return prisma.follow.count({ where: { followingId: userId, ...ACCEPTED } });
}

export interface FollowResult {
  following: boolean;
  requested: boolean;
  followerCount: number;
}

/**
 * One call for follow, unfollow and "ask to follow", because the client's
 * button cannot know which of the three it is until the server answers.
 */
export async function toggleFollow(
  viewer: { id: string; displayName: string },
  target: FollowTarget,
): Promise<FollowResult> {
  const existing = await prisma.follow.findUnique({
    where: { followerId_followingId: { followerId: viewer.id, followingId: target.id } },
  });

  if (existing) {
    await prisma.follow.delete({ where: { id: existing.id } });
    return {
      following: false,
      requested: false,
      followerCount: await followerCountOf(target.id),
    };
  }

  const isPrivate = target.profileVisibility === 'PRIVATE';
  await prisma.follow.create({
    data: {
      followerId: viewer.id,
      followingId: target.id,
      status: isPrivate ? 'PENDING' : 'ACCEPTED',
    },
  });

  void notify({
    userId: target.id,
    type: 'FOLLOW',
    titleKey: isPrivate ? 'notifFollowRequest' : 'notifNewFollower',
    params: { name: viewer.displayName },
    href: isPrivate ? '/settings' : `/profile/${viewer.id}`,
  });

  return {
    following: !isPrivate,
    requested: isPrivate,
    followerCount: await followerCountOf(target.id),
  };
}

/** The owner answers a request. Accepting turns the edge live; declining drops it. */
export async function respondToFollowRequest(
  ownerId: string,
  requesterId: string,
  action: 'ACCEPT' | 'DECLINE',
): Promise<'ACCEPTED' | 'DECLINED'> {
  const edge = await prisma.follow.findUnique({
    where: { followerId_followingId: { followerId: requesterId, followingId: ownerId } },
  });
  if (!edge) throw notFound('Follow request not found');
  if (edge.status !== 'PENDING') return 'ACCEPTED';

  if (action === 'DECLINE') {
    await prisma.follow.delete({ where: { id: edge.id } });
    return 'DECLINED';
  }

  await prisma.follow.update({
    where: { id: edge.id },
    data: { status: 'ACCEPTED', respondedAt: new Date() },
  });
  void notify({
    userId: requesterId,
    type: 'FOLLOW',
    titleKey: 'notifFollowAccepted',
    href: '/notifications',
  });
  return 'ACCEPTED';
}

/**
 * Blocking is one-way in intent but two-way in effect: the edges between the
 * two accounts are cut so neither keeps a way back in through a stale follow.
 */
export async function blockUser(blockerId: string, blockedId: string): Promise<void> {
  await prisma.$transaction([
    prisma.block.upsert({
      where: { blockerId_blockedId: { blockerId, blockedId } },
      create: { blockerId, blockedId },
      update: {},
    }),
    prisma.follow.deleteMany({
      where: {
        OR: [
          { followerId: blockerId, followingId: blockedId },
          { followerId: blockedId, followingId: blockerId },
        ],
      },
    }),
  ]);
}

import { MEMBERSHIP_PLANS, type MembershipView, type TickTier } from '@qisso/shared';
import type { Membership, PaymentOrder } from '@prisma/client';
import { prisma, type Tx } from '../../lib/db.js';
import { creditCoins } from '../coins/service.js';

/**
 * A membership month is sold as a payment order, exactly like a coin pack: the
 * order row carries the plan in its `packId`, so one fulfillment path can hand
 * out either coins or a tier.
 */
export const MEMBERSHIP_PACK_PREFIX = 'membership:';

export type MembershipPlan = (typeof MEMBERSHIP_PLANS)[number];

/** The membership row as every client draws it, expired rows included. */
export function membershipViewOf(row: Membership | null): MembershipView {
  if (!row) {
    return {
      tier: null,
      status: null,
      startedAt: null,
      expiresAt: null,
      priceInPaise: null,
      daysRemaining: null,
    };
  }
  const daysRemaining = Math.max(
    0,
    Math.ceil((row.expiresAt.getTime() - Date.now()) / (24 * 60 * 60 * 1000)),
  );
  const expired = row.expiresAt.getTime() <= Date.now();
  return {
    tier: row.tier as TickTier,
    status: expired ? ('CANCELLED' as const) : (row.status as 'ACTIVE' | 'CANCELLED'),
    startedAt: row.startedAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    priceInPaise: row.priceInPaise,
    daysRemaining: expired ? 0 : daysRemaining,
  };
}

export async function membershipView(userId: string): Promise<MembershipView> {
  return membershipViewOf(await prisma.membership.findUnique({ where: { userId } }));
}

export function planForTier(tier: TickTier): MembershipPlan | null {
  return MEMBERSHIP_PLANS.find((plan) => plan.tier === tier) ?? null;
}

export function membershipPackId(plan: MembershipPlan): string {
  return `${MEMBERSHIP_PACK_PREFIX}${plan.id}`;
}

export function planForPackId(packId: string): MembershipPlan | null {
  if (!packId.startsWith(MEMBERSHIP_PACK_PREFIX)) return null;
  const id = packId.slice(MEMBERSHIP_PACK_PREFIX.length);
  return MEMBERSHIP_PLANS.find((plan) => plan.id === id) ?? null;
}

export function isMembershipPack(packId: string): boolean {
  return planForPackId(packId) !== null;
}

/** Renewals stack on top of an unexpired period instead of resetting it. */
export function nextExpiry(current: Date | null, days: number, now = new Date()): Date {
  const base = current && current.getTime() > now.getTime() ? current : now;
  return new Date(base.getTime() + days * 24 * 60 * 60 * 1000);
}

export interface MembershipActivation {
  plan: MembershipPlan;
  coinsGranted: number;
}

/**
 * Hands over a paid membership order exactly once. The PAID → CONSUMED flip is
 * the claim, so a retried webhook or a second client call finds the order taken
 * and grants nothing further.
 */
export async function applyMembership(
  tx: Tx,
  order: PaymentOrder,
): Promise<MembershipActivation | null> {
  const plan = planForPackId(order.packId);
  if (!plan) return null;

  const claim = await tx.paymentOrder.updateMany({
    where: { id: order.id, status: 'PAID' },
    data: { status: 'CONSUMED' },
  });
  if (claim.count === 0) return null;

  const existing = await tx.membership.findUnique({ where: { userId: order.userId } });
  await tx.membership.upsert({
    where: { userId: order.userId },
    create: {
      userId: order.userId,
      tier: plan.tier,
      priceInPaise: plan.priceInPaise,
      startedAt: new Date(),
      expiresAt: nextExpiry(null, plan.days),
    },
    update: {
      tier: plan.tier,
      status: 'ACTIVE',
      priceInPaise: plan.priceInPaise,
      expiresAt: nextExpiry(existing?.expiresAt ?? null, plan.days),
    },
  });

  await tx.user.update({
    where: { id: order.userId },
    data: { verified: true, verifiedTier: plan.tier, verifiedAt: new Date() },
  });

  let coinsGranted = 0;
  if (plan.tier === 'DIAMOND') {
    const credit = await creditCoins(tx, {
      userId: order.userId,
      amount: 100,
      type: 'PROMO_BONUS',
      reference: `membership:${order.id}`,
      idempotencyKey: `membership-bonus:${order.id}`,
    });
    coinsGranted = credit.credited ? 100 : 0;
  }

  return { plan, coinsGranted };
}

/** Route-side wrapper: activates a PAID membership order in its own transaction. */
export async function activatePaidOrder(order: PaymentOrder): Promise<MembershipActivation | null> {
  return prisma.$transaction((tx) => applyMembership(tx, order));
}

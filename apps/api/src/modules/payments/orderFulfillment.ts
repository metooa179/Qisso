import { prisma } from '../../lib/db.js';
import { creditCoins } from '../coins/service.js';
import { applyMembership, isMembershipPack, planForPackId } from '../subscriptions/service.js';
import { notify } from '../notifications/service.js';

export type FulfillStatus = 'credited' | 'membership_activated' | 'duplicate' | 'unknown_order';

export interface FulfillResult {
  status: FulfillStatus;
  coins?: number;
}

/**
 * The one place a paid order becomes something the buyer can use. Both branches
 * claim the order inside the same transaction that grants the entitlement, so a
 * retried webhook, a double click and a racing verifier cannot pay out twice.
 */
export async function fulfillPaymentOrder(
  orderId: string,
  providerPaymentId: string,
): Promise<FulfillResult> {
  const result = await prisma.$transaction<FulfillResult>(async (tx) => {
    const order = await tx.paymentOrder.findUnique({ where: { id: orderId } });
    if (!order) return { status: 'unknown_order' };

    const claim = await tx.paymentOrder.updateMany({
      where: { id: order.id, status: { notIn: ['PAID', 'CONSUMED'] } },
      data: { status: 'PAID', providerPaymentId, paidAt: new Date() },
    });

    if (isMembershipPack(order.packId)) {
      const fresh = await tx.paymentOrder.findUniqueOrThrow({ where: { id: order.id } });
      // An order left in PAID means the entitlement has not landed yet, so a
      // retry after a crash still finishes the job. CONSUMED means it already did.
      const activated = await applyMembership(tx, fresh);
      return activated
        ? { status: 'membership_activated' }
        : { status: 'duplicate' };
    }

    if (claim.count === 0) return { status: 'duplicate' };

    await creditCoins(tx, {
      userId: order.userId,
      amount: order.coins,
      type: 'PURCHASE',
      reference: order.id,
      // Provider-scoped so a Play receipt and a Razorpay payment can never share a key.
      idempotencyKey: `${order.provider}:${providerPaymentId}`,
    });
    return { status: 'credited', coins: order.coins };
  });

  // The receipt is only worth sending once the money and the entitlement are
  // committed; a duplicate webhook replays to 'duplicate' and stays silent.
  if (result.status === 'credited' || result.status === 'membership_activated') {
    void announceOrder(orderId);
  }
  return result;
}

/** One bell ring per successful order, whichever rail delivered the payment. */
async function announceOrder(orderId: string): Promise<void> {
  const order = await prisma.paymentOrder.findUnique({
    where: { id: orderId },
    select: { userId: true, packId: true, coins: true, amountInPaise: true, currency: true },
  });
  if (!order) return;

  const plan = planForPackId(order.packId);
  if (plan) {
    await notify({
      userId: order.userId,
      type: 'MEMBERSHIP',
      titleKey: 'notifMembershipActive',
      params: { plan: plan.label },
      bodyKey: 'notifMembershipFor',
      bodyParams: { days: plan.days, perk: plan.perks[0] ?? '' },
      href: '/membership',
    });
    return;
  }

  await notify({
    userId: order.userId,
    type: 'PAYMENT',
    titleKey: 'notifPaymentTitle',
    bodyKey: 'notifPaymentBody',
    bodyParams: { coins: order.coins },
    href: '/wallet',
  });
}

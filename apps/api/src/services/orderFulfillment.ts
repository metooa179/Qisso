import { prisma } from '../lib/db.js';
import { creditCoins } from './coins.js';
import { applyMembership, isMembershipPack } from './membership.js';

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
  return prisma.$transaction(async (tx) => {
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
}

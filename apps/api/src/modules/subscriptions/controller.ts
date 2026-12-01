import { MEMBERSHIP_PLANS, membershipSchema, membershipOrderSchema, type TickTier } from '@qisso/shared';
import type { FastifyInstance } from 'fastify';
import { config } from '../../config.js';
import { prisma } from '../../lib/db.js';
import { badRequest, forbidden, notFound, paymentRequired } from '../../lib/errors.js';
import { requireFeature } from '../../lib/features.js';
import { parse } from '../../lib/http.js';
import {
  activatePaidOrder,
  membershipPackId,
  membershipView,
  membershipViewOf,
  planForTier,
  type MembershipPlan,
} from './service.js';
import { notify } from '../notifications/service.js';
import { fulfillPaymentOrder } from '../payments/orderFulfillment.js';
import { createProviderOrder } from '../payments/razorpay.js';

function requirePlan(tier: TickTier): MembershipPlan {
  const plan = planForTier(tier);
  if (!plan) throw badRequest('unknown_plan', 'Unknown membership plan');
  return plan;
}

async function openOrder(userId: string, plan: MembershipPlan) {
  const providerOrder = await createProviderOrder({
    amountInPaise: plan.priceInPaise,
    receipt: `mbr_${userId.slice(-6)}_${Date.now()}`,
    notes: { userId, tier: plan.tier, kind: 'membership' },
  });
  return prisma.paymentOrder.create({
    data: {
      userId,
      packId: membershipPackId(plan),
      coins: 0,
      amountInPaise: plan.priceInPaise,
      provider: 'razorpay',
      providerOrderId: providerOrder.providerOrderId,
      status: 'CREATED',
    },
  });
}

export async function membershipRoutes(app: FastifyInstance): Promise<void> {
  app.get('/membership/plans', async () =>
    MEMBERSHIP_PLANS.map((plan) => ({
      id: plan.id,
      tier: plan.tier,
      label: plan.label,
      priceInPaise: plan.priceInPaise,
      days: plan.days,
      perks: [...plan.perks],
    })),
  );

  app.get('/membership', async (req) => {
    const viewer = await app.authenticate(req);
    return membershipView(viewer.id);
  });

  /**
   * Opens a Razorpay order for one membership period. The same checkout sheet
   * that buys coins pays for this, and only the verified payment activates the
   * tier — the client can never talk the server into a free month.
   */
  app.post(
    '/membership/orders',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      await requireFeature(app, req, 'premium');
      const viewer = await app.authenticate(req);
      const input = parse(membershipOrderSchema, req.body);
      const plan = requirePlan(input.tier);
      const order = await openOrder(viewer.id, plan);

      reply.code(201);
      return {
        orderId: order.id,
        provider: 'razorpay' as const,
        providerOrderId: order.providerOrderId,
        amountInPaise: order.amountInPaise,
        coins: 0,
        currency: 'INR' as const,
        keyId: config.razorpay.keyId,
        status: 'CREATED' as const,
      };
    },
  );

  app.post('/membership', async (req, reply) => {
    await requireFeature(app, req, 'premium');
    const viewer = await app.authenticate(req);
    const input = parse(membershipSchema, req.body);
    const plan = requirePlan(input.tier);

    if (input.orderId) {
      const order = await prisma.paymentOrder.findUnique({ where: { id: input.orderId } });
      if (!order) throw notFound('Order not found');
      if (order.userId !== viewer.id) throw forbidden('This order belongs to another account');
      if (order.packId !== membershipPackId(plan)) {
        throw badRequest('order_mismatch', 'This order is for a different plan');
      }

      if (order.status === 'CONSUMED') {
        reply.code(200);
        return membershipView(viewer.id);
      }
      if (order.status !== 'PAID') {
        throw paymentRequired('payment_pending', 'This order has not been paid yet');
      }

      await activatePaidOrder(order);
      reply.code(200);
      return membershipView(viewer.id);
    }

    if (!config.allowDevPayments) {
      throw paymentRequired(
        'payment_required',
        'Membership starts after a payment. Open checkout with POST /membership/orders.',
      );
    }

    // Dev shortcut: settle a local order through the real fulfillment path so a
    // demo box behaves exactly like a paid one. ALLOW_DEV_PAYMENTS is off in prod.
    const before = await prisma.membership.findUnique({ where: { userId: viewer.id } });
    const order = await openOrder(viewer.id, plan);
    await fulfillPaymentOrder(order.id, `dev_${order.id}`);

    reply.code(before ? 200 : 201);
    return membershipView(viewer.id);
  });

  app.delete('/membership', async (req) => {
    const viewer = await app.authenticate(req);
    const row = await prisma.membership.findUnique({ where: { userId: viewer.id } });
    if (!row) throw notFound('No active membership');

    const updated = await prisma.membership.update({
      where: { userId: viewer.id },
      data: { status: 'CANCELLED', expiresAt: new Date() },
    });
    await prisma.user.update({
      where: { id: viewer.id },
      data: { verified: false, verifiedTier: null },
    });
    void notify({
      userId: viewer.id,
      type: 'MEMBERSHIP',
      titleKey: 'notifSubscriptionCancelled',
      bodyKey: 'notifSubscriptionCancelledBody',
      bodyParams: { date: updated.expiresAt.toISOString().slice(0, 10) },
      href: '/membership',
    });
    return membershipViewOf(updated);
  });
}

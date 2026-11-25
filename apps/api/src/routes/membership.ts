import type { FastifyInstance } from 'fastify';
import { MEMBERSHIP_PLANS, membershipSchema, type TickTier } from '@qisso/shared';
import type { Membership } from '@prisma/client';
import { prisma } from '../lib/db.js';
import { badRequest, notFound } from '../lib/errors.js';
import { parse } from '../lib/http.js';
import { notify } from '../services/notify.js';

function toView(row: Membership | null) {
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
    const row = await prisma.membership.findUnique({ where: { userId: viewer.id } });
    return toView(row);
  });

  /**
   * Demo checkout: the plan is activated immediately. A production build routes
   * this through Razorpay and only flips the tier from the payment webhook.
   */
  app.post('/membership', async (req, reply) => {
    const viewer = await app.authenticate(req);
    const input = parse(membershipSchema, req.body);
    const plan = MEMBERSHIP_PLANS.find((candidate) => candidate.tier === input.tier);
    if (!plan) throw badRequest('unknown_plan', 'Unknown membership plan');

    const existing = await prisma.membership.findUnique({ where: { userId: viewer.id } });
    const startsAt =
      existing && existing.expiresAt.getTime() > Date.now() ? existing.expiresAt : new Date();
    const expiresAt = new Date(startsAt.getTime() + plan.days * 24 * 60 * 60 * 1000);

    const row = await prisma.membership.upsert({
      where: { userId: viewer.id },
      create: {
        userId: viewer.id,
        tier: plan.tier,
        priceInPaise: plan.priceInPaise,
        startedAt: new Date(),
        expiresAt,
      },
      update: {
        tier: plan.tier,
        status: 'ACTIVE',
        priceInPaise: plan.priceInPaise,
        expiresAt,
      },
    });

    // The tick is the visible half of a membership, so keep it in step.
    await prisma.user.update({
      where: { id: viewer.id },
      data: { verified: true, verifiedTier: plan.tier, verifiedAt: new Date() },
    });

    if (plan.tier === 'DIAMOND') {
      const wallet = await prisma.wallet.findUnique({ where: { userId: viewer.id } });
      if (wallet) {
        const balanceAfter = wallet.coinBalance + 100;
        await prisma.$transaction([
          prisma.wallet.update({
            where: { userId: viewer.id },
            data: { coinBalance: balanceAfter },
          }),
          prisma.coinTransaction.create({
            data: {
              userId: viewer.id,
              delta: 100,
              type: 'ADJUSTMENT',
              balanceAfter,
              reference: 'membership:diamond',
            },
          }),
        ]);
      }
    }

    void notify({
      userId: viewer.id,
      type: 'MEMBERSHIP',
      title: `${plan.label} मेंबरशिप चालू हो गई`,
      body: `${plan.days} दिनों के लिए · ${plan.perks[0]}`,
      href: '/membership',
    });

    reply.code(existing ? 200 : 201);
    return toView(row);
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
    return toView(updated);
  });
}

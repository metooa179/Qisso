import type { FastifyInstance } from 'fastify';
import {
  adminEarningApproveSchema,
  adminPaymentReportQuerySchema,
  adminRefundSchema,
  refundDecisionSchema,
  revenueSettingSchema,
} from '@qisso/shared';
import { config } from '../config.js';
import { audit, requireCapability } from '../lib/admin.js';
import { prisma } from '../lib/db.js';
import { conflict, notFound } from '../lib/errors.js';
import { parse } from '../lib/http.js';
import { alert } from '../lib/observability.js';
import { refundOrder } from '../services/payments.js';
import {
  approveMaturedEarnings,
  getRevenueSettings,
  toRevenueSettingView,
} from '../services/revenue.js';
import { payoutRailConfigured, payoutStatus } from '../services/payoutTransfer.js';
import { financialYear } from '../services/tds.js';

/** A leading one of these makes Excel and Sheets run the cell as a formula. */
const FORMULA_START = /^[=+\-@\t\r]/;

/**
 * One CSV cell: quoted, with embedded quotes doubled so Excel does not mangle it, and
 * text that looks like a formula defused with a leading apostrophe. Names and emails
 * are writer-supplied, so `=HYPERLINK(...)` must open as text in a finance machine.
 * Numbers are ours, so they never reach the guard (a negative amount stays a number).
 */
function cell(value: string | number | null | undefined): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (typeof value === 'string' && FORMULA_START.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function csv(rows: Array<Array<string | number>>): string {
  return rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
}

const PAYOUT_HEADER = [
  'payout_id',
  'period',
  'author_name',
  'author_email',
  'gross_coins',
  'tds_coins',
  'net_coins',
  'status',
  'provider',
  'provider_ref',
  'utr',
  'created_at',
  'processed_at',
];

/** Upper bound on a CSV export so one filing does not pull the whole ledger. */
const EXPORT_ROW_LIMIT = 20_000;

/**
 * Money ops: single orders and refunds, the payout rail's own status, the
 * settlement log, filing-ready CSV exports, and the system flag board.
 */
export async function adminFinanceRoutes(app: FastifyInstance): Promise<void> {
  app.get('/admin/payments/:id', async (req) => {
    await requireCapability(app, req, 'FINANCE');
    const { id } = req.params as { id: string };
    const order = await prisma.paymentOrder.findUnique({
      where: { id },
      include: { user: { select: { id: true, displayName: true, email: true } } },
    });
    if (!order) throw notFound('Order not found');

    // The coins this order minted are the ones a refund must claw back.
    const ledger = await prisma.coinTransaction.findMany({
      where: { userId: order.userId, reference: order.providerOrderId },
      orderBy: { createdAt: 'asc' },
      take: 200,
    });

    return {
      order: {
        id: order.id,
        coins: order.coins,
        amountInPaise: order.amountInPaise,
        status: order.status,
        provider: order.provider,
        providerOrderId: order.providerOrderId,
        providerPaymentId: order.providerPaymentId,
        packId: order.packId,
        createdAt: order.createdAt.toISOString(),
        paidAt: order.paidAt?.toISOString() ?? null,
        refundedAt: order.refundedAt?.toISOString() ?? null,
        refundReason: order.refundReason,
        user: order.user,
      },
      ledger: ledger.map((row) => ({
        id: row.id,
        delta: row.delta,
        type: row.type,
        balanceAfter: row.balanceAfter,
        reference: row.reference,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  });

    /**
   * Reverses a paid order. The order is claimed locally before the rail is called,
   * so a double click refunds once; the money comes back first, and the coins are
   * only clawed back out of the wallet, never below zero, with the shortfall
   * reported.
   */
  app.post('/admin/payments/:id/refund', async (req) => {
    const auth = await requireCapability(app, req, 'FINANCE');
    const { id } = req.params as { id: string };
    const input = parse(adminRefundSchema, req.body);
    return refundOrder({ orderId: id, reason: input.reason, actorId: auth.id });
  });

  /**
   * Payment report (PRD §16): what came in, what went back, what failed, split
   * by rail, method and day. Finance reads this before opening a single order.
   */
  app.get('/admin/payments/report', async (req) => {
    await requireCapability(app, req, 'FINANCE');
    const query = parse(adminPaymentReportQuerySchema, req.query);
    const to = query.to ? new Date(query.to) : new Date();
    const from = query.from
      ? new Date(query.from)
      : new Date(to.getTime() - query.days * 24 * 60 * 60 * 1000);

    const orders = await prisma.paymentOrder.findMany({
      where: { createdAt: { gte: from, lte: to } },
      select: {
        status: true,
        provider: true,
        method: true,
        amountInPaise: true,
        createdAt: true,
        paidAt: true,
        refundedAt: true,
      },
    });

    const counts: Record<string, number> = {};
    const byProvider = new Map<string, { count: number; collectedPaise: number }>();
    const byMethod = new Map<string, { count: number; collectedPaise: number }>();
    const byDay = new Map<string, { collectedPaise: number; failed: number }>();
    let collectedPaise = 0;
    let refundedPaise = 0;
    let failed = 0;

    for (const order of orders) {
      counts[order.status] = (counts[order.status] ?? 0) + 1;
      const day = order.createdAt.toISOString().slice(0, 10);
      const bucket = byDay.get(day) ?? { collectedPaise: 0, failed: 0 };
      if (order.status === 'PAID' || order.status === 'REFUNDING' || order.status === 'REFUNDED') {
        collectedPaise += order.amountInPaise;
        const provider = byProvider.get(order.provider) ?? { count: 0, collectedPaise: 0 };
        provider.count += 1;
        provider.collectedPaise += order.amountInPaise;
        byProvider.set(order.provider, provider);
        const method = byMethod.get(order.method ?? 'UNKNOWN') ?? {
          count: 0,
          collectedPaise: 0,
        };
        method.count += 1;
        method.collectedPaise += order.amountInPaise;
        byMethod.set(order.method ?? 'UNKNOWN', method);
        bucket.collectedPaise += order.amountInPaise;
      }
      if (order.status === 'REFUNDED') refundedPaise += order.amountInPaise;
      if (order.status === 'FAILED') {
        failed += 1;
        bucket.failed += 1;
      }
      byDay.set(day, bucket);
    }

    const openRefundRequests = await prisma.paymentOrder.count({
      where: { refundRequestStatus: 'REQUESTED' },
    });
    const attempts = orders.filter((o) => o.status !== 'CREATED' && o.status !== 'PENDING').length;

    return {
      from: from.toISOString(),
      to: to.toISOString(),
      counts,
      collectedPaise,
      refundedPaise,
      netPaise: collectedPaise - refundedPaise,
      failureRate: attempts === 0 ? 0 : Math.round((failed / attempts) * 1000) / 1000,
      openRefundRequests,
      byProvider: [...byProvider.entries()]
        .map(([provider, value]) => ({ provider, ...value }))
        .sort((a, b) => b.collectedPaise - a.collectedPaise),
      byMethod: [...byMethod.entries()]
        .map(([method, value]) => ({ method, ...value }))
        .sort((a, b) => b.collectedPaise - a.collectedPaise),
      byDay: [...byDay.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([day, value]) => ({ day, ...value })),
    };
  });

  /** The split every earning uses (PRD §17.1). Finance owns these numbers. */
  app.get('/admin/revenue-settings', async (req) => {
    await requireCapability(app, req, 'FINANCE');
    return toRevenueSettingView(await getRevenueSettings());
  });

  app.patch('/admin/revenue-settings', async (req) => {
    const auth = await requireCapability(app, req, 'FINANCE');
    const parsed = parse(revenueSettingSchema, req.body);
    const input = { ...parsed, note: parsed.note?.trim() ? parsed.note.trim() : null };
    const before = await getRevenueSettings();
    const updated = await prisma.revenueSetting.upsert({
      where: { id: 'global' },
      create: { id: 'global', ...input, updatedBy: auth.id },
      update: { ...input, updatedBy: auth.id },
    });
    // The change decides what every future sale is worth, so it is audited with
    // both sides of the numbers rather than just the new ones.
    await audit(auth.id, 'REVENUE_SETTINGS_UPDATED', 'SETTINGS', 'global', {
      before: {
        premiumShareBps: before.premiumShareBps,
        giftShareBps: before.giftShareBps,
        adShareBps: before.adShareBps,
        gatewayFeeBps: before.gatewayFeeBps,
        holdDays: before.holdDays,
        minPayoutCoins: before.minPayoutCoins,
      },
      after: {
        premiumShareBps: updated.premiumShareBps,
        giftShareBps: updated.giftShareBps,
        adShareBps: updated.adShareBps,
        gatewayFeeBps: updated.gatewayFeeBps,
        holdDays: updated.holdDays,
        minPayoutCoins: updated.minPayoutCoins,
      },
    });
    return toRevenueSettingView(updated);
  });

  /**
   * Moves pending earnings to approved. The dashboard does this on its own once
   * the refund window passes; this is for finance releasing money early or
   * clearing a backlog after the window was shortened.
   */
  app.post('/admin/earnings/approve', async (req) => {
    const auth = await requireCapability(app, req, 'FINANCE');
    const input = parse(adminEarningApproveSchema, req.body ?? {});
    const result = await approveMaturedEarnings(input);
    await audit(auth.id, 'EARNINGS_APPROVED', 'EARNING', input.authorId ?? 'queue', result);
    return result;
  });

  /**
   * Approves a buyer's refund request: the money moves through the same claim,
   * rail call and clawback as a direct admin refund, then the request closes.
   */
  app.post('/admin/payments/:id/refund-request/approve', async (req) => {
    const auth = await requireCapability(app, req, 'FINANCE');
    const { id } = req.params as { id: string };
    const input = parse(refundDecisionSchema, req.body);
    const order = await prisma.paymentOrder.findUnique({ where: { id } });
    if (!order) throw notFound('Order not found');
    if (order.refundRequestStatus !== 'REQUESTED') {
      throw conflict('no_refund_request', 'This order has no open refund request');
    }

    const result = await refundOrder({
      orderId: id,
      reason: order.refundRequestReason ?? input.note ?? 'Buyer refund request',
      actorId: auth.id,
    });

    await prisma.paymentOrder.update({
      where: { id },
      data: {
        refundRequestStatus: 'APPROVED',
        refundDecidedAt: new Date(),
        refundDecidedBy: auth.id,
        refundDecisionNote: input.note ?? null,
      },
    });
    await audit(auth.id, 'REFUND_REQUEST_APPROVED', 'ORDER', id, {
      amountInPaise: order.amountInPaise,
      coinsClawedBack: result.coinsClawedBack,
      note: input.note ?? null,
    });
    return { ...result, refundRequestStatus: 'APPROVED' as const };
  });

  app.post('/admin/payments/:id/refund-request/reject', async (req) => {
    const auth = await requireCapability(app, req, 'FINANCE');
    const { id } = req.params as { id: string };
    const input = parse(refundDecisionSchema, req.body);
    const order = await prisma.paymentOrder.findUnique({ where: { id } });
    if (!order) throw notFound('Order not found');
    if (order.refundRequestStatus !== 'REQUESTED') {
      throw conflict('no_refund_request', 'This order has no open refund request');
    }

    const updated = await prisma.paymentOrder.update({
      where: { id },
      data: {
        refundRequestStatus: 'REJECTED',
        refundDecidedAt: new Date(),
        refundDecidedBy: auth.id,
        refundDecisionNote: input.note ?? null,
      },
    });
    await audit(auth.id, 'REFUND_REQUEST_REJECTED', 'ORDER', id, { note: input.note ?? null });
    return { id: updated.id, status: updated.status, refundRequestStatus: 'REJECTED' as const };
  });

  /** Pulls the rail's view of one payout; unchanged rows still return the local state. */
  app.get('/admin/payouts/:id/status', async (req) => {
    await requireCapability(app, req, 'FINANCE');
    const { id } = req.params as { id: string };
    const payout = await prisma.payoutRequest.findUnique({ where: { id } });
    if (!payout) throw notFound('Payout not found');

    if (!payout.providerRef || !payoutRailConfigured()) {
      return {
        id: payout.id,
        status: payout.status,
        utr: payout.utr,
        provider: payout.provider ?? 'manual',
        synced: false,
        note: payout.providerRef ? 'Payout rail is not configured' : 'No rail reference recorded',
      };
    }

    try {
      const rail = await payoutStatus(payout.providerRef);
      const nextStatus =
        rail.status === 'processed' || rail.status === 'reversed' ? 'PAID' : payout.status;
      const updated = await prisma.payoutRequest.update({
        where: { id },
        data: {
          utr: rail.utr ?? payout.utr,
          failureReason: rail.failureReason ?? payout.failureReason,
          ...(nextStatus === 'PAID' ? { processedAt: new Date(), status: nextStatus } : {}),
        },
      });
      return {
        id: updated.id,
        status: updated.status,
        utr: updated.utr,
        provider: 'razorpayx',
        railStatus: rail.status,
        synced: true,
      };
    } catch (error) {
      return {
        id: payout.id,
        status: payout.status,
        utr: payout.utr,
        provider: 'razorpayx',
        synced: false,
        note: error instanceof Error ? error.message : 'Rail lookup failed',
      };
    }
  });

  app.get('/admin/settlements', async (req) => {
    await requireCapability(app, req, 'FINANCE');
    const query = req.query as { limit?: string };
    const rows = await prisma.settlementRun.findMany({
      orderBy: { startedAt: 'desc' },
      take: Math.min(100, Number(query.limit) || 30),
    });
    return rows.map((row) => ({
      id: row.id,
      period: row.period,
      trigger: row.trigger,
      payoutCount: row.payoutCount,
      grossCoins: row.grossCoins,
      tdsCoins: row.tdsCoins,
      netCoins: row.netCoins,
      skipped: row.skipped,
      failure: row.failure,
      startedAt: row.startedAt.toISOString(),
      finishedAt: row.finishedAt?.toISOString() ?? null,
    }));
  });

  app.get('/admin/exports/payouts.csv', async (req, reply) => {
    await requireCapability(app, req, 'FINANCE');
    const query = req.query as { period?: string };
    const rows = await prisma.payoutRequest.findMany({
      where: query.period ? { period: query.period } : {},
      orderBy: { createdAt: 'asc' },
      include: { author: { select: { displayName: true, email: true } } },
      take: EXPORT_ROW_LIMIT,
    });
    if (rows.length === EXPORT_ROW_LIMIT) reply.header('X-Export-Truncated', 'true');

    const body = csv([
      PAYOUT_HEADER,
      ...rows.map((payout) => [
        payout.id,
        payout.period ?? '',
        payout.author.displayName,
        payout.author.email,
        payout.grossCoins || payout.coins,
        payout.tdsCoins,
        payout.netCoins || payout.grossCoins || payout.coins,
        payout.status,
        payout.provider ?? 'manual',
        payout.providerRef ?? '',
        payout.utr ?? '',
        payout.createdAt.toISOString(),
        payout.processedAt?.toISOString() ?? '',
      ]),
    ]);
    reply.type('text/csv; charset=utf-8');
    reply.header('content-disposition', 'attachment; filename="qisso-payouts.csv"');
    return body;
  });

  /** Section 194J working: what was withheld per writer this financial year. */
  app.get('/admin/exports/tds.csv', async (req, reply) => {
    await requireCapability(app, req, 'FINANCE');
    const fy = financialYear();
    const rows = await prisma.payoutRequest.findMany({
      where: { status: 'PAID', createdAt: { gte: fy.start, lte: fy.end } },
      orderBy: { createdAt: 'asc' },
      include: {
        author: { select: { displayName: true, email: true, kyc: { select: { panLast4: true, status: true } } } },
      },
      take: EXPORT_ROW_LIMIT,
    });
    if (rows.length === EXPORT_ROW_LIMIT) reply.header('X-Export-Truncated', 'true');

    const body = csv([
      ['financial_year', 'section', 'author_name', 'author_email', 'pan_last4', 'pan_verified', ...PAYOUT_HEADER.slice(1)],
      ...rows.map((payout) => [
        fy.label,
        '194J',
        payout.author.displayName,
        payout.author.email,
        payout.author.kyc?.panLast4 ?? '',
        payout.author.kyc?.status === 'VERIFIED' ? 'yes' : 'no',
        payout.id,
        payout.period ?? '',
        payout.grossCoins || payout.coins,
        payout.tdsCoins,
        payout.netCoins || payout.grossCoins || payout.coins,
        payout.status,
        payout.provider ?? 'manual',
        payout.providerRef ?? '',
        payout.utr ?? '',
        payout.createdAt.toISOString(),
        payout.processedAt?.toISOString() ?? '',
      ]),
    ]);
    reply.type('text/csv; charset=utf-8');
    reply.header('content-disposition', `attachment; filename="qisso-tds-${fy.label}.csv"`);
    return body;
  });

  /** The board an on-call engineer opens first: what is wired, what is queued. */
  app.get('/admin/system', async (req) => {
    await requireCapability(app, req, 'SYSTEM');
    let database: 'ok' | 'down' = 'ok';
    try {
      await prisma.$queryRaw`SELECT 1`;
    } catch {
      database = 'down';
    }

    const [
      users,
      banned,
      writers,
      stories,
      chapters,
      pendingReview,
      openReports,
      pendingKyc,
      pendingPayouts,
      pushDevices,
      emailVerified,
      lastSettlement,
    ] = await Promise.all([
      prisma.user.count(),
      prisma.user.count({ where: { banned: true } }),
      prisma.user.count({ where: { role: 'WRITER' } }),
      prisma.story.count(),
      prisma.chapter.count(),
      prisma.story.count({ where: { reviewStatus: 'PENDING' } }),
      prisma.report.count({ where: { status: 'OPEN' } }),
      prisma.kyc.count({ where: { status: 'PENDING' } }),
      prisma.payoutRequest.count({ where: { status: { in: ['REQUESTED', 'PROCESSING'] } } }),
      prisma.pushToken.count(),
      prisma.user.count({ where: { emailVerifiedAt: { not: null } } }),
      prisma.settlementRun.findFirst({ orderBy: { startedAt: 'desc' } }),
    ]);

    return {
      environment: config.nodeEnv,
      version: '0.1.0',
      database,
      databaseProvider: config.isPostgres ? 'postgresql' : 'sqlite',
      integrations: {
        oauth: Boolean(config.oauth.google.clientId || config.oauth.facebook.appId),
        sms: config.sms.provider !== 'none',
        mail: config.mail.provider !== 'log' || config.isProduction,
        payouts: Boolean(config.payouts.razorpayx.keyId && !config.payouts.razorpayx.keyId.endsWith('_dev')),
        translation: config.translate.provider !== 'none',
        push: Boolean(config.push.expoAccessToken),
        alerts: Boolean(config.observability.alertWebhookUrl),
        sentry: Boolean(config.observability.sentryDsn),
      },
      flags: {
        moderationReview: config.moderation.requireReview,
        tdsEnabled: config.payouts.tds.enabled,
        demoAuth: config.allowDemoAuth,
        devPayments: config.allowDevPayments,
        kycAutoVerify: config.kycAutoVerify,
      },
      counts: {
        users,
        banned,
        writers,
        stories,
        chapters,
        pendingReview,
        openReports,
        pendingKyc,
        pendingPayouts,
        pushDevices,
        emailVerified,
      },
      lastSettlement: lastSettlement
        ? {
            id: lastSettlement.id,
            period: lastSettlement.period,
            trigger: lastSettlement.trigger,
            payoutCount: lastSettlement.payoutCount,
            grossCoins: lastSettlement.grossCoins,
            tdsCoins: lastSettlement.tdsCoins,
            netCoins: lastSettlement.netCoins,
            skipped: lastSettlement.skipped,
            failure: lastSettlement.failure,
            startedAt: lastSettlement.startedAt.toISOString(),
            finishedAt: lastSettlement.finishedAt?.toISOString() ?? null,
          }
        : null,
      settlementIntervalHours: 6,
    };
  });

  /** Fires the alert webhook so on-call trusts it before the first real incident. */
  app.post('/admin/system/alert-test', async (req) => {
    const auth = await requireCapability(app, req, 'SYSTEM');
    const configured = Boolean(config.observability.alertWebhookUrl);
    await alert('Qisso alert test', { actor: auth.email, at: new Date().toISOString() });
    await audit(auth.id, 'ALERT_TESTED', 'SYSTEM', 'alert-webhook', { configured });
    return { configured, sent: configured };
  });
}

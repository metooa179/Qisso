import type { FastifyInstance } from 'fastify';
import { adminRefundSchema } from '@qisso/shared';
import { config } from '../config.js';
import { audit, requireCapability } from '../lib/admin.js';
import { prisma } from '../lib/db.js';
import { conflict, notFound, serviceUnavailable } from '../lib/errors.js';
import { parse } from '../lib/http.js';
import { alert } from '../lib/observability.js';
import { isTransientDbError, withDbRetry } from '../lib/retry.js';
import { payoutRailConfigured, payoutStatus } from '../services/payoutTransfer.js';
import { financialYear } from '../services/tds.js';
import { refundPayment } from '../services/razorpay.js';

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

/** How long a refund claim may sit before another attempt may take it over. */
const REFUND_CLAIM_MS = 10 * 60 * 1000;

/**
 * Flips PAID → REFUNDING with one conditional statement, so two admins clicking
 * together cannot both reach the rail. `refundedAt` doubles as the claim stamp
 * until the refund completes, which lets a crashed attempt be retried safely —
 * the rail call carries a per-payment idempotency key.
 */
async function claimRefund(orderId: string): Promise<boolean> {
  const staleBefore = new Date(Date.now() - REFUND_CLAIM_MS);
  const claimed = await withDbRetry(() =>
    prisma.paymentOrder.updateMany({
      where: {
        id: orderId,
        OR: [{ status: 'PAID' }, { status: 'REFUNDING', refundedAt: { lt: staleBefore } }],
      },
      data: { status: 'REFUNDING', refundedAt: new Date() },
    }),
  );
  return claimed.count === 1;
}

async function releaseRefundClaim(orderId: string): Promise<void> {
  await prisma.paymentOrder.updateMany({
    where: { id: orderId, status: 'REFUNDING' },
    data: { status: 'PAID', refundedAt: null },
  });
}

function busy(): never {
  throw serviceUnavailable('db_busy', 'The ledger is busy right now — retry the refund');
}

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

    const claimed = await claimRefund(id).catch((error: unknown) => {
      if (isTransientDbError(error)) busy();
      throw error;
    });

    if (!claimed) {
      const current = await prisma.paymentOrder.findUnique({ where: { id } });
      if (!current) throw notFound('Order not found');
      if (current.status === 'REFUNDED') {
        throw conflict('already_refunded', 'This order was already refunded');
      }
      if (current.status === 'REFUNDING') {
        throw conflict('refund_in_progress', 'A refund for this order is already in flight');
      }
      throw conflict('not_refundable', 'Only paid orders can be refunded');
    }

    const order = await prisma.paymentOrder.findUniqueOrThrow({ where: { id } });
    let refundId: string | null = null;
    if (order.providerPaymentId) {
      try {
        const refund = await refundPayment({
          paymentId: order.providerPaymentId,
          amountInPaise: order.amountInPaise,
          reason: input.reason,
          idempotencyKey: `refund-${order.providerPaymentId}-${order.amountInPaise}`,
        });
        refundId = refund.refundId;
      } catch (error) {
        await releaseRefundClaim(order.id);
        await alert('Refund failed at the rail', {
          orderId: order.id,
          reason: error instanceof Error ? error.message : 'unknown',
        });
        throw conflict('refund_failed', error instanceof Error ? error.message : 'Refund failed');
      }
    }

    const result = await withDbRetry(() => prisma.$transaction(async (tx) => {
      const closed = await tx.paymentOrder.updateMany({
        where: { id: order.id, status: 'REFUNDING' },
        data: { status: 'REFUNDED', refundedAt: new Date(), refundReason: input.reason },
      });
      if (closed.count === 0) {
        throw conflict('refund_state_changed', 'This order is no longer refundable');
      }

      const wallet = await tx.wallet.findUniqueOrThrow({ where: { userId: order.userId } });
      const clawback = Math.min(order.coins, wallet.coinBalance);
      if (clawback > 0) {
        const after = await tx.wallet.update({
          where: { userId: order.userId },
          data: { coinBalance: { decrement: clawback } },
        });
        await tx.coinTransaction.create({
          data: {
            userId: order.userId,
            delta: -clawback,
            type: 'REFUND',
            balanceAfter: after.coinBalance,
            reference: order.providerOrderId,
            idempotencyKey: `refund-${order.id}`,
          },
        });
      }
      return { clawback, balance: wallet.coinBalance - clawback };
    })).catch((error: unknown) => {
      if (isTransientDbError(error)) busy();
      throw error;
    });

    await audit(auth.id, 'PAYMENT_REFUNDED', 'ORDER', order.id, {
      reason: input.reason,
      amountInPaise: order.amountInPaise,
      coinsClawedBack: result.clawback,
      refundId,
    });

    return {
      id: order.id,
      status: 'REFUNDED' as const,
      coinsClawedBack: result.clawback,
      shortfallCoins: order.coins - result.clawback,
      coinBalance: result.balance,
      refundId,
    };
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

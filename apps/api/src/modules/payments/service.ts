import { RAZORPAY_COUNTRIES, REFUND_REQUEST_WINDOW_DAYS, type PaymentHistoryRow, type PaymentMethod, type PaymentMethodsView, type PaymentProvider, type StorePlatform } from '@qisso/shared';
import { config } from '../../config.js';
import { conflict, serviceUnavailable } from '../../lib/errors.js';
import { alert } from '../../lib/observability.js';
import { isTransientDbError, withDbRetry } from '../../lib/retry.js';
import { prisma } from '../../lib/db.js';
import { postCoins } from '../coins/service.js';
import { refundPayment } from './razorpay.js';

const INDIAN_METHODS: PaymentMethod[] = ['UPI', 'CARD', 'NETBANKING', 'WALLET'];
const INTERNATIONAL_METHODS: PaymentMethod[] = ['CARD', 'WALLET'];

/**
 * Where a checkout in this country, on this device, has to go (PRD §16).
 *
 * The native apps never see a gateway: Google Play and the App Store both
 * require digital goods to be sold through their own billing. India gets
 * Razorpay, which is the only rail here with UPI. Everywhere else the operator
 * picks the provider; when that provider has no credentials we fall back to
 * Razorpay rather than leave an international reader unable to buy.
 */
export function resolveCheckout(params: {
  country?: string | null;
  platform?: StorePlatform | null;
}): PaymentMethodsView {
  const country = (params.country ?? 'IN').toUpperCase();

  if (params.platform) {
    return {
      country,
      currency: 'INR',
      provider: 'store',
      configured: config.storeBilling.enabled,
      storeRequired: true,
      fallback: false,
      methods: ['STORE'],
    };
  }

  if ((RAZORPAY_COUNTRIES as readonly string[]).includes(country)) {
    return {
      country,
      currency: 'INR',
      provider: 'razorpay',
      configured: razorpayConfigured(),
      storeRequired: false,
      fallback: false,
      methods: INDIAN_METHODS,
    };
  }

  const preferred = config.payments.internationalProvider;
  const preferredReady = providerConfigured(preferred);
  const fallback = !preferredReady && razorpayConfigured();
  const provider: PaymentProvider = preferredReady ? preferred : 'razorpay';
  return {
    country,
    currency: 'INR',
    provider,
    configured: preferredReady || fallback,
    storeRequired: false,
    fallback,
    methods: preferredReady ? INTERNATIONAL_METHODS : INDIAN_METHODS,
  };
}

/**
 * Rails this build can actually open a checkout on. A provider joins this list
 * together with its order-creation adapter in `razorpay.ts`; until then an
 * operator's preference is honoured by falling back rather than by pretending.
 */
const GATEWAYS_WITH_ADAPTER: PaymentProvider[] = ['razorpay'];

/** A dev key means the rail is simulated, which still counts as usable. */
export function razorpayConfigured(): boolean {
  return Boolean(config.razorpay.keyId && config.razorpay.keySecret);
}

function providerConfigured(provider: PaymentProvider): boolean {
  if (provider === 'razorpay') return razorpayConfigured();
  if (provider === 'stripe') {
    return GATEWAYS_WITH_ADAPTER.includes('stripe') && Boolean(config.payments.stripeSecret);
  }
  if (provider === 'paddle') {
    return GATEWAYS_WITH_ADAPTER.includes('paddle') && Boolean(config.payments.paddleApiKey);
  }
  return config.storeBilling.enabled;
}

/** The provider a pack purchase must use, refusing one that cannot be reached. */
export function checkoutProvider(view: PaymentMethodsView): PaymentProvider {
  if (!view.configured) {
    throw serviceUnavailable('provider_unavailable', 'No payment provider is configured');
  }
  return view.provider;
}

/** The checkout sheet is open and we are waiting on the rail. */
export async function markOrderPending(orderId: string): Promise<string> {
  const order = await prisma.paymentOrder.findUnique({ where: { id: orderId } });
  if (!order) throw conflict('unknown_order', 'Order not found');
  if (order.status === 'PENDING') return order.status;
  if (order.status !== 'CREATED') return order.status;

  await prisma.paymentOrder.updateMany({
    where: { id: orderId, status: 'CREATED' },
    data: { status: 'PENDING', pendingAt: new Date() },
  });
  const fresh = await prisma.paymentOrder.findUniqueOrThrow({ where: { id: orderId } });
  return fresh.status;
}

/**
 * Records a failed attempt. A paid order never becomes failed — the rail's
 * webhook may simply have arrived first — so this only moves CREATED/PENDING.
 */
export async function markOrderFailed(
  orderId: string,
  failure: { code?: string | null; reason?: string | null },
): Promise<string> {
  await prisma.paymentOrder.updateMany({
    where: { id: orderId, status: { in: ['CREATED', 'PENDING'] } },
    data: {
      status: 'FAILED',
      failedAt: new Date(),
      failureCode: failure.code?.slice(0, 60) ?? null,
      failureReason: failure.reason?.slice(0, 300) ?? null,
    },
  });
  const fresh = await prisma.paymentOrder.findUniqueOrThrow({ where: { id: orderId } });
  return fresh.status;
}

/** A paid order may be refunded for this many days after the money landed. */
export function refundWindowEndsAt(paidAt: Date | null): Date | null {
  if (!paidAt) return null;
  return new Date(paidAt.getTime() + REFUND_REQUEST_WINDOW_DAYS * 24 * 60 * 60 * 1000);
}

export function isRefundable(order: {
  status: string;
  paidAt: Date | null;
  refundRequestStatus: string;
}): boolean {
  if (order.status !== 'PAID') return false;
  if (order.refundRequestStatus !== 'NONE' && order.refundRequestStatus !== 'REJECTED') return false;
  const ends = refundWindowEndsAt(order.paidAt);
  return ends !== null && ends.getTime() > Date.now();
}

export function toPaymentHistoryRow(order: {
  id: string;
  packId: string;
  coins: number;
  amountInPaise: number;
  currency: string;
  provider: string;
  method: string | null;
  status: string;
  createdAt: Date;
  paidAt: Date | null;
  failedAt: Date | null;
  failureReason: string | null;
  refundRequestStatus: string;
  refundRequestReason: string | null;
  refundedAt: Date | null;
}): PaymentHistoryRow {
  return {
    id: order.id,
    packId: order.packId,
    coins: order.coins,
    amountInPaise: order.amountInPaise,
    currency: order.currency,
    provider: order.provider as PaymentProvider,
    method: (order.method as PaymentMethod | null) ?? null,
    status: order.status as PaymentHistoryRow['status'],
    createdAt: order.createdAt.toISOString(),
    paidAt: order.paidAt?.toISOString() ?? null,
    failedAt: order.failedAt?.toISOString() ?? null,
    failureReason: order.failureReason,
    refundRequestStatus: order.refundRequestStatus as PaymentHistoryRow['refundRequestStatus'],
    refundRequestReason: order.refundRequestReason,
    refundedAt: order.refundedAt?.toISOString() ?? null,
    refundable: isRefundable(order),
  };
}

/** How long a refund claim may sit before another attempt may take it over. */
const REFUND_CLAIM_MS = 10 * 60 * 1000;

function busy(): never {
  throw serviceUnavailable('db_busy', 'The ledger is busy right now — retry the refund');
}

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

export interface RefundResult {
  id: string;
  status: 'REFUNDED';
  coinsClawedBack: number;
  shortfallCoins: number;
  coinBalance: number;
  refundId: string | null;
}

/**
 * Reverses a paid order. The order is claimed locally before the rail is called,
 * so a double click refunds once; the money comes back first, and the coins are
 * only clawed back out of the wallet, never below zero, with the shortfall
 * reported. Both an admin refunding directly and an admin approving a buyer's
 * request land here.
 */
export async function refundOrder(params: {
  orderId: string;
  reason: string;
  actorId: string;
}): Promise<RefundResult> {
  const claimed = await claimRefund(params.orderId).catch((error: unknown) => {
    if (isTransientDbError(error)) busy();
    throw error;
  });

  if (!claimed) {
    const current = await prisma.paymentOrder.findUnique({ where: { id: params.orderId } });
    if (!current) throw conflict('unknown_order', 'Order not found');
    if (current.status === 'REFUNDED') {
      throw conflict('already_refunded', 'This order was already refunded');
    }
    if (current.status === 'REFUNDING') {
      throw conflict('refund_in_progress', 'A refund for this order is already in flight');
    }
    throw conflict('not_refundable', 'Only paid orders can be refunded');
  }

  const order = await prisma.paymentOrder.findUniqueOrThrow({ where: { id: params.orderId } });
  let refundId: string | null = null;
  if (order.providerPaymentId && order.provider !== 'store') {
    try {
      const refund = await refundPayment({
        paymentId: order.providerPaymentId,
        amountInPaise: order.amountInPaise,
        reason: params.reason,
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

  const result = await withDbRetry(() =>
    prisma.$transaction(async (tx) => {
      const closed = await tx.paymentOrder.updateMany({
        where: { id: order.id, status: 'REFUNDING' },
        data: { status: 'REFUNDED', refundedAt: new Date(), refundReason: params.reason },
      });
      if (closed.count === 0) {
        throw conflict('refund_state_changed', 'This order is no longer refundable');
      }

      const wallet = await tx.wallet.findUniqueOrThrow({ where: { userId: order.userId } });
      const clawback = Math.min(order.coins, wallet.coinBalance);
      let balance = wallet.coinBalance;
      if (clawback > 0) {
        const posted = await postCoins(tx, {
          userId: order.userId,
          delta: -clawback,
          type: 'REFUND',
          reference: order.providerOrderId,
          idempotencyKey: `refund-${order.id}`,
        });
        balance = posted.coinBalance;
      }
      // The clawback and its trace commit together: a refunded balance always
      // has an admin and a reason behind it.
      await tx.auditLog.create({
        data: {
          actorId: params.actorId,
          action: 'PAYMENT_REFUNDED',
          targetType: 'ORDER',
          targetId: order.id,
          metadata: JSON.stringify({
            reason: params.reason,
            amountInPaise: order.amountInPaise,
            coinsClawedBack: clawback,
            refundId,
          }),
        },
      });
      return { clawback, balance };
    }),
  ).catch((error: unknown) => {
    if (isTransientDbError(error)) busy();
    throw error;
  });

  return {
    id: order.id,
    status: 'REFUNDED',
    coinsClawedBack: result.clawback,
    shortfallCoins: order.coins - result.clawback,
    coinBalance: result.balance,
    refundId,
  };
}

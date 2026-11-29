import type { FastifyInstance, FastifyRequest } from 'fastify';
import { COIN_PACKS, createOrderSchema, hasRole, verifyPaymentSchema } from '@qisso/shared';
import { config } from '../config.js';
import { hmacBase64, safeEqual } from '../lib/crypto.js';
import { prisma } from '../lib/db.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { parse } from '../lib/http.js';
import { toWalletView } from '../lib/serialize.js';
import { pendingPayoutCoins } from '../services/coins.js';
import { fulfillPaymentOrder } from '../services/orderFulfillment.js';
import { createProviderOrder } from '../services/razorpay.js';
import { isUniqueViolation } from './chapters.js';

interface RazorpayWebhookBody {
  event?: string;
  payload?: {
    payment?: {
      entity?: {
        id?: string;
        order_id?: string;
        amount?: number;
        status?: string;
      };
    };
  };
}

export async function commerceRoutes(app: FastifyInstance): Promise<void> {
  app.get('/wallet', async (req) => {
    const auth = await app.authenticate(req);
    const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: auth.id } });
    const pending = await pendingPayoutCoins(auth.id);
    return toWalletView(wallet, pending);
  });

  app.get('/wallet/transactions', async (req) => {
    const auth = await app.authenticate(req);
    const rows = await prisma.coinTransaction.findMany({
      where: { userId: auth.id },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return rows.map((row) => ({
      id: row.id,
      delta: row.delta,
      type: row.type,
      balanceAfter: row.balanceAfter,
      reference: row.reference,
      createdAt: row.createdAt.toISOString(),
    }));
  });

  app.get('/coin-packs', async () => {
    const packs = await prisma.coinPack.findMany({ where: { active: true } });
    if (packs.length > 0) {
      return packs.map((p) => ({
        id: p.id,
        coins: p.coins,
        priceInPaise: p.priceInPaise,
        label: p.label,
      }));
    }
    return COIN_PACKS.map((p) => ({ ...p }));
  });

  app.post('/payments/orders', async (req, reply) => {
    const auth = await app.authenticate(req);
    const { packId } = parse(createOrderSchema, req.body);

    const stored = await prisma.coinPack.findUnique({ where: { id: packId } });
    const fallback = COIN_PACKS.find((p) => p.id === packId);
    const pack = stored
      ? { id: stored.id, coins: stored.coins, priceInPaise: stored.priceInPaise }
      : fallback
        ? { id: fallback.id, coins: fallback.coins, priceInPaise: fallback.priceInPaise }
        : null;
    if (!pack) throw notFound('Coin pack not found');

    const receipt = `rcpt_${auth.id.slice(-6)}_${Date.now()}`;
    const providerOrder = await createProviderOrder({
      amountInPaise: pack.priceInPaise,
      receipt,
      notes: { userId: auth.id, packId: pack.id, coins: String(pack.coins) },
    });

    const order = await prisma.paymentOrder.create({
      data: {
        userId: auth.id,
        packId: pack.id,
        coins: pack.coins,
        amountInPaise: pack.priceInPaise,
        provider: 'razorpay',
        providerOrderId: providerOrder.providerOrderId,
        status: 'CREATED',
      },
    });

    reply.code(201);
    return {
      orderId: order.id,
      provider: 'razorpay' as const,
      providerOrderId: order.providerOrderId,
      amountInPaise: order.amountInPaise,
      coins: order.coins,
      currency: 'INR' as const,
      keyId: config.razorpay.keyId,
      status: 'CREATED' as const,
    };
  });

  /**
   * Razorpay webhook. The raw body is required for the HMAC check, so `app.ts`
   * keeps it on the request. One payment credits coins exactly once, even when
   * Razorpay retries the delivery.
   */
  app.post('/payments/webhook', async (req) => {
    const rawBody = (req as FastifyRequest & { rawBody?: string }).rawBody;
    if (!rawBody) throw badRequest('empty_body', 'Webhook body is required');

    const signature = req.headers['x-razorpay-signature'];
    if (typeof signature !== 'string') throw forbidden('Missing webhook signature');
    const expected = hmacBase64(rawBody, config.razorpay.webhookSecret);
    if (!safeEqual(signature, expected)) throw forbidden('Invalid webhook signature');

    const body = req.body as RazorpayWebhookBody;
    const entity = body.payload?.payment?.entity;
    const event = body.event;

    if (event !== 'payment.captured' && event !== 'order.paid') {
      return { status: 'ignored', reason: `unhandled_event:${event ?? 'unknown'}` };
    }
    if (!entity?.id || !entity.order_id) {
      throw badRequest('malformed_payload', 'Webhook is missing payment id or order id');
    }

    const order = await prisma.paymentOrder.findUnique({
      where: { providerOrderId: entity.order_id },
    });
    if (!order) return { status: 'ignored', reason: 'unknown_order' };
    if (typeof entity.amount === 'number' && entity.amount !== order.amountInPaise) {
      throw badRequest('amount_mismatch', 'Paid amount does not match the order');
    }

    try {
      const result = await fulfillPaymentOrder(order.id, entity.id);
      if (result.status === 'unknown_order') return { status: 'ignored', reason: 'unknown_order' };
      if (result.status === 'duplicate') return { status: 'duplicate' };
      return result.status === 'membership_activated'
        ? { status: 'membership_activated', tier: order.packId }
        : { status: 'credited', coins: result.coins };
    } catch (error) {
      if (isUniqueViolation(error)) return { status: 'duplicate' };
      throw error;
    }
  });

  /**
   * Called by Razorpay Checkout after a successful payment. Verifying the HMAC
   * here (never trusting the browser) is what makes the credit safe.
   */
  app.post('/payments/verify', async (req) => {
    const auth = await app.authenticate(req);
    const input = parse(verifyPaymentSchema, req.body);

    const order = await prisma.paymentOrder.findUnique({ where: { id: input.orderId } });
    if (!order) throw notFound('Order not found');
    if (order.userId !== auth.id) throw forbidden('This order belongs to another account');

    const expected = hmacBase64(`${order.providerOrderId}|${input.paymentId}`, config.razorpay.keySecret);
    if (!safeEqual(input.signature, expected)) {
      throw badRequest('signature_mismatch', 'Payment signature did not match');
    }

    const result = await fulfillPaymentOrder(order.id, input.paymentId);
    const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: order.userId } });

    if (result.status === 'membership_activated') {
      return { status: 'membership_activated', coins: 0, wallet: toWalletView(wallet, 0) };
    }
    if (result.status === 'duplicate') {
      return { status: 'already_paid', coins: order.coins, wallet: toWalletView(wallet, 0) };
    }

    return {
      status: 'credited',
      coins: order.coins,
      wallet: toWalletView(wallet, 0),
    };
  });

  /** Order status polling for the checkout sheet. */
  app.get('/payments/orders/:id', async (req) => {
    const auth = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const order = await prisma.paymentOrder.findUnique({ where: { id } });
    if (!order) throw notFound('Order not found');
    if (order.userId !== auth.id && !hasRole(auth.role, ['ADMIN'])) throw forbidden();
    return {
      orderId: order.id,
      status: order.status,
      coins: order.coins,
      amountInPaise: order.amountInPaise,
      providerOrderId: order.providerOrderId,
      paidAt: order.paidAt?.toISOString() ?? null,
    };
  });

  /** Local-only shortcut so the coin flow can be exercised without a Razorpay account. */
  app.post('/payments/dev-capture', async (req) => {
    if (!config.allowDevPayments) throw forbidden('dev payments are disabled');
    const auth = await app.authenticate(req);
    const { orderId } = req.body as { orderId?: string };
    if (!orderId) throw badRequest('order_required', 'orderId is required');

    const order = await prisma.paymentOrder.findUnique({ where: { id: orderId } });
    if (!order) throw notFound('Order not found');
    if (order.userId !== auth.id) throw forbidden('This order belongs to another account');
    if (order.status !== 'CREATED') throw conflict('already_paid', 'This order is already paid');

    const result = await fulfillPaymentOrder(order.id, `dev_${order.id}`);
    if (result.status === 'duplicate') throw conflict('already_paid', 'This order is already paid');

    const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: order.userId } });
    return {
      status: result.status,
      coins: result.coins ?? 0,
      wallet: toWalletView(wallet, 0),
    };
  });
}

import type { FastifyInstance } from 'fastify';
import { adminWalletQuerySchema, walletTxReviewSchema } from '@qisso/shared';
import { requireCapability } from '../../lib/admin.js';
import { prisma } from '../../lib/db.js';
import { notFound } from '../../lib/errors.js';
import { parse } from '../../lib/http.js';
import { toTransactionView, toWalletView } from '../../lib/serialize.js';
import { pendingPayoutCoins } from '../coins/service.js';

const userSelect = { id: true, displayName: true, email: true } as const;

/**
 * Admin view of the coin ledger (PRD §15). Support can read any movement and what
 * it points at; finance records the verdict, which is audited. Neither can edit a
 * row: the ledger is append-only, corrections are new ADMIN_ADJUSTMENT rows.
 */
export async function walletAdminRoutes(app: FastifyInstance): Promise<void> {
  app.get('/admin/wallet/transactions', async (req) => {
    await requireCapability(app, req, 'SUPPORT');
    const query = parse(adminWalletQuerySchema, req.query);
    const limit = query.limit ?? 25;

    const where = {
      ...(query.type ? { type: query.type } : {}),
      ...(query.reference ? { reference: query.reference } : {}),
      ...(query.userId ? { userId: query.userId } : {}),
      ...(query.from || query.to
        ? {
            createdAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(query.to) } : {}),
            },
          }
        : {}),
      ...(query.q
        ? {
            OR: [
              { id: query.q },
              { userId: query.q },
              {
                user: {
                  OR: [
                    { email: { contains: query.q } },
                    { displayName: { contains: query.q } },
                    { username: { contains: query.q } },
                  ],
                },
              },
            ],
          }
        : {}),
    };

    const [rows, total] = await Promise.all([
      prisma.coinTransaction.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
        ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
        include: { user: { select: userSelect } },
      }),
      prisma.coinTransaction.count({ where }),
    ]);

    const page = rows.slice(0, limit);
    return {
      rows: page.map((row) => ({
        ...toTransactionView(row),
        user: row.user,
      })),
      nextCursor: rows.length > limit ? page[page.length - 1]?.id ?? null : null,
      total,
    };
  });

  /** One movement with everything it can be checked against. */
  app.get('/admin/wallet/transactions/:id', async (req) => {
    await requireCapability(app, req, 'SUPPORT');
    const { id } = req.params as { id: string };
    const row = await prisma.coinTransaction.findUnique({
      where: { id },
      include: { user: { select: userSelect } },
    });
    if (!row) throw notFound('Transaction not found');

    const [wallet, order, unlock, gift, before, after, audit] = await Promise.all([
      prisma.wallet.findUniqueOrThrow({ where: { userId: row.userId } }),
      row.type === 'PURCHASE' || row.type === 'REFUND'
        ? prisma.paymentOrder.findFirst({
            where: { OR: [{ id: row.reference ?? '' }, { providerOrderId: row.reference ?? '' }] },
          })
        : Promise.resolve(null),
      row.type === 'UNLOCK' && row.reference
        ? prisma.unlock.findUnique({
            where: { userId_chapterId: { userId: row.userId, chapterId: row.reference } },
            include: { chapter: { include: { story: { select: { title: true } } } } },
          })
        : Promise.resolve(null),
      row.type === 'GIFT' && row.reference
        ? prisma.gift.findFirst({
            where: { fromUserId: row.userId, storyId: row.reference },
            orderBy: { createdAt: 'desc' },
            include: { story: { select: { title: true } } },
          })
        : Promise.resolve(null),
      prisma.coinTransaction.findMany({
        where: { userId: row.userId, createdAt: { lt: row.createdAt } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 5,
      }),
      prisma.coinTransaction.findMany({
        where: { userId: row.userId, createdAt: { gt: row.createdAt } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: 5,
      }),
      prisma.auditLog.findMany({
        where: {
          OR: [
            { targetType: 'COIN_TRANSACTION', targetId: row.id },
            { targetType: 'USER', targetId: row.userId },
          ],
        },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
    ]);

    return {
      transaction: { ...toTransactionView(row), user: row.user },
      wallet: toWalletView(wallet, await pendingPayoutCoins(row.userId)),
      order: order
        ? {
            id: order.id,
            packId: order.packId,
            coins: order.coins,
            amountInPaise: order.amountInPaise,
            provider: order.provider,
            status: order.status,
            providerPaymentId: order.providerPaymentId,
            createdAt: order.createdAt.toISOString(),
          }
        : null,
      unlock: unlock
        ? {
            chapterId: unlock.chapterId,
            storyTitle: unlock.chapter.story.title,
            chapterTitle: unlock.chapter.title,
            coinsSpent: unlock.coinsSpent,
          }
        : null,
      gift: gift
        ? {
            storyId: gift.storyId,
            storyTitle: gift.story.title,
            coins: gift.coins,
            label: gift.label,
          }
        : null,
      neighbours: [...before.reverse(), ...after].map(toTransactionView),
      audit: audit.map((entry) => ({
        id: entry.id,
        action: entry.action,
        actorId: entry.actorId,
        createdAt: entry.createdAt.toISOString(),
      })),
    };
  });

  /** Record a verdict. The ledger row is never edited; the verdict sits beside it. */
  app.post('/admin/wallet/transactions/:id/review', async (req) => {
    const auth = await requireCapability(app, req, 'FINANCE');
    const { id } = req.params as { id: string };
    const input = parse(walletTxReviewSchema, req.body);

    const updated = await prisma.$transaction(async (tx) => {
      const exists = await tx.coinTransaction.findUnique({ where: { id } });
      if (!exists) throw notFound('Transaction not found');
      const row = await tx.coinTransaction.update({
        where: { id },
        data: {
          reviewedById: auth.id,
          reviewVerdict: input.verdict,
          reviewNote: input.note ?? null,
          reviewedAt: new Date(),
        },
        include: { user: { select: userSelect } },
      });
      await tx.auditLog.create({
        data: {
          actorId: auth.id,
          action: 'WALLET_TX_REVIEWED',
          targetType: 'COIN_TRANSACTION',
          targetId: id,
          metadata: JSON.stringify({ verdict: input.verdict, note: input.note ?? null }),
        },
      });
      return row;
    });

    return { ...toTransactionView(updated), user: updated.user };
  });
}

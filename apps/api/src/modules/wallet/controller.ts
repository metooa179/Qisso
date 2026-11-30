import type { FastifyInstance } from 'fastify';
import { walletHistoryQuerySchema } from '@qisso/shared';
import { prisma } from '../../lib/db.js';
import { parse } from '../../lib/http.js';
import { pendingPayoutCoins } from '../coins/service.js';
import { toTransactionView, toWalletView } from '../../lib/serialize.js';

export async function walletRoutes(app: FastifyInstance): Promise<void> {
  app.get('/wallet', async (req) => {
    const auth = await app.authenticate(req);
    const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: auth.id } });
    const pending = await pendingPayoutCoins(auth.id);
    return toWalletView(wallet, pending);
  });

  /**
   * The ledger, newest first (PRD §15). Each row carries its own id, the balance
   * it left behind and any admin review, so a reader can reconcile the history
   * against the balance without asking support.
   */
  app.get('/wallet/transactions', async (req) => {
    const auth = await app.authenticate(req);
    const query = parse(walletHistoryQuerySchema, req.query);
    const limit = query.limit ?? 30;
    const rows = await prisma.coinTransaction.findMany({
      where: { userId: auth.id, ...(query.type ? { type: query.type } : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const page = rows.slice(0, limit);
    return {
      rows: page.map(toTransactionView),
      nextCursor: rows.length > limit ? page[page.length - 1]?.id ?? null : null,
    };
  });

}

import type { FastifyInstance } from 'fastify';
import { hasRole, payoutAccountSchema, payoutSchema } from '@qisso/shared';

import { encrypt } from '../../lib/crypto.js';
import { prisma } from '../../lib/db.js';
import { notify } from '../notifications/service.js';
import { conflict, forbidden, notFound } from '../../lib/errors.js';
import { parse } from '../../lib/http.js';

import { approveMaturedEarnings, getRevenueSettings, reserveEarningsForPayout, withdrawableCoins } from '../earnings/service.js';
import { decideTds } from '../earnings/tds.js';




export async function payoutRoutes(app: FastifyInstance): Promise<void> {
  app.get('/payouts', async (req) => {
    const auth = await app.requireRole(req, ['WRITER', 'ADMIN']);
    const rows = await prisma.payoutRequest.findMany({
      where: { authorId: auth.id },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(toPayoutView);
  });

  app.post('/payouts', async (req, reply) => {
    const auth = await app.requireRole(req, ['WRITER', 'ADMIN']);
    const input = parse(payoutSchema, req.body);

    const kyc = await prisma.kyc.findUnique({ where: { userId: auth.id } });
    if (kyc?.status !== 'VERIFIED') {
      throw forbidden('Complete KYC before requesting a payout');
    }

    const terms = await getRevenueSettings();
    if (input.coins < terms.minPayoutCoins) {
      throw conflict('payout_too_small', `Minimum payout is ${terms.minPayoutCoins} coins`);
    }

    await approveMaturedEarnings({ authorId: auth.id });
    const available = await withdrawableCoins(auth.id);
    if (available < input.coins) {
      throw conflict(
        'insufficient_earnings',
        `You can withdraw up to ${available} coins right now; the rest is still pending`,
      );
    }

    const encrypted = encrypt(input.bankAccount);
    const account = {
      bankAccountMasked: maskAccount(input.bankAccount),
      bankAccountCiphertext: encrypted.ciphertext,
      bankAccountIv: encrypted.iv,
      bankAccountAuthTag: encrypted.authTag,
      ifsc: input.ifsc,
      accountHolderName: input.accountHolderName,
    };
    await prisma.payoutAccount.upsert({
      where: { authorId: auth.id },
      create: { authorId: auth.id, ...account },
      update: account,
    });

    // TDS is worked out at request time so the author sees the net before it leaves.
    const tds = await decideTds(auth.id, input.coins);
    const payout = await prisma.$transaction(async (tx) => {
      const created = await tx.payoutRequest.create({
        data: {
          authorId: auth.id,
          coins: input.coins,
          grossCoins: input.coins,
          tdsCoins: tds.tdsCoins,
          netCoins: tds.netCoins,
          status: 'REQUESTED',
          mode: 'MANUAL',
          bankAccountMasked: account.bankAccountMasked,
          ifsc: account.ifsc,
          accountHolderName: account.accountHolderName,
        },
      });
      // The same rupees must not be requested twice while this payout is open.
      await reserveEarningsForPayout(tx, {
        authorId: auth.id,
        payoutId: created.id,
        coins: input.coins,
      });
      return created;
    });

    void notify({
      userId: auth.id,
      type: 'PAYOUT',
      titleKey: 'notifPayoutRequestedTitle',
      bodyKey: 'notifPayoutRequestedBody',
      bodyParams: { coins: payout.netCoins || payout.coins },
      href: '/wallet',
    });

    reply.code(201);
    return toPayoutView(payout);
  });

  /** Bank details on file. The monthly settlement pays out from these. */
  app.get('/payout-account', async (req) => {
    const auth = await app.requireRole(req, ['WRITER', 'ADMIN']);
    const account = await prisma.payoutAccount.findUnique({ where: { authorId: auth.id } });
    if (!account) return null;
    return {
      bankAccountMasked: account.bankAccountMasked,
      ifsc: account.ifsc,
      accountHolderName: account.accountHolderName,
      updatedAt: account.updatedAt.toISOString(),
    };
  });

  app.put('/payout-account', async (req) => {
    const auth = await app.requireRole(req, ['WRITER', 'ADMIN']);
    const input = parse(payoutAccountSchema, req.body);
    const encrypted = encrypt(input.bankAccount);
    const data = {
      bankAccountMasked: maskAccount(input.bankAccount),
      bankAccountCiphertext: encrypted.ciphertext,
      bankAccountIv: encrypted.iv,
      bankAccountAuthTag: encrypted.authTag,
      ifsc: input.ifsc,
      accountHolderName: input.accountHolderName,
    };
    const account = await prisma.payoutAccount.upsert({
      where: { authorId: auth.id },
      create: { authorId: auth.id, ...data },
      update: data,
    });
    return {
      bankAccountMasked: account.bankAccountMasked,
      ifsc: account.ifsc,
      accountHolderName: account.accountHolderName,
      updatedAt: account.updatedAt.toISOString(),
    };
  });

  app.get('/payouts/:id', async (req) => {
    const auth = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const payout = await prisma.payoutRequest.findUnique({ where: { id } });
    if (!payout || (payout.authorId !== auth.id && !hasRole(auth.role, ['ADMIN']))) {
      throw notFound('Payout not found');
    }
    return toPayoutView(payout);
  });

  /** Everything the profile screen shows, in one round trip. */
function toPayoutView(payout: {
  id: string;
  coins: number;
  grossCoins?: number;
  tdsCoins?: number;
  netCoins?: number;
  status: string;
  mode?: string;
  bankAccountMasked: string;
  utr?: string | null;
  failureReason?: string | null;
  reviewNote?: string | null;
  reviewedAt?: Date | null;
  createdAt: Date;
}) {
  const gross = payout.grossCoins || payout.coins;
  const tds = payout.tdsCoins ?? 0;
  return {
    id: payout.id,
    coins: payout.coins,
    grossCoins: gross,
    tdsCoins: tds,
    netCoins: payout.netCoins || gross - tds,
    status: payout.status,
    mode: payout.mode === 'AUTO' ? ('AUTO' as const) : ('MANUAL' as const),
    bankAccountMasked: payout.bankAccountMasked,
    utr: payout.utr ?? null,
    failureReason: payout.failureReason ?? null,
    reviewNote: payout.reviewNote ?? null,
    reviewedAt: payout.reviewedAt?.toISOString() ?? null,
    createdAt: payout.createdAt.toISOString(),
  };
}

function maskAccount(account: string): string {
  const digits = account.replace(/\s+/g, '');
  return `••••${digits.slice(-4)}`;
}
}

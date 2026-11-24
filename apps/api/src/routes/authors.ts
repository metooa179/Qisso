import type { FastifyInstance } from 'fastify';
import { KYC, kycSchema, payoutSchema } from '@katha/shared';
import { config } from '../config.js';
import { encrypt, hmacHex } from '../lib/crypto.js';
import { prisma } from '../lib/db.js';
import { conflict, forbidden, notFound, tooManyRequests } from '../lib/errors.js';
import { parse } from '../lib/http.js';
import { availableAuthorCoins, pendingPayoutCoins } from '../services/coins.js';

const MIN_PAYOUT_COINS = 100;

export async function authorRoutes(app: FastifyInstance): Promise<void> {
  app.get('/kyc', async (req) => {
    const auth = await app.authenticate(req);
    const kyc = await prisma.kyc.findUnique({ where: { userId: auth.id } });
    return toKycView(kyc);
  });

  app.post('/kyc', async (req) => {
    const auth = await app.requireRole(req, ['WRITER', 'ADMIN']);
    const input = parse(kycSchema, req.body);

    if (!KYC.panFormat.test(input.pan)) {
      throw conflict('invalid_pan', 'PAN must look like ABCDE1234F');
    }

    const existing = await prisma.kyc.findUnique({ where: { userId: auth.id } });
    if (existing?.status === 'VERIFIED') {
      throw conflict('kyc_verified', 'Your KYC is already verified');
    }

    const now = new Date();
    if (
      existing &&
      existing.attempts >= KYC.maxAttempts &&
      existing.lastAttemptAt &&
      now.getTime() - existing.lastAttemptAt.getTime() < KYC.attemptWindowMs
    ) {
      throw tooManyRequests('Too many KYC attempts. Try again after 24 hours.');
    }

    // One PAN, one account — enforced by a keyed hash so the raw PAN is never compared.
    const panHash = hmacHex(input.pan);
    const clash = await prisma.kyc.findUnique({ where: { panHash } });
    if (clash && clash.userId !== auth.id) {
      throw conflict('pan_in_use', 'This PAN is already linked to another account');
    }

    const encrypted = encrypt(input.pan);
    const verified = config.kycAutoVerify;
    const data = {
      panHash,
      panCiphertext: encrypted.ciphertext,
      panIv: encrypted.iv,
      panAuthTag: encrypted.authTag,
      panLast4: input.pan.slice(-4),
      status: verified ? 'VERIFIED' : 'PENDING',
      attempts: (existing?.attempts ?? 0) + 1,
      lastAttemptAt: now,
      digilockerVerified: input.digilockerVerified,
      verifiedAt: verified ? now : null,
    };

    const kyc = await prisma.kyc.upsert({
      where: { userId: auth.id },
      create: { userId: auth.id, ...data },
      update: data,
    });

    return toKycView(kyc);
  });

  app.get('/earnings', async (req) => {
    const auth = await app.requireRole(req, ['WRITER', 'ADMIN']);
    const [aggregate, available, pending, paid, kyc, recent] = await Promise.all([
      prisma.authorEarning.aggregate({ where: { authorId: auth.id }, _sum: { authorCoins: true } }),
      availableAuthorCoins(auth.id),
      pendingPayoutCoins(auth.id),
      prisma.payoutRequest.aggregate({
        where: { authorId: auth.id, status: 'PAID' },
        _sum: { coins: true },
      }),
      prisma.kyc.findUnique({ where: { userId: auth.id } }),
      prisma.authorEarning.findMany({
        where: { authorId: auth.id },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
    ]);

    return {
      totalAuthorCoins: aggregate._sum.authorCoins ?? 0,
      availableCoins: available,
      pendingPayoutCoins: pending,
      paidOutCoins: paid._sum.coins ?? 0,
      kycStatus: kyc?.status ?? 'NOT_STARTED',
      recent: recent.map((e) => ({
        id: e.id,
        source: e.source,
        grossCoins: e.grossCoins,
        authorCoins: e.authorCoins,
        platformCoins: e.platformCoins,
        createdAt: e.createdAt.toISOString(),
      })),
    };
  });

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

    if (input.coins < MIN_PAYOUT_COINS) {
      throw conflict('payout_too_small', `Minimum payout is ${MIN_PAYOUT_COINS} coins`);
    }

    const available = await availableAuthorCoins(auth.id);
    if (available < input.coins) {
      throw conflict('insufficient_earnings', `You can withdraw up to ${available} coins right now`);
    }

    const payout = await prisma.payoutRequest.create({
      data: {
        authorId: auth.id,
        coins: input.coins,
        status: 'REQUESTED',
        bankAccountMasked: maskAccount(input.bankAccount),
        ifsc: input.ifsc,
        accountHolderName: input.accountHolderName,
      },
    });

    reply.code(201);
    return toPayoutView(payout);
  });

  app.get('/payouts/:id', async (req) => {
    const auth = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const payout = await prisma.payoutRequest.findUnique({ where: { id } });
    if (!payout || (payout.authorId !== auth.id && auth.role !== 'ADMIN')) {
      throw notFound('Payout not found');
    }
    return toPayoutView(payout);
  });
}

function toKycView(
  kyc: {
    status: string;
    panLast4: string;
    attempts: number;
    verifiedAt: Date | null;
  } | null,
) {
  return {
    status: kyc?.status ?? 'NOT_STARTED',
    panLast4: kyc?.panLast4 ?? null,
    attemptsRemaining: Math.max(0, KYC.maxAttempts - (kyc?.attempts ?? 0)),
    verifiedAt: kyc?.verifiedAt?.toISOString() ?? null,
  };
}

function toPayoutView(payout: {
  id: string;
  coins: number;
  status: string;
  bankAccountMasked: string;
  createdAt: Date;
}) {
  return {
    id: payout.id,
    coins: payout.coins,
    status: payout.status,
    bankAccountMasked: payout.bankAccountMasked,
    createdAt: payout.createdAt.toISOString(),
  };
}

function maskAccount(account: string): string {
  const digits = account.replace(/\s+/g, '');
  return `••••${digits.slice(-4)}`;
}

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { config } from '../src/config.js';
import { encrypt } from '../src/lib/crypto.js';
import { prisma } from '../src/lib/db.js';
import { executePayout, markPayoutPaid } from '../src/modules/payouts/service.js';
import { makeApp, registerUser, resetDb, type TestUser } from './helpers.js';

/**
 * The only thing faked here is RazorpayX itself: a real author, payout account and
 * payout row go through the real executePayout path against the real database.
 */
interface RailCall {
  path: string;
  body: Record<string, unknown>;
}

let app: FastifyInstance;
let calls: RailCall[];
const originalRail = { ...config.payouts.razorpayx };

function fakeRail(): void {
  calls = [];
  let seq = 0;
  vi.stubGlobal('fetch', async (url: string, init?: { method?: string; body?: string }) => {
    const path = new URL(url).pathname.replace('/v1', '');
    const body = init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    calls.push({ path, body });
    const id = `${path}/id${++seq}`;
    const payload = path === '/payouts' ? { id, status: 'processed', utr: 'UTR123' } : { id };
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
}

async function bankAccountOnFile(writer: TestUser, accountNumber: string, ifsc: string) {
  const encrypted = encrypt(accountNumber);
  const data = {
    bankAccountMasked: `****${accountNumber.slice(-4)}`,
    bankAccountCiphertext: encrypted.ciphertext,
    bankAccountIv: encrypted.iv,
    bankAccountAuthTag: encrypted.authTag,
    ifsc,
    accountHolderName: 'Rail Tester',
  };
  return prisma.payoutAccount.upsert({
    where: { authorId: writer.id },
    create: { authorId: writer.id, ...data },
    update: data,
  });
}

function queuePayout(writer: TestUser, coins: number, ifsc: string) {
  return prisma.payoutRequest.create({
    data: {
      authorId: writer.id,
      coins,
      grossCoins: coins,
      netCoins: coins,
      status: 'REQUESTED',
      mode: 'MANUAL',
      bankAccountMasked: '****0000',
      ifsc,
      accountHolderName: 'Rail Tester',
    },
  });
}

beforeAll(async () => {
  app = await makeApp();
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb();
  config.payouts.razorpayx.keyId = 'rzp_live_test';
  config.payouts.razorpayx.keySecret = 'secret';
  config.payouts.razorpayx.accountNumber = '1234567890';
  fakeRail();
});
afterEach(() => {
  Object.assign(config.payouts.razorpayx, originalRail);
  vi.unstubAllGlobals();
});

describe('payout rail recipients', () => {
  it('mints a contact and fund account once, then reuses them', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    await bankAccountOnFile(writer, '12345678901', 'HDFC0001234');
    const first = await queuePayout(writer, 500, 'HDFC0001234');

    const paid = await executePayout(first.id);
    expect(paid.status).toBe('PAID');
    expect(calls.map((c) => c.path)).toEqual(['/contacts', '/fund_accounts', '/payouts']);

    const stored = await prisma.payoutAccount.findUniqueOrThrow({
      where: { authorId: writer.id },
    });
    expect(stored.railContactId).toBe('/contacts/id1');
    expect(stored.railFundAccountId).toBe('/fund_accounts/id2');
    expect(stored.railBankFingerprint).toBeTruthy();

    calls = [];
    const second = await queuePayout(writer, 400, 'HDFC0001234');
    expect((await executePayout(second.id)).status).toBe('PAID');

    expect(calls.map((c) => c.path)).toEqual(['/payouts']);
    expect(calls.at(0)?.body.fund_account_id).toBe('/fund_accounts/id2');
  });

  it('keeps the contact but mints a new fund account when the bank account changes', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    await bankAccountOnFile(writer, '12345678901', 'HDFC0001234');
    await executePayout((await queuePayout(writer, 500, 'HDFC0001234')).id);

    await bankAccountOnFile(writer, '99998888777', 'HDFC0001234');
    calls = [];
    await executePayout((await queuePayout(writer, 300, 'HDFC0001234')).id);

    expect(calls.map((c) => c.path)).toEqual(['/fund_accounts', '/payouts']);
    expect(calls.at(0)?.body.contact_id).toBe('/contacts/id1');
    expect(calls.at(0)?.body.bank_account).toMatchObject({ account_number: '99998888777' });

    const stored = await prisma.payoutAccount.findUniqueOrThrow({
      where: { authorId: writer.id },
    });
    expect(stored.railFundAccountId).toBe('/fund_accounts/id4');
  });

  it('keeps one closing reference when two people close the same payout', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    const admin = await registerUser(app);
    await prisma.user.update({ where: { id: admin.id }, data: { role: 'ADMIN' } });
    const payout = await queuePayout(writer, 500, 'HDFC0001234');

    // Both closers read REQUESTED before either writes, which is the race the ops
    // console used to lose: the slower UTR silently replaced the faster one.
    const outcomes = await Promise.allSettled([
      markPayoutPaid(payout.id, 'UTR-AAA-111'),
      markPayoutPaid(payout.id, 'UTR-BBB-222'),
    ]);
    const winners = outcomes.filter((o) => o.status === 'fulfilled').length;
    expect(winners).toBe(1);

    const stored = await prisma.payoutRequest.findUniqueOrThrow({ where: { id: payout.id } });
    expect(['UTR-AAA-111', 'UTR-BBB-222']).toContain(stored.utr);

    const second = await app.inject({
      method: 'POST',
      url: `/admin/payouts/${payout.id}/pay`,
      headers: admin.auth,
      payload: { utr: 'UTR-CCC-333' },
    });
    expect(second.statusCode).toBe(409);
    expect((await prisma.payoutRequest.findUniqueOrThrow({ where: { id: payout.id } })).utr).toBe(
      stored.utr,
    );
  });
});

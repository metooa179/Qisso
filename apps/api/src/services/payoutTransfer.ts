import { config } from '../config.js';

export interface TransferResult {
  provider: 'razorpayx';
  providerRef: string;
  utr?: string;
  status: string;
}

export function payoutRailConfigured(): boolean {
  const { keyId, keySecret, accountNumber } = config.payouts.razorpayx;
  return Boolean(keyId && keySecret && accountNumber && !keyId.endsWith('_dev'));
}

function authHeader(): string {
  const { keyId, keySecret } = config.payouts.razorpayx;
  return `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`;
}

async function get<T>(path: string): Promise<T> {
  const response = await fetch(`https://api.razorpay.com/v1${path}`, {
    headers: { Authorization: authHeader() },
  });
  const payload = (await response.json().catch(() => ({}))) as T & { error?: { description?: string } };
  if (!response.ok) {
    throw new Error(`RazorpayX ${path} failed: ${payload.error?.description ?? response.status}`);
  }
  return payload;
}

async function post<T>(path: string, body: unknown, idempotencyKey?: string): Promise<T> {
  const headers: Record<string, string> = {
    Authorization: authHeader(),
    'Content-Type': 'application/json',
  };
  if (idempotencyKey) headers['X-Payout-Idempotency'] = idempotencyKey;
  const response = await fetch(`https://api.razorpay.com/v1${path}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const payload = (await response.json().catch(() => ({}))) as T & { error?: { description?: string } };
  if (!response.ok) {
    throw new Error(`RazorpayX ${path} failed: ${payload.error?.description ?? response.status}`);
  }
  return payload;
}

/**
 * Money out: contact → fund account → IMPS payout. The idempotency header means
 * a retried request returns the original payout instead of paying twice.
 */
export async function transferToBank(params: {
  authorId: string;
  name: string;
  email: string;
  phone?: string | null;
  accountNumber: string;
  ifsc: string;
  amountInPaise: number;
  reference: string;
}): Promise<TransferResult> {
  if (!payoutRailConfigured()) {
    throw new Error('Payout rail is not configured: set RAZORPAYX_KEY_ID/SECRET/ACCOUNT_NUMBER');
  }

  const contact = await post<{ id: string }>('/contacts', {
    name: params.name,
    email: params.email,
    contact: params.phone ?? '9999999999',
    type: 'employee',
    reference_id: params.authorId,
  });

  const fundAccount = await post<{ id: string }>('/fund_accounts', {
    contact_id: contact.id,
    account_type: 'bank_account',
    bank_account: {
      name: params.name,
      ifsc: params.ifsc,
      account_number: params.accountNumber,
    },
  });

  const payout = await post<{ id: string; utr?: string; status: string }>(
    '/payouts',
    {
      account_number: config.payouts.razorpayx.accountNumber,
      fund_account_id: fundAccount.id,
      amount: params.amountInPaise,
      currency: 'INR',
      mode: 'IMPS',
      purpose: 'payout',
      queue: false,
      reference_id: params.reference,
      narration: 'Qisso royalty',
    },
    params.reference,
  );

  return { provider: 'razorpayx', providerRef: payout.id, utr: payout.utr, status: payout.status };
}

export interface RailStatus {
  status: string;
  utr?: string;
  failureReason?: string;
}

/** Reads the rail's own view of a payout so ops stop guessing from the bank SMS. */
export async function payoutStatus(providerRef: string): Promise<RailStatus> {
  if (!payoutRailConfigured()) {
    throw new Error('Payout rail is not configured: set RAZORPAYX_KEY_ID/SECRET/ACCOUNT_NUMBER');
  }
  const payout = await get<{ status: string; utr?: string; failure_reason?: string }>(
    `/payouts/${providerRef}`,
  );
  return { status: payout.status, utr: payout.utr, failureReason: payout.failure_reason };
}

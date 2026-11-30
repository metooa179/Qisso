import { config } from '../../config.js';
import { randomId } from '../../lib/crypto.js';

export interface CreatedOrder {
  providerOrderId: string;
  /** True when the order was created locally because no live Razorpay key is configured. */
  simulated: boolean;
}

/**
 * Creates a Razorpay order. With the placeholder dev key we mint a local id so the
 * whole coin flow is testable offline; with a real key we call Razorpay's API.
 */
export async function createProviderOrder(params: {
  amountInPaise: number;
  receipt: string;
  notes: Record<string, string>;
}): Promise<CreatedOrder> {
  const usingPlaceholderKey = config.razorpay.keyId.startsWith('rzp_test_dev');
  if (usingPlaceholderKey) {
    return { providerOrderId: `order_local_${randomId(8)}`, simulated: true };
  }

  const response = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Basic ${Buffer.from(
        `${config.razorpay.keyId}:${config.razorpay.keySecret}`,
      ).toString('base64')}`,
    },
    body: JSON.stringify({
      amount: params.amountInPaise,
      currency: 'INR',
      receipt: params.receipt,
      notes: params.notes,
    }),
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Razorpay order failed: ${response.status} ${detail}`);
  }
  const body = (await response.json()) as { id: string };
  return { providerOrderId: body.id, simulated: false };
}

function basicAuth(): string {
  return `Basic ${Buffer.from(`${config.razorpay.keyId}:${config.razorpay.keySecret}`).toString('base64')}`;
}

/**
 * Returns the money on the payment rail. Without a live key the refund is
 * simulated, so the order row still records who reversed it and why. The
 * idempotency key keeps a retried request (a lost response, an admin clicking
 * again) from opening a second refund on the same payment.
 */
export async function refundPayment(params: {
  paymentId: string;
  amountInPaise?: number;
  reason: string;
  idempotencyKey: string;
}): Promise<{ refundId: string; simulated: boolean }> {
  if (config.razorpay.keyId.startsWith('rzp_test_dev')) {
    return { refundId: `rfnd_local_${randomId(8)}`, simulated: true };
  }

  const response = await fetch(`https://api.razorpay.com/v1/payments/${params.paymentId}/refund`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: basicAuth(),
      'X-Razorpay-Idempotency-Key': params.idempotencyKey,
    },
    body: JSON.stringify({
      ...(params.amountInPaise ? { amount: params.amountInPaise } : {}),
      notes: { reason: params.reason },
    }),
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Razorpay refund failed: ${response.status} ${detail}`);
  }
  const body = (await response.json()) as { id: string };
  return { refundId: body.id, simulated: false };
}

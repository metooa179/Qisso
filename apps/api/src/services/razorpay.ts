import { config } from '../config.js';
import { randomId } from '../lib/crypto.js';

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

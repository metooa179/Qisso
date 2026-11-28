/**
 * Thin wrapper over Razorpay Checkout. The script is loaded on demand so the
 * story pages stay light, and the promise resolves only once Razorpay hands the
 * signed payment back to us.
 */
import { t } from '@qisso/shared';
import { uiLocale } from './format';

const CHECKOUT_SRC = 'https://checkout.razorpay.com/v1/checkout.js';

export interface RazorpayPayment {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

interface RazorpayOptions {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  prefill?: { name?: string; email?: string; contact?: string };
  notes?: Record<string, string>;
  theme?: { color?: string };
  modal?: { ondismiss?: () => void };
  handler?: (response: RazorpayPayment) => void;
}

interface RazorpayInstance {
  open: () => void;
  on: (event: string, handler: (response: unknown) => void) => void;
}

interface RazorpayConstructor {
  new (options: RazorpayOptions): RazorpayInstance;
}

declare global {
  interface Window {
    Razorpay?: RazorpayConstructor;
  }
}

let loader: Promise<boolean> | null = null;

export function loadRazorpay(): Promise<boolean> {
  if (window.Razorpay) return Promise.resolve(true);
  if (loader) return loader;

  loader = new Promise<boolean>((resolve) => {
    const script = document.createElement('script');
    script.src = CHECKOUT_SRC;
    script.async = true;
    script.onload = () => resolve(Boolean(window.Razorpay));
    script.onerror = () => {
      loader = null;
      resolve(false);
    };
    document.body.appendChild(script);
  });
  return loader;
}

export class CheckoutCancelled extends Error {
  constructor() {
    super('checkout_cancelled');
  }
}

export async function openCheckout(
  options: Omit<RazorpayOptions, 'name' | 'currency'> & { name?: string; currency?: string },
): Promise<RazorpayPayment> {
  const ready = await loadRazorpay();
  if (!ready || !window.Razorpay) {
    throw new Error(t(uiLocale(), 'razorpayLoadFailed'));
  }

  return new Promise<RazorpayPayment>((resolve, reject) => {
    const checkout = new window.Razorpay!({
      name: 'Qisso',
      currency: 'INR',
      ...options,
      modal: {
        ondismiss: () => reject(new CheckoutCancelled()),
      },
      handler: (payment) => {
        if (!payment?.razorpay_payment_id || !payment.razorpay_signature) {
          reject(new Error(t(uiLocale(), 'paymentNotConfirmed')));
          return;
        }
        resolve(payment);
      },
    });

    checkout.on('payment.failed', (response) => {
      const error = (response as { error?: { description?: string } }).error;
      reject(new Error(error?.description ?? t(uiLocale(), 'paymentFailed')));
    });

    checkout.open();
  });
}

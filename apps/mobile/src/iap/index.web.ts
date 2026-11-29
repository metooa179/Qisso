import type { StoreBridge } from './types';

/**
 * The browser has no store billing client: web keeps using the Razorpay
 * checkout, which is allowed there. This stub keeps the screens from branching
 * on the platform themselves.
 */
export const storeBridge: StoreBridge = {
  supported: false,
  async offers() {
    return [];
  },
  async buy() {
    throw new Error('Store billing is only available in the iOS and Android apps');
  },
  async finish() {
    return;
  },
};

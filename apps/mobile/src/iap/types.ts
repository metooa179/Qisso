import type { StorePlatform } from '@qisso/shared';

/** A store product the reader can buy, as the store itself described it. */
export interface StoreOffer {
  packId: string;
  productId: string;
  /** Localised price string from the store, e.g. "₹49.00". */
  displayPrice: string;
}

/** A purchase the store charged for, ready to be verified by the server. */
export interface StoreReceipt {
  platform: StorePlatform;
  productId: string;
  token: string;
}

export interface StoreBridge {
  /** False in Expo Go and on the web, where no billing client exists. */
  supported: boolean;
  /** Loads the store's prices for the packs the server told us to sell. */
  offers(products: Array<{ packId: string; productId: string }>): Promise<StoreOffer[]>;
  /**
   * Opens the store's payment sheet and resolves with the receipt. Resolves
   * null when the reader backed out — that is a cancel, not an error.
   */
  buy(packId: string, productId: string): Promise<StoreReceipt | null>;
  /** Tells the store the purchase is settled. Coins are consumable. */
  finish(receipt: StoreReceipt): Promise<void>;
}

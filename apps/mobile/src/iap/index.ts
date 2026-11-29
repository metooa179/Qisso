import { Platform } from 'react-native';
import type { Purchase } from 'react-native-iap';
import type { StoreBridge, StoreOffer, StoreReceipt } from './types';

type IapModule = typeof import('react-native-iap');

let iap: IapModule | null = null;
let connecting: Promise<IapModule | null> | null = null;

/**
 * react-native-iap is a native module, so it is loaded lazily: in Expo Go and on
 * the web the import fails and the screens fall back to the web checkout instead
 * of crashing the bundle.
 */
async function loadIap(): Promise<IapModule | null> {
  if (iap) return iap;
  connecting ??= (async () => {
    try {
      const mod = await import('react-native-iap');
      await mod.initConnection();
      iap = mod;
      return mod;
    } catch {
      return null;
    } finally {
      connecting = null;
    }
  })();
  return connecting;
}

/** Purchases awaiting `finishTransaction`; the store needs the original object. */
const pending = new Map<string, Purchase>();

function tokenOf(purchase: Purchase): string {
  const token = Platform.OS === 'ios' ? purchase.transactionId : purchase.purchaseToken;
  return token ?? purchase.id;
}

export const storeBridge: StoreBridge = {
  supported: Platform.OS === 'ios' || Platform.OS === 'android',

  async offers(products) {
    const mod = await loadIap();
    if (!mod) return [];
    try {
      const found = await mod.fetchProducts({
        skus: products.map((product) => product.productId),
        type: 'in-app',
      });
      const byProductId = new Map(products.map((p) => [p.productId, p.packId]));
      return (found ?? []).flatMap((product) => {
        const packId = byProductId.get(product.id);
        if (!packId) return [];
        return [{ packId, productId: product.id, displayPrice: product.displayPrice }];
      });
    } catch {
      // A missing Play Console listing, a signed-out device or an offline store
      // all land here; the pack is simply not offered.
      return [];
    }
  },

  async buy(packId, productId) {
    const mod = await loadIap();
    if (!mod) throw new Error('The store is not available in this build');

    const result = await mod.requestPurchase({
      type: 'in-app',
      request: {
        apple: { sku: productId },
        google: { skus: [productId] },
      },
    });
    const purchase = Array.isArray(result) ? result[0] : result;
    if (!purchase) return null;
    if (purchase.purchaseState === 'pending') return null;

    const token = tokenOf(purchase);
    pending.set(token, purchase);
    return {
      platform: Platform.OS === 'ios' ? 'ios' : 'android',
      productId: purchase.productId,
      token,
    };
  },

  async finish(receipt: StoreReceipt) {
    const mod = await loadIap();
    const purchase = pending.get(receipt.token);
    if (!mod || !purchase) return;
    await mod.finishTransaction({ purchase, isConsumable: true });
    pending.delete(receipt.token);
  },
};

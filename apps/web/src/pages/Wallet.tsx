import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { CoinPackView, WalletSnapshot } from '@katha/shared';
import { Alert, EmptyState, Spinner, Stat } from '../components/UI';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { rupees } from '../lib/format';

interface LedgerRow {
  id: string;
  delta: number;
  type: string;
  balanceAfter: number;
  createdAt: string;
}

const TYPE_LABEL: Record<string, string> = {
  PURCHASE: 'कॉइन ख़रीदे',
  UNLOCK: 'अध्याय अनलॉक',
  GIFT: 'लेखक को भेंट',
  REFUND: 'रिफ़ंड',
  ADJUSTMENT: 'समायोजन',
};

export function Wallet() {
  const { user, loading: authLoading, refresh } = useAuth();
  const [wallet, setWallet] = useState<WalletSnapshot | null>(null);
  const [packs, setPacks] = useState<CoinPackView[]>([]);
  const [ledger, setLedger] = useState<LedgerRow[]>([]);
  const [busyPack, setBusyPack] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const [walletData, packData] = await Promise.all([api.wallet(), api.coinPacks()]);
    setWallet(walletData);
    setPacks(packData);
    const response = await fetch(`${(import.meta.env.VITE_API_URL as string) ?? '/api'}/wallet/transactions`, {
      headers: { authorization: `Bearer ${localStorage.getItem('katha.token') ?? ''}` },
    });
    if (response.ok) setLedger((await response.json()) as LedgerRow[]);
  }, []);

  useEffect(() => {
    if (!user) return;
    void load().catch((err) => setError(errorMessage(err)));
  }, [user, load]);

  async function buy(packId: string) {
    setBusyPack(packId);
    setNotice('');
    try {
      const order = await api.createOrder(packId);
      if (order.providerOrderId.startsWith('order_local_')) {
        // No live Razorpay key configured — settle locally so the flow is testable.
        await api.devCapture(order.orderId);
        setNotice(`${order.coins} कॉइन जुड़ गए (डेवलपमेंट भुगतान)।`);
      } else {
        setNotice(
          `Razorpay ऑर्डर ${order.providerOrderId} बन गया। असली ऐप में यहाँ चेकआउट खुलेगा।`,
        );
      }
      await load();
      await refresh();
    } catch (err) {
      setNotice(errorMessage(err));
    } finally {
      setBusyPack(null);
    }
  }

  if (authLoading) return <Spinner />;
  if (!user) {
    return (
      <EmptyState
        title="बटुआ देखने के लिए साइन इन करें"
        hint="कॉइन खरीदने और अनलॉक करने के लिए लॉगिन ज़रूरी है।"
        action={
          <Link to="/login" className="btn-primary mt-2">
            साइन इन
          </Link>
        }
      />
    );
  }
  if (error) return <Alert>{error}</Alert>;
  if (!wallet) return <Spinner />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow">कॉइन बटुआ</p>
          <h1 className="mt-1 text-2xl font-semibold">आपका बैलेंस</h1>
        </div>
        <p className="max-w-sm text-xs text-ink-400">
          कॉइन का पूरा हिसाब सर्वर पर रहता है। ऐप सीधे बैलेंस नहीं बदल सकता।
        </p>
      </div>

      <section className="grid gap-3 sm:grid-cols-3">
        <div className="card bg-ink-900 p-6 text-ink-50 sm:col-span-1">
          <p className="text-xs uppercase tracking-widest text-saffron-300">उपलब्ध</p>
          <p className="mt-2 font-display text-5xl">{wallet.coinBalance}</p>
          <p className="mt-1 text-xs text-ink-300">कॉइन</p>
        </div>
        <div className="grid gap-3 sm:col-span-2 sm:grid-cols-2">
          <Stat label="अब तक ख़रीदे" value={wallet.lifetimePurchased} />
          <Stat label="अब तक खर्च" value={wallet.lifetimeSpent} />
          <Stat label="लेखक कमाई" value={wallet.lifetimeEarned} />
          <Stat label="निकासी लंबित" value={wallet.pendingPayoutCoins} />
        </div>
      </section>

      {notice && <Alert tone="info">{notice}</Alert>}

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">कॉइन पैक</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {packs.map((pack) => (
            <div key={pack.id} className="card flex flex-col gap-3 p-5">
              <div>
                <p className="font-display text-2xl text-ink-900">{pack.coins}</p>
                <p className="text-xs text-ink-400">कॉइन</p>
              </div>
              <p className="text-sm text-ink-500">{rupees(pack.priceInPaise)}</p>
              <button
                className="btn-accent mt-auto w-full"
                onClick={() => buy(pack.id)}
                disabled={busyPack !== null}
              >
                {busyPack === pack.id ? 'प्रोसेस…' : 'ख़रीदें'}
              </button>
            </div>
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">हाल का लेन-देन</h2>
        {ledger.length === 0 ? (
          <p className="text-sm text-ink-400">अभी कोई लेन-देन नहीं।</p>
        ) : (
          <ul className="card divide-y divide-ink-100 overflow-hidden">
            {ledger.map((row) => (
              <li key={row.id} className="flex items-center justify-between px-4 py-3 text-sm">
                <div>
                  <p className="text-ink-800">{TYPE_LABEL[row.type] ?? row.type}</p>
                  <p className="text-[11px] text-ink-400">
                    {new Date(row.createdAt).toLocaleString('hi-IN')}
                  </p>
                </div>
                <div className="text-right">
                  <p className={row.delta > 0 ? 'text-leaf-600' : 'text-saffron-700'}>
                    {row.delta > 0 ? '+' : ''}
                    {row.delta}
                  </p>
                  <p className="text-[11px] text-ink-400">शेष {row.balanceAfter}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

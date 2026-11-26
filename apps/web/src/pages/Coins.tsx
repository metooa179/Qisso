import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { CoinPackView, CoinTransactionView, StringKey, WalletSnapshot } from '@qisso/shared';
import { Icon, type IconName } from '../components/Icon';
import { Alert, EmptyState, Spinner } from '../components/UI';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { coinRupees, rupees } from '../lib/format';
import { usePrefs } from '../lib/prefs';
import { CheckoutCancelled, openCheckout } from '../lib/razorpay';

const TYPE_LABEL: Record<string, StringKey> = {
  PURCHASE: 'wTxPurchase',
  UNLOCK: 'wTxUnlock',
  GIFT: 'wTxGift',
  REFUND: 'wTxRefund',
  ADJUSTMENT: 'wTxAdjust',
  EARNING: 'wTxEarning',
  PAYOUT: 'wTxPayout',
};

const FILTERS = [
  { id: 'all', label: 'wFilterAll' },
  { id: 'PURCHASE', label: 'wFilterPurchase' },
  { id: 'UNLOCK', label: 'wFilterUnlock' },
  { id: 'GIFT', label: 'wFilterGift' },
  { id: 'REFUND', label: 'wFilterRefund' },
] as const satisfies readonly { id: string; label: StringKey }[];

const METHODS = [
  { id: 'upi', label: 'wMUPI', note: 'wMVerifyInstant', icon: 'coin' as const },
  { id: 'card', label: 'wMCard', note: 'wM3D', icon: 'shield' as const },
  { id: 'netbanking', label: 'wMNetbanking', note: 'wNetbankingNote', icon: 'chart' as const },
] satisfies readonly { id: string; label: StringKey; note: StringKey; icon: IconName }[];

/**
 * Coins live here and only here: balance, packs and the coin ledger. Money a
 * writer earns is a separate account and lives on `/wallet`.
 */
export function Coins() {
  const { user, refresh } = useAuth();
  const { t, locale } = usePrefs();
  const [wallet, setWallet] = useState<WalletSnapshot | null>(null);
  const [packs, setPacks] = useState<CoinPackView[]>([]);
  const [ledger, setLedger] = useState<CoinTransactionView[]>([]);
  const [busyPack, setBusyPack] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['id']>('all');
  const [method, setMethod] = useState('upi');

  const load = useCallback(async () => {
    const [walletData, packData, transactions] = await Promise.all([
      api.wallet(),
      api.coinPacks(),
      api.transactions(),
    ]);
    setWallet(walletData);
    setPacks(packData);
    setLedger(transactions);
  }, []);

  useEffect(() => {
    if (!user) return;
    void load().catch((err) => setError(errorMessage(err)));
  }, [user, load]);

  async function buy(packId: string) {
    if (!user) return;
    setBusyPack(packId);
    setNotice('');
    try {
      const order = await api.createOrder(packId);

      // No live Razorpay key configured: credit locally so the flow stays testable.
      if (order.providerOrderId.startsWith('order_local_')) {
        await api.devCapture(order.orderId);
        setNotice(t('wPackCredit', { coins: order.coins, amount: rupees(order.amountInPaise) }));
        await load();
        await refresh();
        return;
      }

      const payment = await openCheckout({
        key: order.keyId,
        amount: order.amountInPaise,
        order_id: order.providerOrderId,
        description: `${order.coins} ${t('wCoin')} · ${rupees(order.amountInPaise)}`,
        prefill: { name: user.displayName, email: user.email },
        notes: { packId, userId: user.id },
        theme: { color: '#ff5f63' },
      });

      const verified = await api.verifyPayment({
        orderId: order.orderId,
        paymentId: payment.razorpay_payment_id,
        signature: payment.razorpay_signature,
      });
      setNotice(t('wPackVerified', { coins: verified.coins, amount: rupees(order.amountInPaise) }));
      await load();
      await refresh();
    } catch (err) {
      setNotice(err instanceof CheckoutCancelled ? t('wCancelled') : errorMessage(err));
    } finally {
      setBusyPack(null);
    }
  }

  const visibleLedger = useMemo(
    () => (filter === 'all' ? ledger : ledger.filter((row) => row.type === filter)),
    [ledger, filter],
  );

  const spendByDay = useMemo(() => {
    const buckets = new Map<string, number>();
    for (const row of ledger) {
      if (row.delta >= 0) continue;
      const day = row.createdAt.slice(0, 10);
      buckets.set(day, (buckets.get(day) ?? 0) + Math.abs(row.delta));
    }
    const rows = [...buckets.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-7);
    const max = Math.max(1, ...rows.map(([, coins]) => coins));
    return { rows, max };
  }, [ledger]);

  if (!user) {
    return (
      <EmptyState
        title={t('wSignIn')}
        hint={t('wSignInHint')}
        action={
          <Link to="/login" className="btn-primary mt-2">
            {t('signIn')}
          </Link>
        }
      />
    );
  }
  if (error) return <Alert>{error}</Alert>;
  if (!wallet) return <Spinner />;

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="font-display text-xl font-semibold text-ink-900">{t('coinsTitle')}</h1>
        <span className="badge-live">
          <Icon name="shield" size={11} /> {t('wSignedInTip')}
        </span>
      </div>
      <p className="text-[11px] text-ink-500">{t('coinsHint')}</p>

      <section className="relative overflow-hidden rounded-2xl border border-gold-500/30 bg-gradient-to-br from-[#241a0a] via-[#2c2010] to-[#131013] p-5">
        <div className="flex items-start justify-between">
          <div>
            <p className="text-[11px] uppercase tracking-[0.18em] text-gold-400/80">
              {t('wCoinBalance')}
            </p>
            <p className="mt-1 font-display text-4xl font-semibold text-gold-400">
              {wallet.coinBalance.toLocaleString('en-IN')}
            </p>
            <p className="mt-1 text-xs text-gold-400/70">
              {t('wValueApprox', { value: coinRupees(wallet.coinBalance) })}
            </p>
          </div>
          <span className="grid h-11 w-11 place-items-center rounded-full bg-gold-500/15 text-gold-400">
            <Icon name="coin" size={22} />
          </span>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-2 border-t border-gold-500/20 pt-3 text-center">
          <div>
            <p className="text-sm font-semibold text-white">{wallet.lifetimePurchased}</p>
            <p className="text-[10px] text-gold-400/70">{t('wTotalBought')}</p>
          </div>
          <div>
            <p className="text-sm font-semibold text-white">{wallet.lifetimeSpent}</p>
            <p className="text-[10px] text-gold-400/70">{t('wTotalSpent')}</p>
          </div>
          <div>
            <p className="text-sm font-semibold text-white">{wallet.lifetimeEarned}</p>
            <p className="text-[10px] text-gold-400/70">{t('wTxEarning')}</p>
          </div>
        </div>
      </section>

      {notice && <Alert tone="info">{notice}</Alert>}

      <section className="card p-4">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-semibold text-ink-900">{t('wCoinPacks')}</h2>
          <span className="text-[11px] text-ink-500">{t('wPayMethods')}</span>
        </div>
        <p className="mt-1 flex items-center gap-1.5 text-[11px] text-ink-500">
          <Icon name="shield" size={12} className="text-emerald-400" />
          {t('wSecureLine')}
        </p>
        <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {packs.map((pack) => {
            const popular = pack.id === 'pack-120';
            return (
              <button
                key={pack.id}
                onClick={() => void buy(pack.id)}
                disabled={busyPack !== null}
                className={`relative rounded-xl border p-3 text-left transition ${
                  popular
                    ? 'border-gold-500/60 bg-gold-500/10'
                    : 'border-ink-300 bg-ink-200/50 hover:border-saffron-400'
                } disabled:opacity-60`}
              >
                {popular && (
                  <span className="absolute -top-2 left-2 rounded-full bg-gold-500 px-2 py-0.5 text-[9px] font-bold text-night-950">
                    {t('wMostPopular')}
                  </span>
                )}
                <p className="font-display text-lg font-semibold text-ink-900">{pack.coins}</p>
                <p className="text-[10px] text-ink-500">{t('wCoin')}</p>
                <p className="mt-2 text-sm font-semibold text-ink-800">{rupees(pack.priceInPaise)}</p>
                <p className="whitespace-nowrap text-[10px] text-ink-500">
                  {t('wPerCoin', { price: (pack.priceInPaise / 100 / pack.coins).toFixed(2) })}
                </p>
                {busyPack === pack.id && (
                  <p className="mt-1 text-[10px] text-saffron-600">{t('wProcessing')}</p>
                )}
              </button>
            );
          })}
        </div>
        {packs.length === 0 && <p className="mt-3 text-sm text-ink-500">{t('coinsEmpty')}</p>}
      </section>

      <section className="card p-4">
        <div className="flex items-center gap-2">
          <span className="grid h-8 w-8 place-items-center rounded-full bg-gold-500/15 text-gold-400">
            <Icon name="diamond" size={16} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-ink-900">{t('wPremiumTitle')}</p>
            <p className="text-[11px] text-ink-500">{t('wPremiumHint')}</p>
          </div>
          <Link to="/membership" className="btn-gold px-3 py-1.5 text-xs">
            {t('wPerMonth')}
          </Link>
        </div>
      </section>

      <section className="card p-4">
        <h2 className="font-display text-base font-semibold text-ink-900">{t('wPayTerms')}</h2>
        <div className="mt-2 space-y-1">
          {METHODS.map((option) => (
            <button
              key={option.id}
              onClick={() => setMethod(option.id)}
              className="flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left hover:bg-ink-200/50"
            >
              <span className="grid h-8 w-8 place-items-center rounded-full bg-ink-200 text-ink-600">
                <Icon name={option.icon} size={15} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-ink-800">{t(option.label)}</span>
                <span className="block text-[11px] text-ink-500">{t(option.note)}</span>
              </span>
              <span
                className={`grid h-5 w-5 place-items-center rounded-full border ${
                  method === option.id ? 'border-saffron-500 bg-saffron-500' : 'border-ink-400'
                }`}
              >
                {method === option.id && <Icon name="check" size={12} className="text-night-950" />}
              </span>
            </button>
          ))}
        </div>
      </section>

      {spendByDay.rows.length > 0 && (
        <section className="card p-4">
          <h2 className="font-display text-base font-semibold text-ink-900">{t('wSpendTrend')}</h2>
          <p className="text-[11px] text-ink-500">{t('wSpendTrendHint')}</p>
          <div className="mt-3 flex h-24 items-end gap-2">
            {spendByDay.rows.map(([day, coins]) => (
              <div key={day} className="flex flex-1 flex-col items-center gap-1">
                <div
                  className="w-full rounded-t bg-gradient-to-t from-saffron-500/40 to-saffron-500"
                  style={{ height: `${Math.max(6, (coins / spendByDay.max) * 80)}px` }}
                  title={`${coins} ${t('wCoin')}`}
                />
                <span className="text-[9px] text-ink-500">{day.slice(5)}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="card overflow-hidden">
        <div className="flex items-center justify-between px-4 pt-4">
          <h2 className="font-display text-base font-semibold text-ink-900">{t('wActivity')}</h2>
          <span className="text-[11px] text-ink-500">
            {ledger.length === 1 ? t('wTxCountOne') : t('wTxCount', { count: ledger.length })}
          </span>
        </div>

        <div className="no-scrollbar mt-3 flex gap-2 overflow-x-auto px-4">
          {FILTERS.map((option) => (
            <button
              key={option.id}
              onClick={() => setFilter(option.id)}
              className={`chip ${filter === option.id ? 'chip-active' : ''}`}
            >
              {t(option.label)}
            </button>
          ))}
        </div>

        <ul className="mt-2 divide-y divide-ink-200">
          {visibleLedger.length === 0 && (
            <li className="px-4 py-8 text-center text-sm text-ink-500">{t('wNoTx')}</li>
          )}
          {visibleLedger.map((row) => (
            <li key={row.id} className="flex items-center gap-3 px-4 py-3">
              <span
                className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ${
                  row.delta > 0 ? 'bg-emerald-500/15 text-emerald-400' : 'bg-coral-500/15 text-coral-400'
                }`}
              >
                <Icon name={row.delta > 0 ? 'plus' : 'coin'} size={14} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-ink-800">
                  {TYPE_LABEL[row.type] ? t(TYPE_LABEL[row.type]!) : row.type}
                </p>
                <p className="text-[11px] text-ink-500">
                  {new Date(row.createdAt).toLocaleString(locale === 'hi' ? 'hi-IN' : 'en-IN', {
                    day: '2-digit',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </p>
              </div>
              <div className="text-right">
                <p
                  className={`text-sm font-semibold ${
                    row.delta > 0 ? 'text-emerald-400' : 'text-coral-400'
                  }`}
                >
                  {row.delta > 0 ? '+' : ''}
                  {row.delta}
                </p>
                <p className="text-[10px] text-ink-500">
                  {t('wBalanceAfter', { balance: row.balanceAfter })}
                </p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <Link
        to="/wallet"
        className="card flex items-center gap-3 p-4 text-sm text-ink-700 hover:bg-ink-200/40"
      >
        <Icon name="chart" size={16} className="text-saffron-600" />
        <span className="flex-1">{t('wEarningsTitle')}</span>
        <Icon name="chevronRight" size={14} className="text-ink-500" />
      </Link>
    </div>
  );
}

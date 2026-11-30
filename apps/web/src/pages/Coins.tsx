import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type {
  CoinPackView,
  CoinTransactionView,
  PaymentHistoryRow,
  PaymentMethodsView,
  StringKey,
  WalletSnapshot,
} from '@qisso/shared';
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
  PROMO_BONUS: 'wTxPromo',
  REFUND: 'wTxRefund',
  ADMIN_ADJUSTMENT: 'wTxAdminAdjust',
  PAYOUT: 'wTxPayout',
};

const FILTERS = [
  { id: 'all', label: 'wFilterAll' },
  { id: 'PURCHASE', label: 'wFilterPurchase' },
  { id: 'UNLOCK', label: 'wFilterUnlock' },
  { id: 'GIFT', label: 'wFilterGift' },
  { id: 'PROMO_BONUS', label: 'wFilterPromo' },
  { id: 'REFUND', label: 'wFilterRefund' },
  { id: 'ADMIN_ADJUSTMENT', label: 'wFilterAdjust' },
] as const satisfies readonly { id: string; label: StringKey }[];

const PAGE_SIZE = 20;

/** Labels for the rails the server may offer; the server decides which appear. */
const METHOD_META: Record<string, { label: StringKey; icon: IconName }> = {
  UPI: { label: 'pmUPI', icon: 'coin' },
  CARD: { label: 'pmCard', icon: 'shield' },
  NETBANKING: { label: 'pmNetbanking', icon: 'chart' },
  WALLET: { label: 'pmWallet', icon: 'monitor' },
  STORE: { label: 'pmStore', icon: 'diamond' },
};

const PAY_STATUS_TONE: Record<string, string> = {
  PAID: 'text-emerald-400',
  FAILED: 'text-coral-400',
  PENDING: 'text-amber-400',
  REFUNDED: 'text-saffron-400',
  REFUNDING: 'text-amber-400',
};

const PAY_STATUS_KEY: Record<string, StringKey> = {
  CREATED: 'payStatusCREATED',
  PENDING: 'payStatusPENDING',
  PAID: 'payStatusPAID',
  FAILED: 'payStatusFAILED',
  REFUNDING: 'payStatusREFUNDING',
  REFUNDED: 'payStatusREFUNDED',
  CONSUMED: 'payStatusCONSUMED',
};

/** Countries the checkout screen can be pointed at, so routing is visible. */
const COUNTRIES = ['IN', 'US', 'GB', 'AE', 'CA', 'AU'] as const;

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
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [trend, setTrend] = useState<CoinTransactionView[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busyPack, setBusyPack] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['id']>('all');
  const [methods, setMethods] = useState<PaymentMethodsView | null>(null);
  const [country, setCountry] = useState<string>('IN');
  const [payments, setPayments] = useState<PaymentHistoryRow[]>([]);
  const [refundFor, setRefundFor] = useState<string | null>(null);
  const [refundReason, setRefundReason] = useState('');

  const load = useCallback(async () => {
    const [walletData, packData, trendPage, history] = await Promise.all([
      api.wallet(),
      api.coinPacks(),
      api.transactions({ limit: 100 }),
      api.paymentHistory({ limit: 10 }),
    ]);
    setWallet(walletData);
    setPacks(packData);
    setTrend(trendPage.rows);
    setPayments(history.rows);
  }, []);

  // Which rail and methods this country gets is the server's call, not the UI's.
  useEffect(() => {
    let cancelled = false;
    void api
      .paymentMethods({ country })
      .then((view) => {
        if (!cancelled) setMethods(view);
      })
      .catch(() => {
        if (!cancelled) setMethods(null);
      });
    return () => {
      cancelled = true;
    };
  }, [country]);

  // A filter is a server query, not a slice of the first page: the reader sees
  // every purchase, not only the ones that happened to be in the last 20 rows.
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    void api
      .transactions({ ...(filter === 'all' ? {} : { type: filter }), limit: PAGE_SIZE })
      .then((page) => {
        if (cancelled) return;
        setLedger(page.rows);
        setNextCursor(page.nextCursor);
      })
      .catch((err) => {
        if (!cancelled) setError(errorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [user, filter]);

  useEffect(() => {
    if (!user) return;
    void load().catch((err) => setError(errorMessage(err)));
  }, [user, load]);

  async function buy(packId: string) {
    if (!user) return;
    setBusyPack(packId);
    setNotice('');
    let orderId: string | null = null;
    try {
      const order = await api.createOrder(packId, { country });
      orderId = order.orderId;

      // No live Razorpay key configured: credit locally so the flow stays testable.
      if (order.providerOrderId.startsWith('order_local_')) {
        await api.devCapture(order.orderId);
        setNotice(t('wPackCredit', { coins: order.coins, amount: rupees(order.amountInPaise) }));
        await load();
        await refresh();
        return;
      }

      await api.paymentPending(order.orderId);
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
      // A dismissed sheet is not a failure; anything else is recorded against
      // the order so support and finance can see it (PRD §16).
      if (err instanceof CheckoutCancelled) {
        setNotice(t('wCancelled'));
      } else {
        setNotice(errorMessage(err));
        if (orderId) {
          await api.paymentFailed(orderId, { reason: errorMessage(err) }).catch(() => undefined);
          await load();
        }
      }
    } finally {
      setBusyPack(null);
    }
  }

  async function askRefund(row: PaymentHistoryRow) {
    if (refundReason.trim().length < 3) return;
    try {
      const updated = await api.requestRefund(row.id, refundReason.trim());
      setPayments((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      setRefundFor(null);
      setRefundReason('');
      setNotice(t('payRefundRequested'));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function loadMore() {
    if (!nextCursor) return;
    setLoadingMore(true);
    try {
      const page = await api.transactions({
        ...(filter === 'all' ? {} : { type: filter }),
        cursor: nextCursor,
        limit: PAGE_SIZE,
      });
      setLedger((prev) => [...prev, ...page.rows]);
      setNextCursor(page.nextCursor);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoadingMore(false);
    }
  }

  const spendByDay = useMemo(() => {
    const buckets = new Map<string, number>();
    for (const row of trend) {
      if (row.delta >= 0) continue;
      const day = row.createdAt.slice(0, 10);
      buckets.set(day, (buckets.get(day) ?? 0) + Math.abs(row.delta));
    }
    const rows = [...buckets.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-7);
    const max = Math.max(1, ...rows.map(([, coins]) => coins));
    return { rows, max };
  }, [trend]);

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
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-base font-semibold text-ink-900">{t('pmTitle')}</h2>
          <select
            value={country}
            onChange={(event) => setCountry(event.target.value)}
            className="field w-auto py-1 text-[11px]"
            aria-label={t('pmCountry')}
          >
            {COUNTRIES.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </select>
        </div>
        <p className="mt-1 text-[11px] text-ink-500">{t('pmHint')}</p>

        {methods && (
          <>
            <div className="mt-2 space-y-1">
              {methods.methods.map((id) => {
                const meta = METHOD_META[id];
                if (!meta) return null;
                return (
                  <div key={id} className="flex items-center gap-3 rounded-xl px-2 py-2">
                    <span className="grid h-8 w-8 place-items-center rounded-full bg-ink-200 text-ink-600">
                      <Icon name={meta.icon} size={15} />
                    </span>
                    <span className="flex-1 text-sm text-ink-800">{t(meta.label)}</span>
                  </div>
                );
              })}
            </div>
            <p className="mt-2 text-[10px] text-ink-500">
              {t('pmProvider')}: <span className="font-mono">{methods.provider}</span> ·{' '}
              {methods.currency}
            </p>
            {methods.storeRequired && (
              <p className="mt-1 text-[11px] text-amber-400">{t('pmStoreRequired')}</p>
            )}
            {methods.fallback && (
              <p className="mt-1 text-[11px] text-amber-400">{t('pmFallback')}</p>
            )}
            {!methods.configured && (
              <p className="mt-1 text-[11px] text-coral-400">{t('pmNotConfigured')}</p>
            )}
          </>
        )}
      </section>

      <section className="card overflow-hidden">
        <div className="flex items-center justify-between px-4 pt-4">
          <h2 className="font-display text-base font-semibold text-ink-900">{t('payHistory')}</h2>
          <span className="text-[11px] text-ink-500">{t('payHistoryHint')}</span>
        </div>
        <ul className="mt-2 divide-y divide-ink-200">
          {payments.length === 0 && (
            <li className="px-4 py-8 text-center text-sm text-ink-500">{t('payHistoryEmpty')}</li>
          )}
          {payments.map((row) => (
            <li key={row.id} className="flex items-center gap-3 px-4 py-3">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-ink-200 text-ink-600">
                <Icon name="coin" size={14} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-ink-800">
                  {rupees(row.amountInPaise)} · {row.coins} {t('wCoin')}
                </p>
                <p className="text-[11px] text-ink-500">
                  {row.method ? `${t('payMethodLabel')}: ${row.method} · ` : ''}
                  {new Date(row.createdAt).toLocaleDateString(locale === 'hi' ? 'hi-IN' : 'en-IN', {
                    day: '2-digit',
                    month: 'short',
                  })}
                </p>
                {row.status === 'FAILED' && row.failureReason && (
                  <p className="text-[11px] text-coral-400">
                    {t('payFailureReason', { reason: row.failureReason })}
                  </p>
                )}
                {row.refundRequestStatus === 'REQUESTED' && (
                  <p className="text-[11px] text-amber-400">{t('payRefundOpen')}</p>
                )}
                {row.refundRequestStatus === 'APPROVED' && (
                  <p className="text-[11px] text-emerald-400">{t('payRefundApproved')}</p>
                )}
                {row.refundRequestStatus === 'REJECTED' && (
                  <p className="text-[11px] text-ink-500">{t('payRefundRejected')}</p>
                )}
              </div>
              <div className="text-right">
                <p className={`text-[11px] font-semibold ${PAY_STATUS_TONE[row.status] ?? 'text-ink-500'}`}>
                  {PAY_STATUS_KEY[row.status] ? t(PAY_STATUS_KEY[row.status]!) : row.status}
                </p>
                {row.refundable && refundFor === row.id && (
                  <div className="mt-1 flex items-center gap-1">
                    <input
                      value={refundReason}
                      onChange={(event) => setRefundReason(event.target.value)}
                      placeholder={t('payRefundPrompt')}
                      className="field w-32 py-1 text-[10px]"
                      autoFocus
                    />
                    <button
                      onClick={() => void askRefund(row)}
                      disabled={refundReason.trim().length < 3}
                      className="text-[10px] font-semibold text-coral-400 disabled:opacity-40"
                    >
                      {t('payRefundAsk')}
                    </button>
                  </div>
                )}
                {row.refundable && refundFor !== row.id && (
                  <button
                    onClick={() => {
                      setRefundFor(row.id);
                      setRefundReason('');
                    }}
                    className="mt-1 text-[10px] font-semibold text-coral-400"
                  >
                    {t('payRefundAsk')}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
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
          {ledger.length === 0 && (
            <li className="px-4 py-8 text-center text-sm text-ink-500">{t('wNoTx')}</li>
          )}
          {ledger.map((row) => (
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
                  {row.review?.verdict === 'SUSPICIOUS' && (
                    <span className="ml-2 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] text-amber-400">
                      {t('admWalletVerdictSuspicious')}
                    </span>
                  )}
                </p>
                <p className="text-[11px] text-ink-500">
                  {new Date(row.createdAt).toLocaleString(locale === 'hi' ? 'hi-IN' : 'en-IN', {
                    day: '2-digit',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </p>
                <p className="mt-0.5 break-all font-mono text-[10px] text-ink-500">
                  {t('wTxId')}: {row.id}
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
        <p className="px-4 pb-2 text-[10px] text-ink-500">{t('wLedgerHint')}</p>
        {nextCursor && (
          <div className="px-4 pb-4">
            <button
              onClick={() => void loadMore()}
              disabled={loadingMore}
              className="btn-ghost w-full py-2 text-xs"
            >
              {loadingMore ? t('wProcessing') : t('wLoadMore')}
            </button>
          </div>
        )}
      </section>

      <p className="px-1 text-[11px] text-ink-500">
        <span className="font-semibold text-ink-700">{t('coinPolicyTitle')}: </span>
        {wallet.expiryPolicy.expires
          ? t('coinPolicyExpires', { months: wallet.expiryPolicy.months })
          : t('coinPolicyNeverExpires')}
      </p>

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

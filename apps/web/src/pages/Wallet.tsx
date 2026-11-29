import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { EarningsSummary, KycView, PayoutView } from '@qisso/shared';
import { Icon } from '../components/Icon';
import { Alert, EmptyState, Spinner } from '../components/UI';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { coinRupees } from '../lib/format';
import { usePrefs } from '../lib/prefs';

const PAYOUT_STATUS: Record<PayoutView['status'], 'wPayoutPending' | 'wPaidOut' | 'wPayoutRejected'> = {
  REQUESTED: 'wPayoutPending',
  PROCESSING: 'wPayoutPending',
  PAID: 'wPaidOut',
  REJECTED: 'wPayoutRejected',
};

/**
 * The writer's money. Coins are a reader's balance and live behind the coin
 * icon on `/coins`; earnings are rupees and are withdrawn on the 30th.
 */
export function Wallet() {
  const { user, loading: authLoading } = useAuth();
  const { t, locale } = usePrefs();
  const [earnings, setEarnings] = useState<EarningsSummary | null>(null);
  const [payouts, setPayouts] = useState<PayoutView[]>([]);
  const [kyc, setKyc] = useState<KycView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const isWriter = user?.role === 'WRITER' || user?.role === 'ADMIN';

  const load = useCallback(async () => {
    const [summary, payoutRows, kycState] = await Promise.all([
      api.earnings(),
      api.payouts(),
      api.kyc(),
    ]);
    setEarnings(summary);
    setPayouts(payoutRows);
    setKyc(kycState);
  }, []);

  useEffect(() => {
    if (!user || !isWriter) {
      setLoading(false);
      return;
    }
    void load()
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setLoading(false));
  }, [user, isWriter, load]);

  if (authLoading) return <Spinner />;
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
  if (!isWriter) {
    return (
      <EmptyState
        title={t('wEarningsTitle')}
        hint={t('wEarningsEmpty')}
        action={
          <Link to="/write" className="btn-primary mt-2">
            {t('dashboard')}
          </Link>
        }
      />
    );
  }
  if (error) return <Alert>{error}</Alert>;
  if (loading || !earnings) return <Spinner />;

  const nextPayout = new Date(earnings.nextPayoutAt);
  const shortfall = Math.max(0, earnings.minPayoutCoins - earnings.availableCoins);

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-display text-xl font-semibold text-ink-900">{t('wEarningsTitle')}</h1>
          <p className="text-[11px] text-ink-500">{t('wEarningsSub')}</p>
        </div>
        <span className="badge-live">
          <Icon name="shield" size={11} /> {t('wSignedInTip')}
        </span>
      </div>

      <section className="relative overflow-hidden rounded-2xl border border-gold-500/30 bg-gradient-to-br from-[#241a0a] via-[#2c2010] to-[#131013] p-5">
        <div className="flex items-start justify-between">
          <div>
            <p className="text-[11px] uppercase tracking-[0.18em] text-gold-400/80">
              {t('wAvailableEarnings')}
            </p>
            <p className="mt-1 font-display text-4xl font-semibold text-gold-400">
              {coinRupees(earnings.availableCoins)}
            </p>
            <p className="mt-1 text-xs text-gold-400/70">
              {t('wNextPayout')} ·{' '}
              {nextPayout.toLocaleDateString(locale === 'hi' ? 'hi-IN' : 'en-IN', {
                day: 'numeric',
                month: 'short',
              })}
            </p>
          </div>
          <span className="grid h-11 w-11 place-items-center rounded-full bg-gold-500/15 text-gold-400">
            <Icon name="chart" size={22} />
          </span>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-2 border-t border-gold-500/20 pt-3 text-center">
          <div>
            <p className="text-sm font-semibold text-white">{coinRupees(earnings.totalAuthorCoins)}</p>
            <p className="text-[10px] text-gold-400/70">{t('wTotalEarned')}</p>
          </div>
          <div>
            <p className="text-sm font-semibold text-white">{coinRupees(earnings.paidOutCoins)}</p>
            <p className="text-[10px] text-gold-400/70">{t('wPaidOut')}</p>
          </div>
          <div>
            <p className="text-sm font-semibold text-white">
              {coinRupees(earnings.pendingPayoutCoins)}
            </p>
            <p className="text-[10px] text-gold-400/70">{t('wPayoutPending')}</p>
          </div>
        </div>
      </section>

      <section className="card p-4">
        <div className="flex items-start gap-3">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-gold-500/15 text-gold-500">
            <Icon name="calendar" size={15} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-ink-900">
              {t('wPayoutRule', { min: earnings.minPayoutCoins })}
            </p>
            <p className="mt-1 text-[11px] text-ink-500">
              {shortfall > 0
                ? `${coinRupees(earnings.availableCoins)} / ${coinRupees(earnings.minPayoutCoins)}`
                : t('wPayoutAuto')}
            </p>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-ink-200 pt-3 text-[11px]">
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 ${
              earnings.bankOnFile
                ? 'bg-emerald-500/15 text-emerald-600'
                : 'bg-coral-500/15 text-coral-600'
            }`}
          >
            <Icon name={earnings.bankOnFile ? 'check' : 'alert'} size={11} />
            {earnings.bankOnFile ? t('wBankOnFile') : t('wBankMissing')}
          </span>
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 ${
              kyc?.status === 'VERIFIED'
                ? 'bg-emerald-500/15 text-emerald-600'
                : 'bg-ink-200 text-ink-600'
            }`}
          >
            <Icon name="shield" size={11} /> KYC {kyc?.status ?? 'NOT_STARTED'}
          </span>
          <Link to="/write" className="ml-auto text-saffron-600 hover:underline">
            {t('wWriterLink')}
          </Link>
        </div>
      </section>

      <section className="card overflow-hidden">
        <div className="flex items-center justify-between px-4 pt-4">
          <h2 className="font-display text-base font-semibold text-ink-900">{t('wPayoutHistory')}</h2>
          <span className="text-[11px] text-ink-500">{payouts.length}</span>
        </div>
        <ul className="mt-2 divide-y divide-ink-200">
          {payouts.length === 0 && (
            <li className="px-4 py-8 text-center text-sm text-ink-500">{t('wNoPayouts')}</li>
          )}
          {payouts.map((row) => (
            <li key={row.id} className="flex items-center gap-3 px-4 py-3">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-gold-500/15 text-gold-500">
                <Icon name="download" size={14} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-ink-800">{coinRupees(row.coins)}</p>
                <p className="text-[11px] text-ink-500">
                  {new Date(row.createdAt).toLocaleDateString(locale === 'hi' ? 'hi-IN' : 'en-IN', {
                    day: '2-digit',
                    month: 'short',
                    year: 'numeric',
                  })}{' '}
                  · {row.mode === 'AUTO' ? t('wPayoutAuto') : t('wPayoutManual')}
                </p>
              </div>
              <span className="rounded-full bg-ink-200 px-2 py-0.5 text-[10px] text-ink-700">
                {t(PAYOUT_STATUS[row.status])}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="card overflow-hidden">
        <div className="px-4 pt-4">
          <h2 className="font-display text-base font-semibold text-ink-900">{t('wActivity')}</h2>
          <p className="text-[11px] text-ink-500">{t('wTotalEarned')}</p>
        </div>
        <ul className="mt-2 divide-y divide-ink-200">
          {earnings.recent.length === 0 && (
            <li className="px-4 py-8 text-center text-sm text-ink-500">{t('wEarningsEmpty')}</li>
          )}
          {earnings.recent.map((row) => (
            <li key={row.id} className="flex items-center gap-3 px-4 py-3">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-emerald-500/15 text-emerald-500">
                <Icon name="plus" size={14} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-ink-800">
                  {row.source === 'GIFT' ? t('wTxGift') : t('wTxUnlock')}
                </p>
                <p className="text-[11px] text-ink-500">
                  {new Date(row.createdAt).toLocaleDateString(locale === 'hi' ? 'hi-IN' : 'en-IN', {
                    day: '2-digit',
                    month: 'short',
                  })}
                </p>
              </div>
              <p className="text-sm font-semibold text-emerald-500">
                +{coinRupees(row.authorCoins)}
              </p>
            </li>
          ))}
        </ul>
      </section>

      <Link
        to="/coins"
        className="card flex items-center gap-3 p-4 text-sm text-ink-700 hover:bg-ink-200/40"
      >
        <Icon name="coin" size={16} className="text-gold-500" />
        <span className="flex-1">
          {t('wCoinsLink')}
          <span className="block text-[11px] text-ink-500">{t('wEarningsNote')}</span>
        </span>
        <Icon name="chevronRight" size={14} className="text-ink-500" />
      </Link>
    </div>
  );
}

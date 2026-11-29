import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { MembershipPlanView, MembershipView, StringKey, TickTier } from '@qisso/shared';
import { Icon } from '../components/Icon';
import { Spinner } from '../components/UI';
import { TickTierLegend, VerifiedBadge } from '../components/VerifiedBadge';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { usePrefs } from '../lib/prefs';
import { CheckoutCancelled, openCheckout } from '../lib/razorpay';
import { formatRupees } from '../lib/time';

const TIER_RING: Record<string, string> = {
  SILVER: 'from-[#e8eef5] to-[#9fb0c4]',
  GOLD: 'from-[#ffe08a] to-[#d9a017]',
  DIAMOND: 'from-[#9ff2ff] to-[#2aa8e0]',
};

const TIER_NAME: Record<TickTier, StringKey> = {
  SILVER: 'tickSilver',
  GOLD: 'tickGold',
  DIAMOND: 'tickDiamond',
};

/** The API ships plan names and perks as Hindi-only copy, so they are rendered from the tier id instead. */
const TIER_PERKS: Record<TickTier, StringKey[]> = {
  SILVER: ['perkSilverTick', 'perkAdFreeReading', 'superFanRoom'],
  GOLD: ['perkGoldTick', 'perkAllPremiumChapters', 'perkDirectAuthor'],
  DIAMOND: ['perkDiamondTick', 'perkMonthlyCoins', 'perkSuperfanBadge'],
};

export function Membership() {
  const { t } = usePrefs();
  const { user, refresh } = useAuth();
  const [plans, setPlans] = useState<MembershipPlanView[]>([]);
  const [mine, setMine] = useState<MembershipView | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    void Promise.all([api.membershipPlans(), api.myMembership()])
      .then(([nextPlans, membership]) => {
        setPlans(nextPlans);
        setMine(membership);
      })
      .catch((err: unknown) => setError(errorMessage(err)))
      .finally(() => setLoading(false));
  }, []);

  async function subscribe(tier: TickTier) {
    if (!user) return;
    setBusy(tier);
    setError('');
    try {
      const order = await api.createMembershipOrder(tier);

      // No live Razorpay key configured: settle locally so the flow stays testable.
      if (order.providerOrderId.startsWith('order_local_')) {
        await api.devCapture(order.orderId);
      } else {
        const payment = await openCheckout({
          key: order.keyId,
          amount: order.amountInPaise,
          order_id: order.providerOrderId,
          description: t('membershipCheckoutNote', {
            tier: t(TIER_NAME[tier]),
            price: formatRupees(order.amountInPaise),
          }),
          prefill: { name: user.displayName, email: user.email },
          notes: { tier, userId: user.id },
          theme: { color: '#ff5f63' },
        });
        await api.verifyPayment({
          orderId: order.orderId,
          paymentId: payment.razorpay_payment_id,
          signature: payment.razorpay_signature,
        });
      }

      setMine(await api.myMembership());
      await refresh();
    } catch (err) {
      setError(
        err instanceof CheckoutCancelled ? t('membershipCancelledPayment') : errorMessage(err),
      );
    } finally {
      setBusy(null);
    }
  }

  async function cancel() {
    setBusy('cancel');
    try {
      setMine(await api.cancelMembership());
      await refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  if (loading) return <Spinner />;

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <p className="eyebrow">{t('membership')}</p>
        <h1 className="mt-1 font-display text-2xl font-semibold text-ink-900">
          {t('membershipTitle')}
        </h1>
        <p className="mt-1 text-sm text-ink-500">{t('membershipIntro')}</p>
      </div>

      <TickTierLegend />

      {mine?.tier && mine.status === 'ACTIVE' && (
        <div className="card flex flex-wrap items-center gap-3 p-4">
          <VerifiedBadge tier={mine.tier} size={26} />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-ink-900">
              {t('membershipActive', { tier: t(TIER_NAME[mine.tier]) })}
            </p>
            <p className="text-[11px] text-ink-500">
              {t('membershipActiveMeta', {
                days: mine.daysRemaining ?? 0,
                price: formatRupees(mine.priceInPaise ?? 0),
              })}
            </p>
          </div>
          <button
            onClick={() => void cancel()}
            disabled={busy === 'cancel'}
            className="btn-quiet px-3 py-1.5 text-xs"
          >
            {t('cancel')}
          </button>
        </div>
      )}

      {error && <p className="text-sm text-coral-400">{error}</p>}

      <div className="grid gap-3 sm:grid-cols-3">
        {plans.map((plan) => {
          const active = mine?.tier === plan.tier;
          return (
            <div
              key={plan.id}
              className={`card flex flex-col p-4 ${active ? 'ring-2 ring-saffron-500/60' : ''}`}
            >
              <div className={`mb-3 grid h-12 w-12 place-items-center rounded-full bg-gradient-to-br ${TIER_RING[plan.tier]}`}>
                <VerifiedBadge tier={plan.tier} size={22} />
              </div>
              <p className="font-display text-lg font-semibold text-ink-900">
                {t(TIER_NAME[plan.tier])}
              </p>
              <p className="mt-0.5 text-sm text-ink-600">
                {formatRupees(plan.priceInPaise)}
                <span className="text-[11px] text-ink-400">
                  {' '}
                  {t('membershipPerDays', { days: plan.days })}
                </span>
              </p>
              <ul className="mt-3 flex-1 space-y-1.5 text-[12px] text-ink-600">
                {TIER_PERKS[plan.tier].map((perk) => (
                  <li key={perk} className="flex items-start gap-1.5">
                    <Icon name="check" size={13} className="mt-0.5 shrink-0 text-leaf-600" />
                    {t(perk)}
                  </li>
                ))}
              </ul>
              <button
                onClick={() => void subscribe(plan.tier)}
                disabled={busy !== null}
                className={`mt-4 w-full ${active ? 'btn-ghost' : 'btn-accent'}`}
              >
                {busy === plan.tier
                  ? t('membershipStarting')
                  : active
                    ? t('membershipYourPlan')
                    : t('membershipGet')}
              </button>
            </div>
          );
        })}
      </div>

      <div className="card space-y-2 p-4 text-[12px] text-ink-600">
        <p className="text-sm font-semibold text-ink-900">{t('membershipWhatYouGet')}</p>
        <ul className="space-y-1">
          {(['membershipPerkAdFree', 'membershipPerkDiamondCoins', 'membershipPerkTick'] as const).map(
            (perk) => (
              <li key={perk} className="flex items-start gap-1.5">
                <Icon name="check" size={13} className="mt-0.5 shrink-0 text-leaf-600" />
                {t(perk)}
              </li>
            ),
          )}
        </ul>
        <p>
          {t('membershipPayment')} ·{' '}
          <Link to="/wallet" className="font-medium text-saffron-600">
            {t('wallet')}
          </Link>
        </p>
        {user?.verifiedTier && (
          <p className="pt-1 text-[11px] text-ink-400">
            {t('membershipCurrentTick', { tier: t(TIER_NAME[user.verifiedTier]) })}
          </p>
        )}
      </div>
    </div>
  );
}

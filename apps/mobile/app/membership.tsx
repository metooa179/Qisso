import { useEffect, useState } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { MembershipPlanView, MembershipView, StoreBillingView } from '@qisso/shared';
import { api, errorMessage } from '../src/api';
import { storeBridge } from '../src/iap';
import { BackBar, Page, useUnreadCount } from '../src/shell';
import { useAuth } from '../src/auth';
import { usePrefs } from '../src/prefs';
import { Button, ErrorNote, Loading, Tick } from '../src/ui';
import { colors, radius, space, type } from '../src/theme';



export default function MembershipScreen() {
  const { refresh } = useAuth();
  const { t } = usePrefs();
  const unread = useUnreadCount();
  const tierLabel = (tier: string) =>
    t(tier === 'GOLD' ? 'tickGold' : tier === 'DIAMOND' ? 'tickDiamond' : 'tickSilver');
  const [plans, setPlans] = useState<MembershipPlanView[]>([]);
  const [mine, setMine] = useState<MembershipView | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [billing, setBilling] = useState<StoreBillingView | null>(null);

  useEffect(() => {
    void Promise.all([
      api.membershipPlans(),
      api.myMembership(),
      api.storeBilling(Platform.OS === 'ios' ? 'ios' : 'android').catch(() => null),
    ])
      .then(([nextPlans, membership, store]) => {
        setPlans(nextPlans);
        setMine(membership);
        setBilling(store);
      })
      .catch((err: unknown) => setError(errorMessage(err)))
      .finally(() => setLoading(false));
  }, []);

  async function subscribe(tier: string) {
    setBusy(tier);
    try {
      const product = billing?.enabled
        ? billing.products.find((p) => p.packId === `membership:${tier}`)
        : undefined;

      if (product && storeBridge.supported) {
        const receipt = await storeBridge.buy(product.packId, product.productId);
        if (!receipt) return;
        await api.verifyStorePurchase({
          packId: product.packId,
          platform: receipt.platform,
          productId: receipt.productId,
          token: receipt.token,
        });
        await storeBridge.finish(receipt);
        setMine(await api.myMembership());
      } else {
        setMine(await api.subscribeMembership(tier));
      }
      await refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  if (loading) return <Loading />;

  return (
    <Page unread={unread} scroll={false}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <BackBar title={t('membership')} />
      <Text style={styles.heading}>{t('membershipPerks')}</Text>
      <Text style={type.caption}>{t('membershipIntro')}</Text>

      <View style={styles.legend}>
        {(['SILVER', 'GOLD', 'DIAMOND'] as const).map((tier) => (
          <View key={tier} style={styles.legendItem}>
            <Tick tier={tier} size={15} />
            <Text style={type.caption}>{tierLabel(tier)}</Text>
          </View>
        ))}
      </View>

      {mine?.tier ? (
        <View style={styles.current}>
          <Tick tier={mine.tier} size={20} />
          <View style={{ flex: 1 }}>
            <Text style={styles.currentTitle}>
              {t('membershipActive', { tier: tierLabel(mine.tier) })}
            </Text>
            <Text style={type.caption}>{t('membershipDaysLeft', { n: mine.daysRemaining ?? 0 })}</Text>
          </View>
        </View>
      ) : null}

      {error ? <ErrorNote message={error} /> : null}

      {plans.map((plan) => (
        <View key={plan.id} style={styles.plan}>
          <View style={styles.planHead}>
            <Tick tier={plan.tier} size={18} />
            <Text style={styles.planTitle}>{plan.label}</Text>
            <Text style={styles.price}>₹{plan.priceInPaise / 100}</Text>
          </View>
          {plan.perks.map((perk) => (
            <Text key={perk} style={type.caption}>
              · {perk}
            </Text>
          ))}
          <Button
            label={mine?.tier === plan.tier ? t('yourPlan') : t('choosePlan')}
            onPress={() => void subscribe(plan.tier)}
            busy={busy === plan.tier}
            disabled={busy !== null || mine?.tier === plan.tier}
          />
        </View>
      ))}

      <Text style={type.caption}>
        {billing?.enabled && storeBridge.supported ? t('coinsStoreNote') : t('membershipPaymentNote')}
      </Text>
    </ScrollView>
    </Page>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.paper },
  content: { padding: space(4), gap: space(3) },
  heading: { fontSize: 20, fontWeight: '700', color: colors.ink },
  legend: { flexDirection: 'row', gap: space(2) },
  legendItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space(1.5),
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.sm,
    paddingVertical: space(2),
  },
  current: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space(2),
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.saffron,
    borderRadius: radius.md,
    padding: space(3),
  },
  currentTitle: { color: colors.ink, fontWeight: '700', fontSize: 14 },
  plan: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    padding: space(4),
    gap: space(2),
  },
  planHead: { flexDirection: 'row', alignItems: 'center', gap: space(2) },
  planTitle: { flex: 1, color: colors.ink, fontWeight: '700', fontSize: 16 },
  price: { color: colors.gold, fontWeight: '700', fontSize: 15 },
});

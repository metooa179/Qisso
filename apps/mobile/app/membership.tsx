import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import type { MembershipPlanView, MembershipView } from '@katha/shared';
import { api, errorMessage } from '../src/api';
import { useAuth } from '../src/auth';
import { Button, ErrorNote, Loading, Tick } from '../src/ui';
import { colors, radius, space, type } from '../src/theme';

const TIER_LABEL: Record<string, string> = {
  SILVER: 'सिल्वर',
  GOLD: 'गोल्ड',
  DIAMOND: 'डायमंड',
};

export default function MembershipScreen() {
  const { refresh } = useAuth();
  const [plans, setPlans] = useState<MembershipPlanView[]>([]);
  const [mine, setMine] = useState<MembershipView | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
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

  async function subscribe(tier: string) {
    setBusy(tier);
    try {
      setMine(await api.subscribeMembership(tier));
      await refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  if (loading) return <Loading />;

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.heading}>टिक, कॉइन और सुपरफैन एक्सेस</Text>
      <Text style={type.caption}>हर मेंबरशिप के साथ ब्लू टिक — सिल्वर, गोल्ड या डायमंड।</Text>

      <View style={styles.legend}>
        {(['SILVER', 'GOLD', 'DIAMOND'] as const).map((tier) => (
          <View key={tier} style={styles.legendItem}>
            <Tick tier={tier} size={15} />
            <Text style={type.caption}>{TIER_LABEL[tier]}</Text>
          </View>
        ))}
      </View>

      {mine?.tier ? (
        <View style={styles.current}>
          <Tick tier={mine.tier} size={20} />
          <View style={{ flex: 1 }}>
            <Text style={styles.currentTitle}>
              {TIER_LABEL[mine.tier]} मेंबरशिप चालू है
            </Text>
            <Text style={type.caption}>{mine.daysRemaining ?? 0} दिन बाकी</Text>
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
            label={mine?.tier === plan.tier ? 'आपका प्लान' : 'ले लें'}
            onPress={() => void subscribe(plan.tier)}
            busy={busy === plan.tier}
            disabled={busy !== null || mine?.tier === plan.tier}
          />
        </View>
      ))}

      <Text style={type.caption}>
        भुगतान Razorpay से होता है। रद्द करने पर टिक उसी दिन हट जाता है।
      </Text>
    </ScrollView>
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

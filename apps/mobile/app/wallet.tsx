import { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import type { EarningsSummary, PayoutView } from '@qisso/shared';
import { api, errorMessage } from '../src/api';
import { useAuth } from '../src/auth';
import { usePrefs } from '../src/prefs';
import { coinRupees, dateLocale } from '../src/format';
import { Button, Card, Empty, ErrorNote, Loading } from '../src/ui';
import { colors, radius, space, type } from '../src/theme';

/** Earnings are rupees and are withdrawn on the 30th; coins live on `/coins`. */
export default function EarningsScreen() {
  const { user, loading: authLoading } = useAuth();
  const { t } = usePrefs();
  const router = useRouter();
  const [earnings, setEarnings] = useState<EarningsSummary | null>(null);
  const [payouts, setPayouts] = useState<PayoutView[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const isWriter = user?.role === 'WRITER' || user?.role === 'ADMIN';

  const load = useCallback(async () => {
    if (!user || !isWriter) {
      setLoading(false);
      return;
    }
    try {
      const [summary, payoutRows] = await Promise.all([api.earnings(), api.payouts()]);
      setEarnings(summary);
      setPayouts(payoutRows);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [user, isWriter]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  if (authLoading || loading) return <Loading />;

  if (!user) {
    return (
      <View style={styles.center}>
        <Empty title={t('earningsSignInTitle')} hint={t('earningsSignInHint')} />
        <Button label={t('signIn')} onPress={() => router.push('/login')} />
      </View>
    );
  }

  if (!isWriter || !earnings) {
    return (
      <View style={styles.center}>
        <Empty title={t('noEarningsYet')} hint={t('earningsEmptyHint')} />
        <Button label={t('writerDesk')} onPress={() => router.push('/write')} />
      </View>
    );
  }

  const nextPayout = new Date(earnings.nextPayoutAt);

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      {error ? <ErrorNote message={error} /> : null}

      <View style={styles.balance}>
        <Text style={styles.balanceLabel}>{t('withdrawableLabel')}</Text>
        <Text style={styles.balanceValue}>{coinRupees(earnings.availableCoins)}</Text>
        <Text style={styles.balanceUnit}>
          {t('nextPayout')} · {nextPayout.toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short' })}
        </Text>
      </View>

      <View style={styles.grid}>
        <Card style={styles.stat}>
          <Text style={type.caption}>{t('earningsTotal')}</Text>
          <Text style={styles.statValue}>{coinRupees(earnings.totalAuthorCoins)}</Text>
        </Card>
        <Card style={styles.stat}>
          <Text style={type.caption}>{t('earningsWithdrawn')}</Text>
          <Text style={styles.statValue}>{coinRupees(earnings.paidOutCoins)}</Text>
        </Card>
        <Card style={styles.stat}>
          <Text style={type.caption}>{t('earningsPending')}</Text>
          <Text style={styles.statValue}>{coinRupees(earnings.pendingPayoutCoins)}</Text>
        </Card>
        <Card style={styles.stat}>
          <Text style={type.caption}>{t('kyc')}</Text>
          <Text style={styles.statValue}>{earnings.kycStatus}</Text>
        </Card>
      </View>

      <Card style={{ gap: space(1) }}>
        <Text style={type.title}>{t('payoutRuleTitle', { min: earnings.minPayoutCoins })}</Text>
        <Text style={type.caption}>
          {t('payoutRuleBody', { min: earnings.minPayoutCoins })}
        </Text>
        <Text style={type.caption}>
          {earnings.bankOnFile ? t('bankOnFile') : t('bankMissing')}
        </Text>
      </Card>

      <Text style={styles.section}>{t('payoutHistory')}</Text>
      {payouts.length === 0 ? (
        <Text style={type.caption}>{t('noPayoutsYet')}</Text>
      ) : (
        <View style={{ gap: space(2) }}>
          {payouts.map((row) => (
            <Card key={row.id} style={styles.row}>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowValue}>{coinRupees(row.coins)}</Text>
                <Text style={type.caption}>
                  {new Date(row.createdAt).toLocaleDateString(dateLocale(), {
                    day: '2-digit',
                    month: 'short',
                    year: 'numeric',
                  })}
                  {' · '}
                  {row.mode === 'AUTO' ? t('payoutAuto') : t('payoutOnRequest')}
                </Text>
              </View>
              <Text style={type.caption}>{row.status}</Text>
            </Card>
          ))}
        </View>
      )}

      <Text style={styles.section}>{t('recentEarnings')}</Text>
      {earnings.recent.length === 0 ? (
        <Text style={type.caption}>{t('noRecentEarnings')}</Text>
      ) : (
        <View style={{ gap: space(2) }}>
          {earnings.recent.map((row) => (
            <Card key={row.id} style={styles.row}>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowValue}>{row.source === 'GIFT' ? t('gift') : t('chapterUnlock')}</Text>
                <Text style={type.caption}>
                  {new Date(row.createdAt).toLocaleDateString(dateLocale(), {
                    day: '2-digit',
                    month: 'short',
                  })}
                </Text>
              </View>
              <Text style={styles.rowValue}>+{coinRupees(row.authorCoins)}</Text>
            </Card>
          ))}
        </View>
      )}

      <Button label={t('seeCoins')} variant="ghost" onPress={() => router.push('/coins')} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.paper },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.paper },
  content: { padding: space(4), gap: space(3), paddingBottom: space(10) },
  balance: {
    backgroundColor: colors.solid,
    borderRadius: radius.lg,
    padding: space(6),
    gap: space(1),
  },
  balanceLabel: { color: 'rgba(255,255,255,0.6)', fontSize: 12 },
  balanceValue: { color: '#fff', fontSize: 40, fontWeight: '700' },
  balanceUnit: { color: 'rgba(255,255,255,0.6)', fontSize: 12 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
  stat: { flexBasis: '47%', flexGrow: 1, gap: space(1), padding: space(3) },
  statValue: { fontSize: 20, fontWeight: '700', color: colors.ink },
  section: { ...type.title, marginTop: space(2) },
  row: { flexDirection: 'row', alignItems: 'center', gap: space(3) },
  rowValue: { fontSize: 15, fontWeight: '700', color: colors.ink },
});

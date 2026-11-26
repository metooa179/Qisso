import { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import type { EarningsSummary, PayoutView } from '@qisso/shared';
import { api, errorMessage } from '../src/api';
import { useAuth } from '../src/auth';
import { coinRupees } from '../src/format';
import { Button, Card, Empty, ErrorNote, Loading } from '../src/ui';
import { colors, radius, space, type } from '../src/theme';

/** Earnings are rupees and are withdrawn on the 30th; coins live on `/coins`. */
export default function EarningsScreen() {
  const { user, loading: authLoading } = useAuth();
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
        <Empty title="कमाई के लिए साइन इन करें" hint="कमाई और निकासी आपके खाते से जुड़ी है।" />
        <Button label="साइन इन" onPress={() => router.push('/login')} />
      </View>
    );
  }

  if (!isWriter || !earnings) {
    return (
      <View style={styles.center}>
        <Empty title="अभी कोई कमाई नहीं" hint="कहानी लिखकर कमाई शुरू करें।" />
        <Button label="लेखक डेस्क" onPress={() => router.push('/write')} />
      </View>
    );
  }

  const nextPayout = new Date(earnings.nextPayoutAt);

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      {error ? <ErrorNote message={error} /> : null}

      <View style={styles.balance}>
        <Text style={styles.balanceLabel}>निकालने योग्य</Text>
        <Text style={styles.balanceValue}>{coinRupees(earnings.availableCoins)}</Text>
        <Text style={styles.balanceUnit}>
          अगली निकासी · {nextPayout.toLocaleDateString('hi-IN', { day: 'numeric', month: 'short' })}
        </Text>
      </View>

      <View style={styles.grid}>
        <Card style={styles.stat}>
          <Text style={type.caption}>अब तक कमाई</Text>
          <Text style={styles.statValue}>{coinRupees(earnings.totalAuthorCoins)}</Text>
        </Card>
        <Card style={styles.stat}>
          <Text style={type.caption}>निकाल लिया</Text>
          <Text style={styles.statValue}>{coinRupees(earnings.paidOutCoins)}</Text>
        </Card>
        <Card style={styles.stat}>
          <Text style={type.caption}>प्रक्रिया में</Text>
          <Text style={styles.statValue}>{coinRupees(earnings.pendingPayoutCoins)}</Text>
        </Card>
        <Card style={styles.stat}>
          <Text style={type.caption}>KYC</Text>
          <Text style={styles.statValue}>{earnings.kycStatus}</Text>
        </Card>
      </View>

      <Card style={{ gap: space(1) }}>
        <Text style={type.title}>₹{earnings.minPayoutCoins} से ऊपर, 30 तारीख़ को अपने आप</Text>
        <Text style={type.caption}>
          ₹{earnings.minPayoutCoins} या ज़्यादा कमाई होने पर Qisso हर महीने की 30 तारीख़ को अपने आप
          निकासी कर देता है। बाकी रकम अगले महीने के लिए बनी रहती है।
        </Text>
        <Text style={type.caption}>
          {earnings.bankOnFile ? 'बैंक जानकारी सुरक्षित है' : 'निकासी के लिए बैंक जानकारी जोड़ें'}
        </Text>
      </Card>

      <Text style={styles.section}>निकासी का इतिहास</Text>
      {payouts.length === 0 ? (
        <Text style={type.caption}>अभी कोई निकासी नहीं हुई।</Text>
      ) : (
        <View style={{ gap: space(2) }}>
          {payouts.map((row) => (
            <Card key={row.id} style={styles.row}>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowValue}>{coinRupees(row.coins)}</Text>
                <Text style={type.caption}>
                  {new Date(row.createdAt).toLocaleDateString('hi-IN', {
                    day: '2-digit',
                    month: 'short',
                    year: 'numeric',
                  })}
                  {' · '}
                  {row.mode === 'AUTO' ? 'अपने आप' : 'अनुरोध पर'}
                </Text>
              </View>
              <Text style={type.caption}>{row.status}</Text>
            </Card>
          ))}
        </View>
      )}

      <Text style={styles.section}>हाल की कमाई</Text>
      {earnings.recent.length === 0 ? (
        <Text style={type.caption}>अभी कोई कमाई दर्ज नहीं हुई।</Text>
      ) : (
        <View style={{ gap: space(2) }}>
          {earnings.recent.map((row) => (
            <Card key={row.id} style={styles.row}>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowValue}>{row.source === 'GIFT' ? 'भेंट' : 'अध्याय अनलॉक'}</Text>
                <Text style={type.caption}>
                  {new Date(row.createdAt).toLocaleDateString('hi-IN', {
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

      <Button label="कॉइन देखें" variant="ghost" onPress={() => router.push('/coins')} />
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

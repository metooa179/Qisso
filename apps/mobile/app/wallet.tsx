import { useCallback, useEffect, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import type { CoinPackView, WalletSnapshot } from '@katha/shared';
import { api, errorMessage } from '../src/api';
import { useAuth } from '../src/auth';
import { Button, Card, Empty, ErrorNote, Loading } from '../src/ui';
import { colors, radius, space, type } from '../src/theme';

export default function WalletScreen() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();
  const [wallet, setWallet] = useState<WalletSnapshot | null>(null);
  const [packs, setPacks] = useState<CoinPackView[]>([]);
  const [error, setError] = useState('');
  const [busyPack, setBusyPack] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!user) return;
    try {
      const [snapshot, packList] = await Promise.all([api.wallet(), api.coinPacks()]);
      setWallet(snapshot);
      setPacks(packList);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [user]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  useEffect(() => {
    if (!authLoading && !user) setError('');
  }, [authLoading, user]);

  async function buy(pack: CoinPackView) {
    setBusyPack(pack.id);
    try {
      const order = await api.createOrder(pack.id);
      await api.devCapture(order.orderId);
      await load();
      Alert.alert('कॉइन जुड़ गए', `${pack.coins} कॉइन आपके बटुए में जुड़ गए।`);
    } catch (err) {
      Alert.alert('ख़रीद नहीं हो सकी', errorMessage(err));
    } finally {
      setBusyPack(null);
    }
  }

  if (authLoading) return <Loading />;

  if (!user) {
    return (
      <View style={styles.center}>
        <Empty title="बटुए के लिए साइन इन करें" hint="कॉइन से प्रीमियम अध्याय खोलें।" />
        <Button label="साइन इन" onPress={() => router.push('/login')} />
      </View>
    );
  }

  if (!wallet) return <Loading />;

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      {error ? <ErrorNote message={error} /> : null}

      <View style={styles.balance}>
        <Text style={styles.balanceLabel}>उपलब्ध</Text>
        <Text style={styles.balanceValue}>{wallet.coinBalance}</Text>
        <Text style={styles.balanceUnit}>कॉइन</Text>
      </View>

      <View style={styles.grid}>
        <Card style={styles.stat}>
          <Text style={type.caption}>अब तक ख़रीदे</Text>
          <Text style={styles.statValue}>{wallet.lifetimePurchased}</Text>
        </Card>
        <Card style={styles.stat}>
          <Text style={type.caption}>अब तक खर्च</Text>
          <Text style={styles.statValue}>{wallet.lifetimeSpent}</Text>
        </Card>
        <Card style={styles.stat}>
          <Text style={type.caption}>लेखक कमाई</Text>
          <Text style={styles.statValue}>{wallet.lifetimeEarned}</Text>
        </Card>
        <Card style={styles.stat}>
          <Text style={type.caption}>निकासी लंबित</Text>
          <Text style={styles.statValue}>{wallet.pendingPayoutCoins}</Text>
        </Card>
      </View>

      <Text style={styles.section}>कॉइन पैक</Text>
      <View style={{ gap: space(2) }}>
        {packs.map((pack) => (
          <Card key={pack.id} style={styles.pack}>
            <View style={{ flex: 1 }}>
              <Text style={styles.packCoins}>{pack.coins} कॉइन</Text>
              <Text style={type.caption}>{pack.label} · ₹{(pack.priceInPaise / 100).toFixed(0)}</Text>
            </View>
            <Button
              label="ख़रीदें"
              variant="accent"
              onPress={() => buy(pack)}
              busy={busyPack === pack.id}
            />
          </Card>
        ))}
      </View>

      <Text style={type.caption}>
        भुगतान Razorpay से होते हैं। डेवलपमेंट में ऑर्डर तुरंत कैप्चर होता है, प्रोडक्शन में वेबहुक से।
      </Text>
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
  pack: { flexDirection: 'row', alignItems: 'center', gap: space(3) },
  packCoins: { fontSize: 16, fontWeight: '700', color: colors.ink },
});

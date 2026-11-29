import { useCallback, useEffect, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import type { CoinPackView, WalletSnapshot } from '@qisso/shared';
import { api, errorMessage } from '../src/api';
import { BackBar, Page, useUnreadCount } from '../src/shell';
import { useAuth } from '../src/auth';
import { usePrefs } from '../src/prefs';
import { Button, Card, Empty, ErrorNote, Loading } from '../src/ui';
import { colors, radius, space, type } from '../src/theme';

export default function CoinsScreen() {
  const { user, loading: authLoading } = useAuth();
  const { t } = usePrefs();
  const unread = useUnreadCount();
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
      Alert.alert(t('coinsAddedTitle'), t('coinsAddedBody', { n: pack.coins }));
    } catch (err) {
      Alert.alert(t('purchaseFailed'), errorMessage(err));
    } finally {
      setBusyPack(null);
    }
  }

  if (authLoading) return <Loading />;

  if (!user) {
    return (
      <View style={styles.center}>
        <Empty title={t('coinsSignInTitle')} hint={t('coinsSignInHint')} />
        <Button label={t('signIn')} onPress={() => router.push('/login')} />
      </View>
    );
  }

  if (!wallet) return <Loading />;

  return (
    <Page unread={unread} scroll={false}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <BackBar title={t('coins')} />
      {error ? <ErrorNote message={error} /> : null}

      <View style={styles.balance}>
        <Text style={styles.balanceLabel}>{t('coinsAvailable')}</Text>
        <Text style={styles.balanceValue}>{wallet.coinBalance}</Text>
        <Text style={styles.balanceUnit}>{t('coins')}</Text>
      </View>

      <View style={styles.grid}>
        <Card style={styles.stat}>
          <Text style={type.caption}>{t('coinsPurchased')}</Text>
          <Text style={styles.statValue}>{wallet.lifetimePurchased}</Text>
        </Card>
        <Card style={styles.stat}>
          <Text style={type.caption}>{t('coinsSpent')}</Text>
          <Text style={styles.statValue}>{wallet.lifetimeSpent}</Text>
        </Card>
        <Card style={styles.stat}>
          <Text style={type.caption}>{t('coinsAuthorEarned')}</Text>
          <Text style={styles.statValue}>{wallet.lifetimeEarned}</Text>
        </Card>
      </View>

      <Text style={styles.section}>{t('coinPacks')}</Text>
      <View style={{ gap: space(2) }}>
        {packs.map((pack) => (
          <Card key={pack.id} style={styles.pack}>
            <View style={{ flex: 1 }}>
              <Text style={styles.packCoins}>{t('coinCount', { count: pack.coins })}</Text>
              <Text style={type.caption}>{pack.label} · ₹{(pack.priceInPaise / 100).toFixed(0)}</Text>
            </View>
            <Button
              label={t('buy')}
              variant="accent"
              onPress={() => buy(pack)}
              busy={busyPack === pack.id}
            />
          </Card>
        ))}
      </View>

      <Text style={type.caption}>
        {t('coinsPaymentNote')}
      </Text>

      <Button label={t('seeEarnings')} variant="ghost" onPress={() => router.push('/wallet')} />
    </ScrollView>
    </Page>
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

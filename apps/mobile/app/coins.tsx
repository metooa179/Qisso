import { useCallback, useEffect, useState } from 'react';
import { Alert, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import type { CoinPackView, StoreBillingView, WalletSnapshot } from '@qisso/shared';
import { api, errorMessage } from '../src/api';
import { storeBridge } from '../src/iap';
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
  const [billing, setBilling] = useState<StoreBillingView | null>(null);
  /** packId → the store's own localised price, when the store sells that pack. */
  const [storePrices, setStorePrices] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    if (!user) return;
    try {
      const [snapshot, packList, store] = await Promise.all([
        api.wallet(),
        api.coinPacks(),
        api.storeBilling(Platform.OS === 'ios' ? 'ios' : 'android').catch(() => null),
      ]);
      setWallet(snapshot);
      setPacks(packList);
      setBilling(store);

      if (store?.enabled && storeBridge.supported) {
        const offers = await storeBridge.offers(
          store.products.map((p) => ({ packId: p.packId, productId: p.productId })),
        );
        setStorePrices(Object.fromEntries(offers.map((o) => [o.packId, o.displayPrice])));
      }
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
      const product = billing?.enabled
        ? billing.products.find((p) => p.packId === pack.id)
        : undefined;

      if (product && storeBridge.supported) {
        const receipt = await storeBridge.buy(pack.id, product.productId);
        if (!receipt) return;
        // The store already took the money. Only the server's verification
        // credits the coins, so a failed call leaves the purchase unfinished.
        await api.verifyStorePurchase({
          packId: pack.id,
          platform: receipt.platform,
          productId: receipt.productId,
          token: receipt.token,
        });
        await storeBridge.finish(receipt);
      } else {
        const order = await api.createOrder(pack.id);
        await api.devCapture(order.orderId);
      }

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
              <Text style={type.caption}>
                {pack.label} · {storePrices[pack.id] ?? `₹${(pack.priceInPaise / 100).toFixed(0)}`}
              </Text>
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
        {billing?.enabled && storeBridge.supported ? t('coinsStoreNote') : t('coinsPaymentNote')}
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

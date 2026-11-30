import { useCallback, useEffect, useState } from 'react';
import { Alert, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import type {
  CoinPackView,
  CoinTransactionView,
  PaymentHistoryRow,
  StringKey,
  StoreBillingView,
  WalletSnapshot,
} from '@qisso/shared';
import { api, errorMessage } from '../src/api';
import { storeBridge } from '../src/iap';
import { BackBar, Page, useUnreadCount } from '../src/shell';
import { useAuth } from '../src/auth';
import { usePrefs } from '../src/prefs';
import { Button, Card, Empty, ErrorNote, Loading } from '../src/ui';
import { colors, radius, space, type } from '../src/theme';

const TX_LABEL: Record<string, StringKey> = {
  PURCHASE: 'wTxPurchase',
  UNLOCK: 'wTxUnlock',
  GIFT: 'wTxGift',
  PROMO_BONUS: 'wTxPromo',
  REFUND: 'wTxRefund',
  ADMIN_ADJUSTMENT: 'wTxAdminAdjust',
  PAYOUT: 'wTxPayout',
};

const PAY_STATUS: Record<string, StringKey> = {
  CREATED: 'payStatusCREATED',
  PENDING: 'payStatusPENDING',
  PAID: 'payStatusPAID',
  FAILED: 'payStatusFAILED',
  REFUNDING: 'payStatusREFUNDING',
  REFUNDED: 'payStatusREFUNDED',
  CONSUMED: 'payStatusCONSUMED',
};

/** Play and the App Store must sell digital goods, so only a dev build may not. */
const storeOnly = !__DEV__;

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
  const [history, setHistory] = useState<CoinTransactionView[]>([]);
  const [payments, setPayments] = useState<PaymentHistoryRow[]>([]);
  /** packId → the store's own localised price, when the store sells that pack. */
  const [storePrices, setStorePrices] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    if (!user) return;
    try {
      const [snapshot, packList, store, ledger, payPage] = await Promise.all([
        api.wallet(),
        api.coinPacks(),
        api.storeBilling(Platform.OS === 'ios' ? 'ios' : 'android').catch(() => null),
        api.transactions({ limit: 20 }),
        api.paymentHistory({ limit: 10 }).catch(() => ({ rows: [], nextCursor: null })),
      ]);
      setWallet(snapshot);
      setPacks(packList);
      setBilling(store);
      setHistory(ledger.rows);
      setPayments(payPage.rows);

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
      } else if (storeOnly) {
        Alert.alert(t('pmStoreRequired'));
        return;
      } else {
        // Dev builds only: the store path is unconfigured, so the simulated
        // gateway keeps the coin flow testable without a Play/App Store key.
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

  function askRefund(row: PaymentHistoryRow) {
    Alert.alert(t('payRefundAsk'), t('payRefundWindow', { days: 7 }), [
      { text: t('cancel'), style: 'cancel' },
      {
        text: t('payRefundAsk'),
        onPress: () => {
          void (async () => {
            try {
              const updated = await api.requestRefund(row.id, t('payRefundReasonApp'));
              setPayments((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
              Alert.alert(t('payRefundRequested'));
            } catch (err) {
              Alert.alert(t('purchaseFailed'), errorMessage(err));
            }
          })();
        },
      },
    ]);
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

      <Text style={styles.section}>{t('payHistory')}</Text>
      <Card style={styles.ledger}>
        {payments.length === 0 ? (
          <Text style={type.caption}>{t('payHistoryEmpty')}</Text>
        ) : (
          payments.map((row) => (
            <View key={row.id} style={styles.payRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.txLabel}>
                  ₹{(row.amountInPaise / 100).toFixed(0)} · {t('coinCount', { count: row.coins })}
                </Text>
                <Text style={type.caption}>
                  {PAY_STATUS[row.status] ? t(PAY_STATUS[row.status]!) : row.status}
                  {row.method ? ` · ${row.method}` : ''}
                </Text>
                {row.status === 'FAILED' && row.failureReason ? (
                  <Text style={styles.txFlag}>
                    {t('payFailureReason', { reason: row.failureReason })}
                  </Text>
                ) : null}
                {row.refundRequestStatus === 'REQUESTED' ? (
                  <Text style={styles.txFlag}>{t('payRefundOpen')}</Text>
                ) : null}
                {row.refundRequestStatus === 'APPROVED' ? (
                  <Text style={type.caption}>{t('payRefundApproved')}</Text>
                ) : null}
                {row.refundRequestStatus === 'REJECTED' ? (
                  <Text style={type.caption}>{t('payRefundRejected')}</Text>
                ) : null}
              </View>
              {row.refundable ? (
                <Button label={t('payRefundAsk')} variant="ghost" onPress={() => askRefund(row)} />
              ) : null}
            </View>
          ))
        )}
      </Card>

      <Text style={styles.section}>{t('wActivity')}</Text>
      <Card style={styles.ledger}>
        {history.length === 0 ? (
          <Text style={type.caption}>{t('wNoTx')}</Text>
        ) : (
          history.map((row) => (
            <View key={row.id} style={styles.txRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.txLabel}>
                  {TX_LABEL[row.type] ? t(TX_LABEL[row.type]!) : row.type}
                  {row.review?.verdict === 'SUSPICIOUS' ? (
                    <Text style={styles.txFlag}> · {t('admWalletVerdictSuspicious')}</Text>
                  ) : null}
                </Text>
                <Text style={styles.txId} numberOfLines={1}>
                  {t('wTxId')}: {row.id}
                </Text>
                <Text style={type.caption}>
                  {new Date(row.createdAt).toLocaleDateString('en-IN', {
                    day: '2-digit',
                    month: 'short',
                  })}{' '}
                  · {t('wBalanceAfter', { balance: row.balanceAfter })}
                </Text>
              </View>
              <Text style={[styles.txDelta, { color: row.delta > 0 ? colors.leaf : colors.coral }]}>
                {row.delta > 0 ? '+' : ''}
                {row.delta}
              </Text>
            </View>
          ))
        )}
      </Card>
      <Text style={type.caption}>
        {wallet.expiryPolicy.expires
          ? t('coinPolicyExpires', { months: wallet.expiryPolicy.months })
          : t('coinPolicyNeverExpires')}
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
  ledger: { gap: space(3) },
  txRow: { flexDirection: 'row', alignItems: 'center', gap: space(3) },
  payRow: { flexDirection: 'row', alignItems: 'center', gap: space(2) },
  txLabel: { fontSize: 14, fontWeight: '600', color: colors.ink },
  txId: { fontSize: 10, color: colors.muted, fontFamily: 'monospace' },
  txFlag: { fontSize: 11, color: colors.saffron },
  txDelta: { fontSize: 15, fontWeight: '700' },
});

import { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { PAYOUT, hasRole } from '@qisso/shared';
import type { EarningsSummary, KycView, PayoutView } from '@qisso/shared';
import { api, errorMessage } from '../src/api';
import { useAuth } from '../src/auth';
import { usePrefs } from '../src/prefs';
import { coinRupees, dateLocale } from '../src/format';
import { BackBar, Page, useBreakpoint, useUnreadCount } from '../src/shell';
import { Button, Card, Empty, ErrorNote, Loading, SectionHeader } from '../src/ui';
import { colors, radius, serif, shadow, space, type } from '../src/theme';

const KYC_LABEL: Record<KycView['status'], 'kycNotStarted' | 'kycInReview' | 'kycVerified' | 'kycRejected'> = {
  NOT_STARTED: 'kycNotStarted',
  PENDING: 'kycInReview',
  VERIFIED: 'kycVerified',
  REJECTED: 'kycRejected',
};

const PAYOUT_STATUS: Record<PayoutView['status'], 'wPayoutPending' | 'wPaidOut' | 'wPayoutRejected'> = {
  REQUESTED: 'wPayoutPending',
  PROCESSING: 'wPayoutPending',
  PAID: 'wPaidOut',
  REJECTED: 'wPayoutRejected',
};

/** Earnings are rupees and are withdrawn on the 30th; coins live on `/coins`. */
export default function EarningsScreen() {
  const { user, loading: authLoading } = useAuth();
  const { t } = usePrefs();
  const router = useRouter();
  const unread = useUnreadCount();
  const { phone } = useBreakpoint();
  const [earnings, setEarnings] = useState<EarningsSummary | null>(null);
  const [payouts, setPayouts] = useState<PayoutView[]>([]);
  const [kyc, setKyc] = useState<KycView | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pan, setPan] = useState('');
  const [touched, setTouched] = useState(false);
  const [payout, setPayout] = useState({ coins: '', bankAccount: '', ifsc: '', accountHolderName: '' });
  const [loading, setLoading] = useState(true);

  const isWriter = hasRole(user?.role, ['WRITER', 'ADMIN']);

  const load = useCallback(async () => {
    if (!user || !isWriter) {
      setLoading(false);
      return;
    }
    try {
      const [summary, payoutRows, kycState] = await Promise.all([
        api.earnings(),
        api.payouts(),
        api.kyc(),
      ]);
      setEarnings(summary);
      setPayouts(payoutRows);
      setKyc(kycState);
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

  if (authLoading || loading) {
    return (
      <Page unread={unread}>
        <Loading />
      </Page>
    );
  }

  if (!user) {
    return (
      <Page unread={unread}>
        <Empty title={t('earningsSignInTitle')} hint={t('earningsSignInHint')} />
        <Button label={t('signIn')} onPress={() => router.push('/login')} />
      </Page>
    );
  }

  if (!isWriter || !earnings) {
    return (
      <Page unread={unread}>
        <Empty title={t('noEarningsYet')} hint={t('earningsEmptyHint')} />
        <Button label={t('writerDesk')} onPress={() => router.push('/write')} />
      </Page>
    );
  }

  const nextPayout = new Date(earnings.nextPayoutAt);
  const minCoins = earnings.minPayoutCoins ?? PAYOUT.minCoins;
  const availableCoins = earnings.availableCoins;
  const kycVerified = kyc?.status === 'VERIFIED';

  const coinsValue = Number(payout.coins);
  const issues: { coins?: string; bankAccount?: string; ifsc?: string; accountHolderName?: string } = {};
  if (!payout.coins.trim()) issues.coins = t('wPayoutCoinsRequired');
  else if (!Number.isInteger(coinsValue)) issues.coins = t('wPayoutCoinsWhole');
  else if (coinsValue < minCoins) issues.coins = t('wPayoutCoinsMin', { min: minCoins });
  else if (coinsValue > availableCoins) issues.coins = t('wPayoutCoinsMax', { max: availableCoins });

  const accountNumber = payout.bankAccount.replace(/\s/g, '');
  if (!/^\d{9,18}$/.test(accountNumber)) issues.bankAccount = t('wPayoutAccountInvalid');
  if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(payout.ifsc.trim())) issues.ifsc = t('wPayoutIfscInvalid');
  if (payout.accountHolderName.trim().length < 2) issues.accountHolderName = t('wPayoutNameRequired');

  const formInvalid = Object.values(issues).some(Boolean);
  const issue = (field: keyof typeof issues) => (touched ? issues[field] : undefined);

  async function submitPan() {
    setFormError('');
    setBusy(true);
    try {
      setKyc(await api.submitKyc(pan.trim().toUpperCase()));
      setPan('');
      setNotice(t('kycSaved'));
      await load();
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function submitPayout() {
    setNotice('');
    setFormError('');
    setTouched(true);
    if (!kycVerified) {
      setFormError(t('wPayoutKycFirst'));
      return;
    }
    if (formInvalid) return;
    setBusy(true);
    try {
      const result = await api.requestPayout({
        coins: coinsValue,
        bankAccount: accountNumber,
        ifsc: payout.ifsc.trim().toUpperCase(),
        accountHolderName: payout.accountHolderName.trim(),
      });
      setNotice(t('payoutRequested', { amount: coinRupees(result.coins), status: result.status }));
      setPayout({ coins: '', bankAccount: '', ifsc: '', accountHolderName: '' });
      setTouched(false);
      await load();
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Page unread={unread} scroll={false}>
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
      <BackBar title={t('earnings')} />
      {error ? <ErrorNote message={error} /> : null}

      <View style={styles.balance}>
        <Text style={styles.balanceLabel}>{t('withdrawableLabel')}</Text>
        <Text style={styles.balanceValue}>{coinRupees(earnings.availableCoins)}</Text>
        <Text style={styles.balanceUnit}>
          {t('nextPayout')} · {nextPayout.toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short' })}
        </Text>
      </View>

      <View style={styles.grid}>
        <Card style={[styles.stat, { minWidth: phone ? '46%' : '22%' }]}>
          <Text style={type.caption}>{t('wEarnTotal')}</Text>
          <Text style={styles.statValue}>{coinRupees(earnings.totalAuthorCoins)}</Text>
        </Card>
        <Card style={[styles.stat, { minWidth: phone ? '46%' : '22%' }]}>
          <Text style={type.caption}>{t('wEarnPending')}</Text>
          <Text style={styles.statValue}>{coinRupees(earnings.pendingCoins)}</Text>
        </Card>
        <Card style={[styles.stat, { minWidth: phone ? '46%' : '22%' }]}>
          <Text style={type.caption}>{t('wEarnApproved')}</Text>
          <Text style={styles.statValue}>{coinRupees(earnings.approvedCoins)}</Text>
        </Card>
        <Card style={[styles.stat, { minWidth: phone ? '46%' : '22%' }]}>
          <Text style={type.caption}>{t('wEarnPaid')}</Text>
          <Text style={styles.statValue}>{coinRupees(earnings.paidOutCoins)}</Text>
        </Card>
      </View>

      <Card style={{ gap: space(1) }}>
        <Text style={{ ...type.title, fontFamily: serif }}>{t('wRevenueShareTitle')}</Text>
        <Text style={type.caption}>
          {t('wRevenueShareRate', { percent: (earnings.revenueShare.premiumShareBps / 100).toFixed(0) })}
          {' · '}
          {t('wRevenueShareHold', { days: earnings.revenueShare.holdDays })}
        </Text>
        <Text style={type.caption}>
          {t('wRevenueShareExample', { gross: earnings.revenueShare.example.grossCoins })} ·{' '}
          {t('wRevenueShareGateway')} {coinRupees(earnings.revenueShare.example.gatewayFeeCoins)}
          {' → '}
          {t('wRevenueShareWriter')} {coinRupees(earnings.revenueShare.example.authorCoins)}
        </Text>
        <Text style={[type.caption, { color: colors.inkMuted }]}>
          {t('wRevenueShareNotCommitment')}
        </Text>
      </Card>

      <Card style={{ gap: space(1) }}>
        <Text style={{ ...type.title, fontFamily: serif }}>{t('payoutRuleTitle', { min: earnings.minPayoutCoins })}</Text>
        <Text style={type.caption}>
          {t('payoutRuleBody', { min: earnings.minPayoutCoins })}
        </Text>
        <Text style={type.caption}>
          {earnings.bankOnFile ? t('bankOnFile') : t('bankMissing')}
        </Text>
      </Card>

      <Card style={{ gap: space(2) }}>
        <Text style={{ ...type.title, fontFamily: serif }}>{t('kycAndPayout')}</Text>

        {kycVerified ? (
          <Text style={[type.caption, { color: colors.leaf }]}>
            {t('kycStatus')}: {t('kycVerified')}
            {kyc?.panLast4 ? ` · PAN ••••${kyc.panLast4}` : ''}
          </Text>
        ) : (
          <View style={{ gap: space(1) }}>
            <Text style={type.caption}>{t('kycStatus')}: {t('kycNotStarted')}</Text>
            <TextInput
              value={pan}
              onChangeText={(value) => setPan(value.toUpperCase())}
              autoCapitalize="characters"
              maxLength={10}
              placeholder="ABCDE1234F"
              placeholderTextColor={colors.inkMuted}
              style={styles.field}
            />
            <Button
              label={t('kycVerify')}
              variant="ghost"
              disabled={pan.length !== 10}
              busy={busy}
              onPress={() => void submitPan()}
            />
          </View>
        )}

        <Field
          label={t('payoutCoins')}
          value={payout.coins}
          onChangeText={(coins) => setPayout({ ...payout, coins })}
          keyboardType="number-pad"
          placeholder="200"
          hint={t('wPayoutCoinsAvailable', { max: availableCoins })}
          error={issue('coins')}
        />
        <Field
          label={t('bankAccountNumber')}
          value={payout.bankAccount}
          onChangeText={(bankAccount) => setPayout({ ...payout, bankAccount })}
          keyboardType="number-pad"
          maxLength={18}
          placeholder="123456789012"
          error={issue('bankAccount')}
        />
        <Field
          label="IFSC"
          value={payout.ifsc}
          onChangeText={(ifsc) => setPayout({ ...payout, ifsc })}
          autoCapitalize="characters"
          maxLength={11}
          placeholder="HDFC0001234"
          error={issue('ifsc')}
        />
        <Field
          label={t('accountHolderName')}
          value={payout.accountHolderName}
          onChangeText={(accountHolderName) => setPayout({ ...payout, accountHolderName })}
          placeholder={t('fullNamePlaceholder')}
          error={issue('accountHolderName')}
        />

        {formError ? <ErrorNote message={formError} /> : null}
        {notice ? <Text style={[type.caption, { color: colors.leaf }]}>{notice}</Text> : null}
        {!kycVerified ? <Text style={type.caption}>{t('wPayoutKycFirst')}</Text> : null}
        <Button
          label={busy ? t('wPayoutSending') : t('requestPayout')}
          variant="accent"
          disabled={!kycVerified}
          busy={busy}
          onPress={() => void submitPayout()}
        />
      </Card>

      <SectionHeader title={t('payoutHistory')} />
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
              <View style={{ alignItems: 'flex-end', flexShrink: 1 }}>
                <Text style={type.caption}>{t(PAYOUT_STATUS[row.status])}</Text>
                {row.reviewNote ? (
                  <Text style={type.caption} numberOfLines={2}>
                    {row.reviewNote}
                  </Text>
                ) : null}
              </View>
            </Card>
          ))}
        </View>
      )}

      <SectionHeader title={t('recentEarnings')} />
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
    </Page>
  );
}

function Field({
  label,
  hint,
  error,
  ...props
}: React.ComponentProps<typeof TextInput> & { label: string; hint?: string; error?: string }) {
  return (
    <View style={{ gap: space(1) }}>
      <Text style={type.caption}>{label}</Text>
      <TextInput
        placeholderTextColor={colors.inkMuted}
        style={[styles.field, error ? { borderColor: colors.danger } : null]}
        accessibilityLabel={label}
        {...props}
      />
      {error ? (
        <Text style={[type.caption, { color: colors.danger }]}>{error}</Text>
      ) : hint ? (
        <Text style={type.caption}>{hint}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  content: { gap: space(3), paddingBottom: space(8) },
  balance: {
    backgroundColor: colors.accent,
    borderRadius: radius.xl,
    padding: space(6),
    gap: space(1),
    ...shadow.card,
  },
  balanceLabel: { color: 'rgba(4,35,41,0.65)', fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 1 },
  balanceValue: { color: colors.accentInk, fontSize: 40, fontWeight: '700', fontFamily: serif },
  balanceUnit: { color: 'rgba(4,35,41,0.65)', fontSize: 12 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
  stat: { flexGrow: 1, gap: space(1), padding: space(3) },
  statValue: { fontSize: 20, fontWeight: '700', color: colors.ink },
  section: { ...type.title, marginTop: space(2) },
  field: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.sm,
    paddingHorizontal: space(3),
    paddingVertical: space(2.5),
    fontSize: 15,
    color: colors.ink,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: space(3) },
  rowValue: { fontSize: 15, fontWeight: '700', color: colors.ink },
});

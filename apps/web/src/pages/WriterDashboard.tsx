import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { PAYOUT } from '@qisso/shared';
import type {
  EarningsSummary,
  KycView,
  StorySummary,
  TdsSummary,
  WriterAdEarnings,
} from '@qisso/shared';
import { Alert, Button, EmptyState, Field, Spinner, Stat } from '../components/UI';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { usePrefs } from '../lib/prefs';
import { categoryLabel, coinRupees, languageLabel, relativeDate, useLabelLocale } from '../lib/format';

export function WriterDashboard() {
  const { t } = usePrefs();
  useLabelLocale();
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();

  const [stories, setStories] = useState<StorySummary[]>([]);
  const [earnings, setEarnings] = useState<EarningsSummary | null>(null);
  const [kyc, setKyc] = useState<KycView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [pan, setPan] = useState('');
  const [payout, setPayout] = useState({ coins: '', bankAccount: '', ifsc: '', accountHolderName: '' });
  const [payoutTouched, setPayoutTouched] = useState(false);
  const [payoutError, setPayoutError] = useState('');
  const [payoutBusy, setPayoutBusy] = useState(false);
  const [tds, setTds] = useState<TdsSummary | null>(null);
  const [adEarnings, setAdEarnings] = useState<WriterAdEarnings | null>(null);

  const isWriter = user?.role === 'WRITER' || user?.role === 'ADMIN';

  const load = useCallback(async () => {
    const [storyList, earningsSummary, kycState, tdsSummary, adSummary] = await Promise.all([
      api.myStories(),
      isWriter ? api.earnings() : Promise.resolve(null),
      isWriter ? api.kyc() : Promise.resolve(null),
      isWriter ? api.earningsTds().catch(() => null) : Promise.resolve(null),
      isWriter ? api.adEarnings().catch(() => null) : Promise.resolve(null),
    ]);
    setStories(storyList);
    setEarnings(earningsSummary);
    setKyc(kycState);
    setTds(tdsSummary);
    setAdEarnings(adSummary);
  }, [isWriter]);

  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }
    void load()
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setLoading(false));
  }, [user, load]);

  if (authLoading) return <Spinner />;
  if (!user) {
    return (
      <EmptyState
        title={t('writerSignIn')}
        hint={t('writerSignInHint')}
        action={
          <Link to="/login" className="btn-primary mt-2">
            {t('signIn')}
          </Link>
        }
      />
    );
  }
  if (error) return <Alert>{error}</Alert>;
  if (loading) return <Spinner />;

  async function submitKyc() {
    setNotice('');
    try {
      setKyc(await api.submitKyc(pan.trim().toUpperCase()));
      setPan('');
      setNotice(t('kycSaved'));
      await load();
    } catch (err) {
      setNotice(errorMessage(err));
    }
  }

  const minPayoutCoins = earnings?.minPayoutCoins ?? PAYOUT.minCoins;
  const availableCoins = earnings?.availableCoins ?? 0;
  const kycVerified = kyc?.status === 'VERIFIED';

  const payoutIssues: Partial<Record<keyof typeof payout, string>> = {};
  const coinsValue = Number(payout.coins);
  if (!payout.coins.trim()) payoutIssues.coins = t('wPayoutCoinsRequired');
  else if (!Number.isInteger(coinsValue)) payoutIssues.coins = t('wPayoutCoinsWhole');
  else if (coinsValue < minPayoutCoins) payoutIssues.coins = t('wPayoutCoinsMin', { min: minPayoutCoins });
  else if (coinsValue > availableCoins) payoutIssues.coins = t('wPayoutCoinsMax', { max: availableCoins });

  const account = payout.bankAccount.replace(/\s/g, '');
  if (!/^\d{9,18}$/.test(account)) payoutIssues.bankAccount = t('wPayoutAccountInvalid');
  if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(payout.ifsc.trim())) payoutIssues.ifsc = t('wPayoutIfscInvalid');
  if (payout.accountHolderName.trim().length < 2) payoutIssues.accountHolderName = t('wPayoutNameRequired');

  const payoutBlocked = Object.values(payoutIssues).some(Boolean);
  const payoutIssue = (field: keyof typeof payout) =>
    payoutTouched ? payoutIssues[field] : undefined;

  async function submitPayout() {
    setNotice('');
    setPayoutError('');
    setPayoutTouched(true);
    if (!kycVerified) {
      setPayoutError(t('wPayoutKycFirst'));
      return;
    }
    if (payoutBlocked) return;
    setPayoutBusy(true);
    try {
      const result = await api.requestPayout({
        coins: coinsValue,
        bankAccount: account,
        ifsc: payout.ifsc.trim().toUpperCase(),
        accountHolderName: payout.accountHolderName.trim(),
      });
      setNotice(t('payoutRequested', { amount: coinRupees(result.coins), status: result.status }));
      setPayout({ coins: '', bankAccount: '', ifsc: '', accountHolderName: '' });
      setPayoutTouched(false);
      await load();
    } catch (err) {
      setPayoutError(errorMessage(err));
    } finally {
      setPayoutBusy(false);
    }
  }

  const drafts = stories.filter((story) => story.status !== 'PUBLISHED');

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow">{t('writerDesk')}</p>
          <h1 className="mt-1 text-2xl font-semibold">{t('writerStories')}</h1>
        </div>
        <Button variant="accent" onClick={() => navigate('/write/new')}>
          {t('writeNewStory')}
        </Button>
      </div>

      {notice && <Alert tone="info">{notice}</Alert>}

      <section className="grid gap-3 sm:grid-cols-4">
        <Stat label={t('storiesStat')} value={stories.length} />
        <Stat label={t('published')} value={stories.length - drafts.length} />
        <Stat label={t('totalEarningsLabel')} value={coinRupees(earnings?.totalAuthorCoins ?? 0)} />
        <Stat label={t('withdrawableLabel')} value={coinRupees(earnings?.availableCoins ?? 0)} />
      </section>

      {stories.length === 0 ? (
        <EmptyState
          title={t('noWorks')}
          hint={t('writerEmptyHint')}
          action={
            <Button variant="accent" className="mt-2" onClick={() => navigate('/write/new')}>
              {t('startNow')}
            </Button>
          }
        />
      ) : (
        <ul className="card divide-y divide-ink-100 overflow-hidden">
          {stories.map((story) => (
            <li key={story.id} className="flex flex-wrap items-center gap-3 px-4 py-3.5">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium text-ink-900">{story.title}</p>
                <p className="text-xs text-ink-400">
                  {languageLabel(story.language)} · {story.categories.map(categoryLabel).join(' · ')} ·{' '}
                  {t('writerChapterCount', { count: story.chapterCount })} · {relativeDate(story.publishedAt)}
                </p>
              </div>
              <span
                className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${
                  story.status === 'PUBLISHED'
                    ? 'bg-leaf-400/20 text-leaf-600'
                    : 'bg-ink-100 text-ink-500'
                }`}
              >
                {story.status === 'PUBLISHED' ? t('published') : t('draft')}
              </span>
              <Link to={`/write/${story.id}`} className="btn-ghost text-xs">
                {t('editAction')}
              </Link>
              {story.status === 'PUBLISHED' && (
                <Link to={`/story/${story.slug}`} className="btn-quiet text-xs">
                  {t('viewAction')}
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}

      {!isWriter && (
        <div className="card px-5 py-4 text-sm text-ink-600">
          {t('firstStoryNote')}
        </div>
      )}

      {isWriter && (
        <section className="grid gap-4 lg:grid-cols-2">
          <div className="card space-y-4 p-5">
            <div>
              <h2 className="text-lg font-semibold">{t('earnings')}</h2>
              <p className="text-xs text-ink-400">
                {t('earningsSplit')}
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Stat label={t('statTotal')} value={earnings?.totalAuthorCoins ?? 0} />
              <Stat label={t('statAvailable')} value={earnings?.availableCoins ?? 0} />
              <Stat label={t('statPending')} value={earnings?.pendingPayoutCoins ?? 0} />
              <Stat label={t('statPaidOut')} value={earnings?.paidOutCoins ?? 0} />
            </div>
            <div className="space-y-1">
              {(earnings?.recent ?? []).slice(0, 5).map((row) => (
                <div key={row.id} className="flex justify-between text-xs text-ink-500">
                  <span>{row.source === 'UNLOCK' ? t('earningUnlock') : t('earningGift')}</span>
                  <span className="text-ink-800">{t('earningRowCoins', { count: row.authorCoins })}</span>
                </div>
              ))}
              {(earnings?.recent.length ?? 0) === 0 && (
                <p className="text-xs text-ink-400">{t('noEarningsYet')}</p>
              )}
            </div>
            {adEarnings && (
              <div className="rounded-xl border border-ink-100 bg-ink-50/60 px-3 py-2 text-[11px] text-ink-600">
                <p className="font-semibold text-ink-800">{t('adEarnings')}</p>
                <div className="mt-1 flex justify-between">
                  <span>{t('adImpressions')}</span>
                  <span className="text-ink-800">{adEarnings.impressions.toLocaleString('en-IN')}</span>
                </div>
                <div className="flex justify-between">
                  <span>{t('adRevenue')}</span>
                  <span className="text-ink-800">
                    ₹{Math.round(adEarnings.providerRevenuePaise / 100).toLocaleString('en-IN')}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>{t('adWriterShare', { percent: adEarnings.sharePercent })}</span>
                  <span className="text-ink-800">
                    ₹{Math.round(adEarnings.writerRevenuePaise / 100).toLocaleString('en-IN')}
                  </span>
                </div>
                <p className="mt-1 text-ink-400">{adEarnings.note}</p>
              </div>
            )}

            {tds && (
              <div className="rounded-xl border border-ink-100 bg-ink-50/60 px-3 py-2 text-[11px] text-ink-600">
                <p className="font-semibold text-ink-800">
                  {t('tdsHeading', { year: tds.financialYear, section: tds.section })}
                </p>
                <p className="mt-1">
                  {t('tdsNote', {
                    paid: coinRupees(tds.paidThisYearCoins),
                    threshold: tds.thresholdCoins.toLocaleString('en-IN'),
                    rate: Math.round(tds.rate * 100),
                  })}{' '}
                  {tds.panOnFile ? t('tdsPanOk') : t('tdsPanMissing')}
                </p>
              </div>
            )}
          </div>

        <div className="card space-y-4 p-5">
          <div>
            <h2 className="text-lg font-semibold">{t('kycAndPayout')}</h2>
            <p className="text-xs text-ink-400">
              {t('kycHint')}
            </p>
            <p className="mt-2 rounded-xl bg-gold-500/10 px-3 py-2 text-xs text-ink-700">
              {t('wPayoutRule', { min: earnings?.minPayoutCoins ?? 100 })} {t('payoutRuleExtra')}
            </p>
          </div>

          <div className="rounded-xl border border-ink-100 bg-ink-50/60 px-4 py-3 text-sm">
            {t('kycStatus')}:{' '}
            <span className="font-medium text-ink-900">
              {kyc?.status === 'VERIFIED'
                  ? t('kycVerified')
                  : kyc?.status === 'PENDING'
                    ? t('kycInReview')
                    : kyc?.status === 'REJECTED'
                      ? t('kycRejected')
                      : t('kycNotStarted')}
            </span>
            {kyc?.panLast4 && <span className="text-ink-400"> · PAN ••••{kyc.panLast4}</span>}
          </div>

          {kyc?.status !== 'VERIFIED' && (
            <div className="flex gap-2">
              <Field
                label="PAN"
                value={pan}
                onChange={(event) => setPan(event.target.value.toUpperCase())}
                placeholder="ABCDE1234F"
                maxLength={10}
              />
              <Button className="mt-6 shrink-0" onClick={submitKyc} disabled={pan.length !== 10}>
                {t('kycVerify')}
              </Button>
            </div>
          )}

          <div className="grid gap-2 sm:grid-cols-2">
            <Field
              label={t('payoutCoins')}
              type="number"
              min={minPayoutCoins}
              max={availableCoins}
              inputMode="numeric"
              value={payout.coins}
              error={payoutIssue('coins')}
              hint={t('wPayoutCoinsAvailable', { max: availableCoins })}
              onChange={(event) => setPayout({ ...payout, coins: event.target.value })}
              placeholder="200"
            />
            <Field
              label={t('bankAccountNumber')}
              inputMode="numeric"
              maxLength={18}
              value={payout.bankAccount}
              error={payoutIssue('bankAccount')}
              onChange={(event) => setPayout({ ...payout, bankAccount: event.target.value })}
              placeholder="123456789012"
            />
            <Field
              label="IFSC"
              maxLength={11}
              value={payout.ifsc}
              error={payoutIssue('ifsc')}
              onChange={(event) => setPayout({ ...payout, ifsc: event.target.value.toUpperCase() })}
              placeholder="HDFC0001234"
            />
            <Field
              label={t('accountHolderName')}
              value={payout.accountHolderName}
              error={payoutIssue('accountHolderName')}
              onChange={(event) => setPayout({ ...payout, accountHolderName: event.target.value })}
              placeholder={t('fullNamePlaceholder')}
            />
          </div>
          {payoutError && <Alert>{payoutError}</Alert>}
          <Button
            variant="accent"
            className="w-full"
            onClick={submitPayout}
            disabled={payoutBusy || !kycVerified}
          >
            {payoutBusy ? t('wPayoutSending') : t('requestPayout')}
          </Button>
          {!kycVerified && (
            <p className="text-center text-xs text-ink-400">{t('wPayoutKycFirst')}</p>
          )}
        </div>
      </section>
      )}
    </div>
  );
}

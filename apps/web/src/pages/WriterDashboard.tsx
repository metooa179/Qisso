import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { EarningsSummary, KycView, StorySummary, TdsSummary } from '@qisso/shared';
import { Alert, Button, EmptyState, Field, Spinner, Stat } from '../components/UI';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { categoryLabel, coinRupees, languageLabel, relativeDate } from '../lib/format';

export function WriterDashboard() {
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
  const [tds, setTds] = useState<TdsSummary | null>(null);

  const isWriter = user?.role === 'WRITER' || user?.role === 'ADMIN';

  const load = useCallback(async () => {
    const [storyList, earningsSummary, kycState, tdsSummary] = await Promise.all([
      api.myStories(),
      isWriter ? api.earnings() : Promise.resolve(null),
      isWriter ? api.kyc() : Promise.resolve(null),
      isWriter ? api.earningsTds().catch(() => null) : Promise.resolve(null),
    ]);
    setStories(storyList);
    setEarnings(earningsSummary);
    setKyc(kycState);
    setTds(tdsSummary);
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
        title="लिखने के लिए साइन इन करें"
        hint="साइन इन कर के आप कहानियाँ लिख सकते हैं और कमाई देख सकते हैं।"
        action={
          <Link to="/login" className="btn-primary mt-2">
            साइन इन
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
      setNotice('KYC जानकारी सुरक्षित रूप से सहेजी गई।');
      await load();
    } catch (err) {
      setNotice(errorMessage(err));
    }
  }

  async function submitPayout() {
    setNotice('');
    try {
      const result = await api.requestPayout({
        coins: Number(payout.coins),
        bankAccount: payout.bankAccount,
        ifsc: payout.ifsc.toUpperCase(),
        accountHolderName: payout.accountHolderName,
      });
      setNotice(`${coinRupees(result.coins)} की निकासी दर्ज हुई (${result.status}).`);
      setPayout({ coins: '', bankAccount: '', ifsc: '', accountHolderName: '' });
      await load();
    } catch (err) {
      setNotice(errorMessage(err));
    }
  }

  const drafts = stories.filter((story) => story.status !== 'PUBLISHED');

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow">लेखक डेस्क</p>
          <h1 className="mt-1 text-2xl font-semibold">आपकी कहानियाँ</h1>
        </div>
        <Button variant="accent" onClick={() => navigate('/write/new')}>
          नई कहानी लिखें
        </Button>
      </div>

      {notice && <Alert tone="info">{notice}</Alert>}

      <section className="grid gap-3 sm:grid-cols-4">
        <Stat label="कहानियाँ" value={stories.length} />
        <Stat label="प्रकाशित" value={stories.length - drafts.length} />
        <Stat label="कुल कमाई" value={coinRupees(earnings?.totalAuthorCoins ?? 0)} />
        <Stat label="निकाल सकते हैं" value={coinRupees(earnings?.availableCoins ?? 0)} />
      </section>

      {stories.length === 0 ? (
        <EmptyState
          title="अभी कोई कहानी नहीं"
          hint="पहला अध्याय लिखिए, फिर कहानी प्रकाशित कीजिए।"
          action={
            <Button variant="accent" className="mt-2" onClick={() => navigate('/write/new')}>
              शुरू करें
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
                  {languageLabel(story.language)} · {categoryLabel(story.category)} ·{' '}
                  {story.chapterCount} अध्याय · {relativeDate(story.publishedAt)}
                </p>
              </div>
              <span
                className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${
                  story.status === 'PUBLISHED'
                    ? 'bg-leaf-400/20 text-leaf-600'
                    : 'bg-ink-100 text-ink-500'
                }`}
              >
                {story.status === 'PUBLISHED' ? 'प्रकाशित' : 'ड्राफ़्ट'}
              </span>
              <Link to={`/write/${story.id}`} className="btn-ghost text-xs">
                संपादित करें
              </Link>
              {story.status === 'PUBLISHED' && (
                <Link to={`/story/${story.slug}`} className="btn-quiet text-xs">
                  देखें
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}

      {!isWriter && (
        <div className="card px-5 py-4 text-sm text-ink-600">
          पहली कहानी लिखते ही आप लेखक बन जाते हैं — उसके बाद कमाई और निकासी यहीं दिखेगी।
        </div>
      )}

      {isWriter && (
        <section className="grid gap-4 lg:grid-cols-2">
          <div className="card space-y-4 p-5">
            <div>
              <h2 className="text-lg font-semibold">कमाई</h2>
              <p className="text-xs text-ink-400">
                हर अनलॉक और भेंट का 70% लेखक को, 30% प्लेटफ़ॉर्म को।
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Stat label="कुल" value={earnings?.totalAuthorCoins ?? 0} />
              <Stat label="उपलब्ध" value={earnings?.availableCoins ?? 0} />
              <Stat label="लंबित निकासी" value={earnings?.pendingPayoutCoins ?? 0} />
              <Stat label="भुगतान हो चुका" value={earnings?.paidOutCoins ?? 0} />
            </div>
            <div className="space-y-1">
              {(earnings?.recent ?? []).slice(0, 5).map((row) => (
                <div key={row.id} className="flex justify-between text-xs text-ink-500">
                  <span>{row.source === 'UNLOCK' ? 'अध्याय अनलॉक' : 'पाठक की भेंट'}</span>
                  <span className="text-ink-800">+{row.authorCoins} कॉइन</span>
                </div>
              ))}
              {(earnings?.recent.length ?? 0) === 0 && (
                <p className="text-xs text-ink-400">अभी कोई कमाई नहीं।</p>
              )}
            </div>
            {tds && (
              <div className="rounded-xl border border-ink-100 bg-ink-50/60 px-3 py-2 text-[11px] text-ink-600">
                <p className="font-semibold text-ink-800">
                  TDS {tds.financialYear} · धारा {tds.section}
                </p>
                <p className="mt-1">
                  इस वित्त वर्ष अब तक {coinRupees(tds.paidThisYearCoins)} का भुगतान हुआ। ₹
                  {tds.thresholdCoins.toLocaleString('en-IN')} पार होने पर{' '}
                  {Math.round(tds.rate * 100)}% TDS कटेगा
                  {tds.panOnFile ? '।' : ' (PAN सत्यापित नहीं — दर दोगुनी)।'}
                </p>
              </div>
            )}
          </div>

        <div className="card space-y-4 p-5">
          <div>
            <h2 className="text-lg font-semibold">KYC और निकासी</h2>
            <p className="text-xs text-ink-400">
              निकासी के लिए PAN सत्यापन ज़रूरी है। PAN एन्क्रिप्ट होकर सुरक्षित रहता है।
            </p>
            <p className="mt-2 rounded-xl bg-gold-500/10 px-3 py-2 text-xs text-ink-700">
              ₹{earnings?.minPayoutCoins ?? 100} से ऊपर कमाई होने पर Qisso हर महीने की 30 तारीख़ को
              अपने आप निकासी कर देता है। नीचे बैंक जानकारी सहेजें, फिर 30 तारीख़ का इंतज़ार करें।
            </p>
          </div>

          <div className="rounded-xl border border-ink-100 bg-ink-50/60 px-4 py-3 text-sm">
            स्थिति:{' '}
            <span className="font-medium text-ink-900">
              {kyc?.status === 'VERIFIED'
                ? 'सत्यापित'
                : kyc?.status === 'PENDING'
                  ? 'जाँच में'
                  : kyc?.status === 'REJECTED'
                    ? 'अस्वीकृत'
                    : 'शुरू नहीं'}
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
                सत्यापित करें
              </Button>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <Field
              label="निकासी रकम (कॉइन)"
              type="number"
              value={payout.coins}
              onChange={(event) => setPayout({ ...payout, coins: event.target.value })}
              placeholder="200"
            />
            <Field
              label="खाता संख्या"
              value={payout.bankAccount}
              onChange={(event) => setPayout({ ...payout, bankAccount: event.target.value })}
              placeholder="123456789012"
            />
            <Field
              label="IFSC"
              value={payout.ifsc}
              onChange={(event) => setPayout({ ...payout, ifsc: event.target.value.toUpperCase() })}
              placeholder="HDFC0001234"
            />
            <Field
              label="खाताधारक"
              value={payout.accountHolderName}
              onChange={(event) => setPayout({ ...payout, accountHolderName: event.target.value })}
              placeholder="पूरा नाम"
            />
          </div>
          <Button variant="accent" className="w-full" onClick={submitPayout}>
            निकासी का अनुरोध करें
          </Button>
        </div>
      </section>
      )}
    </div>
  );
}

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ADMIN_ROLES, PAYOUT, canAdmin, type AdminCapability } from '@qisso/shared';
import { coinRupees } from '../lib/format';
import { Link } from 'react-router-dom';
import type {
  AdStats,
  AdminKycRow,
  AdminModerationRow,
  AdminOverview,
  AdminPaymentRow,
  AdminPayoutRow,
  AdminReportRow,
  AdminStoryRow,
  AdminUserRow,
} from '@qisso/shared';
import { Icon, type IconName } from '../components/Icon';
import { Alert, EmptyState, Spinner } from '../components/UI';
import { VerifiedBadge } from '../components/VerifiedBadge';
import {
  AuditPanel,
  BroadcastPanel,
  CommentsPanel,
  SettlementsPanel,
  SystemPanel,
  UserDrawer,
  WritersPanel,
} from '../components/AdminPanels';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { categoryLabel, compactNumber, languageLabel, relativeDate, rupees } from '../lib/format';

type Tab =
  | 'overview'
  | 'payments'
  | 'payouts'
  | 'settlements'
  | 'kyc'
  | 'moderation'
  | 'users'
  | 'stories'
  | 'reports'
  | 'comments'
  | 'writers'
  | 'broadcast'
  | 'audit'
  | 'ads'
  | 'system';

/** Every tab declares the capability it needs; the server enforces the same map. */
const TABS: Array<{ id: Tab; label: string; icon: IconName; capability: AdminCapability }> = [
  { id: 'overview', label: 'अवलोकन', icon: 'chart', capability: 'SUPPORT' },
  { id: 'payments', label: 'भुगतान', icon: 'coin', capability: 'FINANCE' },
  { id: 'payouts', label: 'पेआउट', icon: 'send', capability: 'FINANCE' },
  { id: 'settlements', label: 'सेटलमेंट', icon: 'calendar', capability: 'FINANCE' },
  { id: 'kyc', label: 'KYC', icon: 'shield', capability: 'FINANCE' },
  { id: 'moderation', label: 'समीक्षा', icon: 'eye', capability: 'CONTENT' },
  { id: 'users', label: 'उपयोगकर्ता', icon: 'users', capability: 'SUPPORT' },
  { id: 'stories', label: 'कहानियाँ', icon: 'book', capability: 'CONTENT' },
  { id: 'reports', label: 'रिपोर्ट', icon: 'alert', capability: 'MODERATION' },
  { id: 'comments', label: 'टिप्पणी/चैट', icon: 'help', capability: 'MODERATION' },
  { id: 'writers', label: 'लेखक', icon: 'pen', capability: 'FINANCE' },
  { id: 'broadcast', label: 'घोषणा', icon: 'bell', capability: 'CONTENT' },
  { id: 'audit', label: 'ऑडिट', icon: 'shield', capability: 'AUDIT' },
  { id: 'ads', label: 'विज्ञापन', icon: 'chart', capability: 'FINANCE' },
  { id: 'system', label: 'सिस्टम', icon: 'settings', capability: 'SYSTEM' },
];

const PLACEMENT_LABEL: Record<string, string> = {
  'list-banner': 'लिस्ट बैनर',
  'story-sidebar': 'स्टोरी साइडबार',
  'chapter-end': 'चैप्टर एंड',
  interstitial: 'इंटरस्टिशियल',
};

const PAYOUT_LABEL: Record<string, string> = {
  REQUESTED: 'नई रिक्वेस्ट',
  PROCESSING: 'प्रोसेसिंग',
  PAID: 'भुगतान हो गया',
  REJECTED: 'अस्वीकृत',
};

function Kpi({
  label,
  value,
  hint,
  tone = 'default',
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: 'default' | 'gold' | 'coral' | 'aqua';
}) {
  const valueTone =
    tone === 'gold'
      ? 'text-gold-400'
      : tone === 'coral'
        ? 'text-coral-400'
        : tone === 'aqua'
          ? 'text-saffron-600'
          : 'text-ink-900';
  return (
    <div className="stat-tile">
      <p className="text-[10px] uppercase tracking-[0.16em] text-ink-400">{label}</p>
      <p className={`mt-1.5 font-display text-2xl font-semibold ${valueTone}`}>{value}</p>
      {hint && <p className="mt-1 text-[11px] text-ink-500">{hint}</p>}
    </div>
  );
}

export function Admin() {
  const { user, loading } = useAuth();
  const [tab, setTab] = useState<Tab>('overview');
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [payments, setPayments] = useState<AdminPaymentRow[]>([]);
  const [payouts, setPayouts] = useState<AdminPayoutRow[]>([]);
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [stories, setStories] = useState<AdminStoryRow[]>([]);
  const [reports, setReports] = useState<AdminReportRow[]>([]);
  const [ads, setAds] = useState<AdStats | null>(null);
  const [kycQueue, setKycQueue] = useState<AdminKycRow[]>([]);
  const [moderationQueue, setModerationQueue] = useState<AdminModerationRow[]>([]);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [openUser, setOpenUser] = useState<string | null>(null);
  const [selectedStories, setSelectedStories] = useState<string[]>([]);

  const role = user?.role ?? '';
  const isStaff = (ADMIN_ROLES as readonly string[]).includes(role);
  const tabs = useMemo(
    () => TABS.filter((item) => canAdmin(role, item.capability)),
    [role],
  );

  const loadTab = useCallback(
    async (target: Tab) => {
      setError('');
      try {
        if (target === 'overview') setOverview(await api.adminOverview());
        if (target === 'payments') setPayments(await api.adminPayments());
        if (target === 'payouts') setPayouts(await api.adminPayouts());
        if (target === 'users') setUsers(await api.adminUsers({ q: query || undefined }));
        if (target === 'stories') setStories(await api.adminStories());
        if (target === 'reports') setReports(await api.adminReports());
        if (target === 'ads') setAds(await api.adminAds());
        if (target === 'kyc') setKycQueue(await api.adminKycQueue());
        if (target === 'moderation') setModerationQueue(await api.adminModerationQueue());
      } catch (err) {
        setError(errorMessage(err));
      }
    },
    [query],
  );

  useEffect(() => {
    if (!isStaff) return;
    // A role that lacks the current tab opens the first one it may use.
    if (!tabs.some((item) => item.id === tab)) {
      const first = tabs[0];
      if (first) setTab(first.id);
      return;
    }
    void loadTab(tab);
  }, [isStaff, tab, loadTab, tabs]);

  const chart = useMemo(() => {
    const series = overview?.series ?? [];
    return { series, max: Math.max(1, ...series.map((point) => point.paise)) };
  }, [overview]);

  const daily = useMemo(() => ads?.daily ?? [], [ads]);
  const dailyMax = useMemo(
    () => Math.max(1, ...daily.map((point) => point.impressions)),
    [daily],
  );

  if (loading) return <Spinner />;
  if (!isStaff) {
    return (
      <EmptyState
        title="यह पैनल सिर्फ़ स्टाफ़ के लिए है"
        hint="एडमिन, मॉडरेटर, फ़ाइनेंस या सपोर्ट अकाउंट से साइन इन करें।"
        action={
          <Link to="/" className="btn-ghost mt-2">
            होम पर लौटें
          </Link>
        }
      />
    );
  }

  async function act(action: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await action();
      await loadTab(tab);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  /**
   * Releases a payout. With a live rail the money moves; otherwise ops paste the
   * bank reference, which is the only proof the transfer actually happened.
   */
  async function releasePayout(id: string) {
    setBusy(true);
    setError('');
    try {
      const result = await api.adminPayPayout(id);
      if (result.needsManualUtr) {
        const utr = window.prompt('बैंक ट्रांसफ़र का UTR / संदर्भ संख्या डालें');
        if (utr && utr.trim().length >= 6) {
          await api.adminPayPayout(id, { utr: utr.trim() });
        }
      }
      await loadTab(tab);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function reviewStory(id: string, status: 'APPROVED' | 'REJECTED') {
    const note =
      status === 'REJECTED'
        ? (window.prompt('अस्वीकार का कारण (लेखक को दिखेगा)') ?? undefined)
        : undefined;
    await act(() => api.adminReviewStory(id, { status, note }));
  }

  return (
    <div className="admin-shell -mx-3 -mt-4 space-y-4 px-3 pb-6 pt-5 sm:-mx-5 sm:px-5">
      <header className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-[10px] uppercase tracking-[0.22em] text-gold-400">
            <Icon name="shield" size={12} /> Qisso कंट्रोल रूम
          </p>
          <h1 className="mt-1 font-display text-2xl font-semibold text-ink-900">एडमिन पैनल</h1>
          <p className="text-xs text-ink-500">
            प्लेटफ़ॉर्म राजस्व, लेखक भुगतान और मॉडरेशन एक जगह · {role}
          </p>
        </div>
        <button
          onClick={() => void act(async () => undefined)}
          disabled={busy}
          className="btn-ghost px-3 py-1.5 text-xs"
        >
          <Icon name="spark" size={13} /> रीफ़्रेश
        </button>
      </header>

      {error && <Alert>{error}</Alert>}

      <nav className="no-scrollbar -mx-3 flex gap-1.5 overflow-x-auto px-3">
        {tabs.map((item) => (
          <button
            key={item.id}
            onClick={() => setTab(item.id)}
            className={`flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold transition ${
              tab === item.id
                ? 'bg-gold-500 text-night-950'
                : 'border border-ink-300 text-ink-600 hover:text-ink-900'
            }`}
          >
            <Icon name={item.icon} size={13} />
            {item.label}
          </button>
        ))}
      </nav>

      {tab === 'overview' &&
        (!overview ? (
          <Spinner />
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <Kpi
                label="कुल राजस्व"
                value={rupees(overview.revenue.grossPaise)}
                hint={`${overview.revenue.ordersPaid} सफल ऑर्डर`}
                tone="gold"
              />
              <Kpi
                label="बिके कॉइन"
                value={compactNumber(overview.revenue.coinsSold)}
                hint={`खर्च ${compactNumber(overview.revenue.coinsSpent)}`}
                tone="aqua"
              />
              <Kpi
                label="उपयोगकर्ता"
                value={compactNumber(overview.users.total)}
                hint={`${overview.users.newThisWeek} नए · ${overview.users.writers} लेखक`}
              />
              <Kpi
                label="प्रकाशित कहानियाँ"
                value={compactNumber(overview.content.publishedStories)}
                hint={`${overview.content.chapters} भाग`}
              />
            </div>

            <section className="card p-4">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-semibold text-ink-900">14 दिन का राजस्व</h2>
                <span className="text-[11px] text-ink-500">₹ में · प्रतिदिन</span>
              </div>
              <div className="mt-4 flex h-32 items-end gap-1.5">
                {chart.series.map((point) => (
                  <div key={point.date} className="flex flex-1 flex-col items-center gap-1">
                    <div
                      className="w-full rounded-t bg-gradient-to-t from-gold-500/30 to-gold-500"
                      style={{ height: `${Math.max(4, (point.paise / chart.max) * 104)}px` }}
                      title={`${point.date}: ₹${point.paise / 100}`}
                    />
                    <span className="text-[8px] text-ink-500">{point.date.slice(8)}</span>
                  </div>
                ))}
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2 border-t border-ink-200 pt-3 text-center">
                <div>
                  <p className="text-sm font-semibold text-emerald-400">{overview.revenue.authorCoins}</p>
                  <p className="text-[10px] text-ink-500">लेखक हिस्सा (कॉइन)</p>
                </div>
                <div>
                  <p className="text-sm font-semibold text-saffron-600">
                    {overview.revenue.platformCoins}
                  </p>
                  <p className="text-[10px] text-ink-500">प्लेटफ़ॉर्म हिस्सा</p>
                </div>
                <div>
                  <p className="text-sm font-semibold text-coral-400">
                    {overview.moderation.openReports}
                  </p>
                  <p className="text-[10px] text-ink-500">खुली रिपोर्ट</p>
                </div>
              </div>
            </section>

            <div className="grid gap-2.5 sm:grid-cols-2">
              <button
                onClick={() => setTab('payouts')}
                className="card flex items-center gap-3 p-4 text-left"
              >
                <span className="grid h-9 w-9 place-items-center rounded-full bg-coral-500/15 text-coral-400">
                  <Icon name="send" size={16} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-ink-900">
                    {overview.payouts.pendingCount} पेआउट लंबित
                  </p>
                  <p className="text-[11px] text-ink-500">
                    {overview.payouts.pendingCoins} कॉइन · स्वीकृति बाक़ी
                  </p>
                </div>
                <Icon name="chevronRight" size={14} className="text-ink-500" />
              </button>
              <button
                onClick={() => setTab('reports')}
                className="card flex items-center gap-3 p-4 text-left"
              >
                <span className="grid h-9 w-9 place-items-center rounded-full bg-gold-500/15 text-gold-400">
                  <Icon name="alert" size={16} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-ink-900">
                    {overview.moderation.openReports} मॉडरेशन रिपोर्ट
                  </p>
                  <p className="text-[11px] text-ink-500">कॉपीराइट, दुरुपयोग, स्पैम</p>
                </div>
                <Icon name="chevronRight" size={14} className="text-ink-500" />
              </button>
            </div>

            <section className="card overflow-hidden">
              <h2 className="px-4 pt-4 font-display text-base font-semibold text-ink-900">
                सबसे ज़्यादा पढ़ी गई कहानियाँ
              </h2>
              <ul className="mt-2 divide-y divide-ink-200">
                {overview.topStories.map((story, position) => (
                  <li key={story.id} className="flex items-center gap-3 px-4 py-3">
                    <span className="font-display text-lg text-ink-400">{position + 1}</span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm text-ink-800">{story.title}</p>
                      <p className="text-[11px] text-ink-500">
                        {story.chapterCount} भाग · {compactNumber(story.likeCount)} लाइक
                      </p>
                    </div>
                    <span className="text-xs text-ink-600">{compactNumber(story.readCount)}</span>
                  </li>
                ))}
              </ul>
            </section>
          </>
        ))}

      {tab === 'payments' && (
        <section className="card overflow-hidden">
          <div className="flex items-center justify-between px-4 pt-4">
            <h2 className="font-display text-base font-semibold text-ink-900">भुगतान ऑर्डर</h2>
            <span className="text-[11px] text-ink-500">{payments.length} ऑर्डर</span>
          </div>
          <div className="mt-2 divide-y divide-ink-200">
            {payments.length === 0 && (
              <p className="px-4 py-8 text-center text-sm text-ink-500">कोई ऑर्डर नहीं।</p>
            )}
            {payments.map((order) => (
              <div key={order.id} className="flex items-center gap-3 px-4 py-3">
                <span
                  className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ${
                    order.status === 'PAID'
                      ? 'bg-emerald-500/15 text-emerald-400'
                      : order.status === 'FAILED'
                        ? 'bg-coral-500/15 text-coral-400'
                        : 'bg-ink-300 text-ink-600'
                  }`}
                >
                  <Icon name="coin" size={14} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-ink-800">
                    {order.user.displayName} · {order.coins} कॉइन
                  </p>
                  <p className="truncate text-[11px] text-ink-500">
                    {order.providerOrderId} · {relativeDate(order.createdAt)}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-sm font-semibold text-ink-900">{rupees(order.amountInPaise)}</p>
                  <p
                    className={`text-[10px] ${
                      order.status === 'PAID' ? 'text-emerald-400' : 'text-ink-500'
                    }`}
                  >
                    {order.status}
                  </p>
                  {order.status === 'PAID' && (
                    <button
                      onClick={() => {
                        const reason = window.prompt('रिफ़ंड का कारण (लॉग में दर्ज होगा)');
                        if (!reason || reason.trim().length < 3) return;
                        void act(async () => {
                          const result = await api.adminRefundPayment(order.id, reason.trim());
                          setError(
                            result.shortfallCoins > 0
                              ? `${result.coinsClawedBack} कॉइन वापस लिए; ${result.shortfallCoins} कॉइन पहले ही खर्च हो चुके थे।`
                              : '',
                          );
                        });
                      }}
                      disabled={busy}
                      className="mt-1 text-[10px] font-semibold text-coral-400"
                    >
                      रिफ़ंड
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {tab === 'payouts' && (
        <section className="card overflow-hidden">
          <div className="px-4 pt-4">
            <h2 className="font-display text-base font-semibold text-ink-900">लेखक पेआउट</h2>
            <p className="text-[11px] text-ink-500">स्वीकृति के बाद बैंक ट्रांसफ़र 3–5 कार्यदिवस में</p>
            <div className="mt-3 flex items-center gap-2 rounded-xl bg-ink-100 px-3 py-2">
              <p className="flex-1 text-[11px] text-ink-600">
                हर महीने की 30 तारीख़ को ₹{PAYOUT.minCoins} से ऊपर की कमाई अपने आप निकल जाती है।
                छूटी हुई तारीख़ के लिए यहाँ से दोबारा चलाएँ।
              </p>
              <button
                onClick={() => void act(() => api.adminRunSettlement())}
                disabled={busy}
                className="btn-ghost shrink-0 px-3 py-1.5 text-[11px]"
              >
                सेटलमेंट चलाएँ
              </button>
            </div>
          </div>
          <div className="mt-2 divide-y divide-ink-200">
            {payouts.length === 0 && (
              <p className="px-4 py-8 text-center text-sm text-ink-500">कोई पेआउट रिक्वेस्ट नहीं।</p>
            )}
            {payouts.map((payout) => (
              <div key={payout.id} className="px-4 py-3">
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm text-ink-800">{payout.author.displayName}</p>
                    <p className="truncate text-[11px] text-ink-500">
                      {payout.bankAccountMasked} · {payout.ifsc} · {relativeDate(payout.createdAt)}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-semibold text-gold-400">
                      {coinRupees(payout.netCoins)}
                    </p>
                    <p className="text-[10px] text-ink-500">
                      {coinRupees(payout.grossCoins)} में से TDS {coinRupees(payout.tdsCoins)}
                    </p>
                    <p className="text-[10px] text-ink-500">
                      {PAYOUT_LABEL[payout.status] ?? payout.status}
                      {payout.utr ? ` · ${payout.utr}` : ''}
                    </p>
                  </div>
                </div>
                {(payout.status === 'REQUESTED' || payout.status === 'PROCESSING') && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {payout.status === 'REQUESTED' && (
                      <button
                        onClick={() => void act(() => api.adminUpdatePayout(payout.id, 'PROCESSING'))}
                        disabled={busy}
                        className="btn-ghost px-3 py-1.5 text-[11px]"
                      >
                        प्रोसेसिंग
                      </button>
                    )}
                    <button
                      onClick={() => void releasePayout(payout.id)}
                      disabled={busy}
                      className="btn-primary px-3 py-1.5 text-[11px]"
                    >
                      भुगतान करें
                    </button>
                    <button
                      onClick={() => void act(() => api.adminUpdatePayout(payout.id, 'REJECTED'))}
                      disabled={busy}
                      className="btn-quiet px-3 py-1.5 text-[11px] text-coral-400"
                    >
                      अस्वीकार
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {tab === 'kyc' && (
        <section className="card overflow-hidden">
          <div className="px-4 pt-4">
            <h2 className="font-display text-base font-semibold text-ink-900">KYC समीक्षा</h2>
            <p className="text-[11px] text-ink-500">
              PAN का आख़िरी 4 अंक देखकर मैन्युअल सत्यापन करें। मंज़ूरी के बाद लेखक पेआउट माँग सकता है।
            </p>
          </div>
          <div className="mt-2 divide-y divide-ink-200">
            {kycQueue.length === 0 && (
              <p className="px-4 py-8 text-center text-sm text-ink-500">कोई KYC लंबित नहीं।</p>
            )}
            {kycQueue.map((row) => (
              <div key={row.id} className="px-4 py-3">
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm text-ink-800">{row.user.displayName}</p>
                    <p className="truncate text-[11px] text-ink-500">
                      {row.user.email} · PAN ••••{row.panLast4} · कोशिश {row.attempts}
                    </p>
                  </div>
                  <p className="text-[10px] text-ink-500">{relativeDate(row.createdAt)}</p>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    onClick={() =>
                      void act(() => api.adminReviewKyc(row.id, { status: 'VERIFIED' }))
                    }
                    disabled={busy}
                    className="btn-primary px-3 py-1.5 text-[11px]"
                  >
                    मंज़ूर करें
                  </button>
                  <button
                    onClick={() => {
                      const note = window.prompt('अस्वीकार का कारण') ?? undefined;
                      void act(() =>
                        api.adminReviewKyc(row.id, { status: 'REJECTED', note }),
                      );
                    }}
                    disabled={busy}
                    className="btn-quiet px-3 py-1.5 text-[11px] text-coral-400"
                  >
                    अस्वीकार
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {tab === 'moderation' && (
        <section className="card overflow-hidden">
          <div className="px-4 pt-4">
            <h2 className="font-display text-base font-semibold text-ink-900">प्रकाशन समीक्षा</h2>
            <p className="text-[11px] text-ink-500">
              मंज़ूरी के बाद कहानी सार्वजनिक होती है; अस्वीकार होने पर ड्राफ़्ट रहती है।
            </p>
          </div>
          <div className="mt-2 divide-y divide-ink-200">
            {moderationQueue.length === 0 && (
              <p className="px-4 py-8 text-center text-sm text-ink-500">कतार खाली है।</p>
            )}
            {moderationQueue.map((story) => (
              <div key={story.id} className="px-4 py-3">
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <Link to={`/story/${story.slug}`} className="truncate text-sm text-ink-800">
                      {story.title}
                    </Link>
                    <p className="truncate text-[11px] text-ink-500">
                      {story.author.displayName} · {languageLabel(story.language)} ·{' '}
                      {story.chapterCount} अध्याय
                    </p>
                  </div>
                  <p className="text-[10px] text-ink-500">{relativeDate(story.updatedAt)}</p>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    onClick={() => void reviewStory(story.id, 'APPROVED')}
                    disabled={busy}
                    className="btn-primary px-3 py-1.5 text-[11px]"
                  >
                    प्रकाशित करें
                  </button>
                  <button
                    onClick={() => void reviewStory(story.id, 'REJECTED')}
                    disabled={busy}
                    className="btn-quiet px-3 py-1.5 text-[11px] text-coral-400"
                  >
                    अस्वीकार
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {tab === 'users' && (
        <section className="space-y-3">
          <div className="flex items-center gap-2 rounded-full border border-ink-300 bg-ink-100 px-3 py-2">
            <Icon name="search" size={15} className="text-ink-500" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void loadTab('users');
              }}
              placeholder="नाम या ईमेल से खोजें"
              className="w-full bg-transparent text-sm text-ink-900 placeholder:text-ink-400 focus:outline-none"
            />
            <button
              onClick={() => void loadTab('users')}
              className="text-xs font-semibold text-saffron-600"
            >
              खोजें
            </button>
          </div>
          <div className="card divide-y divide-ink-200 overflow-hidden">
            {users.map((row) => (
              <div key={row.id} className="flex items-center gap-3 px-4 py-3">
                <button
                  onClick={() => setOpenUser(row.id)}
                  className="min-w-0 flex-1 text-left"
                  title="पूरा अकाउंट देखें"
                >
                  <p className="flex items-center gap-1 truncate text-sm text-ink-800">
                    {row.displayName}
                    {row.verified && <VerifiedBadge size={12} tier={(row.verifiedTier ?? 'SILVER') as 'SILVER' | 'GOLD' | 'DIAMOND'} />}
                    {row.banned && <span className="ml-1 text-[10px] text-coral-400">निलंबित</span>}
                  </p>
                  <p className="truncate text-[11px] text-ink-500">
                    {row.email} · {row.role} · {row.coins} कॉइन
                  </p>
                </button>
                <button
                  onClick={() => void act(() => api.verifyUser(row.id, !row.verified))}
                  disabled={busy}
                  title="ब्लू टिक दें या हटाएँ"
                  className={`rounded-full px-3 py-1.5 text-[11px] font-semibold ${
                    row.verified
                      ? 'bg-sky-500/15 text-sky-400'
                      : 'bg-ink-200 text-ink-500 hover:text-ink-800'
                  }`}
                >
                  {row.verified ? '✓ सत्यापित' : 'ब्लू टिक'}
                </button>
                <button
                  onClick={() => void act(() => api.adminUpdateUser(row.id, { banned: !row.banned }))}
                  disabled={busy}
                  className={`rounded-full px-3 py-1.5 text-[11px] font-semibold ${
                    row.banned ? 'bg-emerald-500/15 text-emerald-400' : 'bg-coral-500/15 text-coral-400'
                  }`}
                >
                  {row.banned ? 'चालू करें' : 'निलंबित करें'}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {tab === 'stories' && (
        <section className="space-y-3">
          {selectedStories.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-ink-300 bg-ink-100 px-3 py-2">
              <p className="flex-1 text-[11px] text-ink-600">{selectedStories.length} चुनी गईं</p>
              <button
                onClick={() =>
                  void act(async () => {
                    await api.adminBulkStories({ ids: selectedStories, status: 'PUBLISHED' });
                    setSelectedStories([]);
                  })
                }
                disabled={busy}
                className="btn-ghost px-3 py-1.5 text-[11px]"
              >
                प्रकाशित
              </button>
              <button
                onClick={() =>
                  void act(async () => {
                    await api.adminBulkStories({ ids: selectedStories, status: 'ARCHIVED' });
                    setSelectedStories([]);
                  })
                }
                disabled={busy}
                className="btn-quiet px-3 py-1.5 text-[11px] text-coral-400"
              >
                संग्रहित
              </button>
              <button
                onClick={() => setSelectedStories([])}
                className="text-[11px] text-ink-500"
              >
                हटाएँ
              </button>
            </div>
          )}
          <div className="card divide-y divide-ink-200 overflow-hidden">
          {stories.map((story) => (
            <div key={story.id} className="px-4 py-3">
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={selectedStories.includes(story.id)}
                  onChange={(event) =>
                    setSelectedStories((current) =>
                      event.target.checked
                        ? [...current, story.id]
                        : current.filter((item) => item !== story.id),
                    )
                  }
                  className="h-4 w-4 shrink-0 rounded border-ink-300"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-ink-800">{story.title}</p>
                  <p className="truncate text-[11px] text-ink-500">
                    {story.author.displayName} · {categoryLabel(story.category)} ·{' '}
                    {languageLabel(story.language)} · {compactNumber(story.readCount)} पाठ
                  </p>
                </div>
                <span
                  className={`rounded-full px-2.5 py-1 text-[10px] font-semibold ${
                    story.status === 'PUBLISHED'
                      ? 'bg-emerald-500/15 text-emerald-400'
                      : story.status === 'ARCHIVED'
                        ? 'bg-coral-500/15 text-coral-400'
                        : 'bg-ink-300 text-ink-600'
                  }`}
                >
                  {story.status}
                </span>
              </div>
              <div className="mt-2 flex gap-2">
                <Link to={`/story/${story.slug}`} className="btn-ghost px-3 py-1.5 text-[11px]">
                  देखें
                </Link>
                <button
                  onClick={() =>
                    void act(() =>
                      api.adminUpdateStory(
                        story.id,
                        story.status === 'PUBLISHED' ? 'ARCHIVED' : 'PUBLISHED',
                      ),
                    )
                  }
                  disabled={busy}
                  className="btn-quiet px-3 py-1.5 text-[11px]"
                >
                  {story.status === 'PUBLISHED' ? 'हटाएँ' : 'प्रकाशित करें'}
                </button>
                <button
                  onClick={() => {
                    const day = window.prompt('कब प्रकाशित करें? YYYY-MM-DD (ख़ाली = अभी)', '');
                    if (day === null) return;
                    const at = day.trim() ? new Date(`${day.trim()}T09:00:00`) : new Date();
                    if (Number.isNaN(at.getTime())) return;
                    void act(() => api.adminScheduleStory(story.id, { publishAt: at.toISOString() }));
                  }}
                  disabled={busy}
                  className="btn-quiet px-3 py-1.5 text-[11px]"
                >
                  शेड्यूल
                </button>
                <button
                  onClick={() => {
                    const rank = window.prompt('फ़ीचर्ड रैंक (1 = सबसे ऊपर, ख़ाली = हटाएँ)', '1');
                    if (rank === null) return;
                    void act(() =>
                      api.adminScheduleStory(story.id, {
                        featuredRank: rank.trim() ? Number(rank) : null,
                      }),
                    );
                  }}
                  disabled={busy}
                  className="btn-quiet px-3 py-1.5 text-[11px]"
                >
                  फ़ीचर्ड
                </button>
              </div>
            </div>
          ))}
          </div>
        </section>
      )}

      {tab === 'reports' && (
        <section className="card divide-y divide-ink-200 overflow-hidden">
          {reports.length === 0 && (
            <p className="px-4 py-8 text-center text-sm text-ink-500">कोई खुली रिपोर्ट नहीं 🎉</p>
          )}
          {reports.map((report) => (
            <div key={report.id} className="px-4 py-3">
              <p className="text-sm text-ink-800">
                {report.reason} · {report.targetType}
              </p>
              <p className="mt-0.5 text-[11px] text-ink-500">
                {report.reporter.displayName} · {relativeDate(report.createdAt)}
              </p>
              {report.targetPreview && (
                <div className="mt-1 rounded-lg bg-ink-100 px-2.5 py-1.5">
                  <p className="truncate text-[11px] font-semibold text-ink-700">
                    {report.targetPreview.kind} · {report.targetPreview.title}
                  </p>
                  {report.targetPreview.excerpt && (
                    <p className="line-clamp-2 text-[11px] text-ink-500">{report.targetPreview.excerpt}</p>
                  )}
                </div>
              )}
              {report.details && <p className="mt-1 text-xs text-ink-600">{report.details}</p>}
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  onClick={() => void act(() => api.adminResolveReport(report.id, 'DISMISS'))}
                  disabled={busy}
                  className="btn-quiet px-3 py-1.5 text-[11px]"
                >
                  ख़ारिज करें
                </button>
                <button
                  onClick={() => void act(() => api.adminResolveReport(report.id, 'HIDE_TARGET'))}
                  disabled={busy}
                  className="btn-ghost px-3 py-1.5 text-[11px]"
                >
                  सामग्री छिपाएँ
                </button>
                <button
                  onClick={() => void act(() => api.adminResolveReport(report.id, 'BAN_AUTHOR'))}
                  disabled={busy}
                  className="btn-primary px-3 py-1.5 text-[11px]"
                >
                  लेखक निलंबित करें
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      {tab === 'ads' && (
        <section className="space-y-3">
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <Kpi label="कुल इंप्रेशन" value={compactNumber(ads?.total ?? 0)} tone="aqua" />
            <Kpi label="14 दिन रीच" value={compactNumber(ads?.reach ?? 0)} hint="अलग पाठक" />
            {(ads?.byPlacement ?? []).slice(0, 3).map((row) => (
              <Kpi
                key={row.placement}
                label={PLACEMENT_LABEL[row.placement] ?? row.placement}
                value={compactNumber(row.impressions)}
              />
            ))}
          </div>

          <div className="card p-4">
            <h2 className="text-sm font-semibold text-ink-900">पिछले 14 दिन के इंप्रेशन</h2>
            <div className="mt-3 flex h-32 items-end gap-1.5">
              {daily.map((row) => (
                <div
                  key={row.day}
                  className="w-full flex-1 rounded-t bg-saffron-500/70"
                  style={{
                    height: `${(row.impressions / dailyMax) * 100}%`,
                    minHeight: row.impressions ? 3 : 0,
                  }}
                  title={`${row.day}: ${row.impressions}`}
                />
              ))}
            </div>
            <div className="mt-1 flex gap-1.5">
              {daily.map((row) => (
                <span key={row.day} className="flex-1 text-center text-[9px] text-ink-400">
                  {row.day.slice(8)}
                </span>
              ))}
            </div>
            <p className="mt-3 text-[11px] text-ink-500">
              AdSense क्लाइंट आईडी सेट करने पर यही स्लॉट असली विज्ञापन दिखाएँगे
              (VITE_ADSENSE_CLIENT).
            </p>
          </div>
        </section>
      )}

      {tab === 'audit' && <AuditPanel />}
      {tab === 'comments' && <CommentsPanel />}
      {tab === 'writers' && <WritersPanel />}
      {tab === 'settlements' && <SettlementsPanel />}
      {tab === 'broadcast' && <BroadcastPanel />}
      {tab === 'system' && <SystemPanel />}

      {openUser && (
        <UserDrawer
          id={openUser}
          role={role}
          onClose={() => setOpenUser(null)}
          onChanged={() => void loadTab('users')}
        />
      )}
    </div>
  );
}

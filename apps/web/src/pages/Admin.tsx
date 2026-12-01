import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  ADMIN_OVERVIEW_DAYS,
  ADMIN_ROLES,
  PAYMENT_ORDER_STATUS,
  PAYOUT,
  STORY_STATUS,
  canAdmin,
  revenueSplit,
  storyStatusLabel,
  type AdminCapability,
  type StringKey,
} from '@qisso/shared';
import { AdManagerPanel } from '../components/AdManagerPanel';
import { coinRupees } from '../lib/format';
import { Link } from 'react-router-dom';
import type {
  AdminKycRow,
  AdminModerationRow,
  AdminOverview,
  AdminOverviewHealth,
  AdminPaymentReport,
  AdminPaymentRow,
  AdminPayoutRow,
  AdminStoryRow,
  AdminUserRow,
  AdminUserStatus,
  RevenueSettingView,
} from '@qisso/shared';
import { Icon, type IconName } from '../components/Icon';
import { Alert, EmptyState, Spinner } from '../components/UI';
import { AnalyticsPanel } from '../components/AnalyticsPanel';
import { JobsPanel } from '../components/JobsPanel';
import { PushPanel } from '../components/PushPanel';
import { SecurityLogPanel } from '../components/SecurityLogPanel';
import { VerifiedBadge } from '../components/VerifiedBadge';
import {
  AuditPanel,
  BroadcastPanel,
  CallsPanel,
  GroupsPanel,
  CategoriesPanel,
  CommentsPanel,
  ReportsPanel,
  SettlementsPanel,
  LanguagesPanel,
  RecommendationsPanel,
  SearchPanel,
  RolesPanel,
  SystemPanel,
  UserDrawer,
  WritersPanel,
  WalletPanel,
} from '../components/AdminPanels';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { usePrefs } from '../lib/prefs';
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
  | 'groups'
  | 'calls'
  | 'comments'
  | 'writers'
  | 'wallet'
  | 'broadcast'
  | 'audit'
  | 'ads'
  | 'jobs'
  | 'push'
  | 'security'
  | 'system'
  | 'languages'
  | 'categories'
  | 'search'
  | 'recommendations'
  | 'analytics'
  | 'roles';

/** Every tab declares the capability it needs; the server enforces the same map. */
const TABS: Array<{ id: Tab; key: StringKey; icon: IconName; capability: AdminCapability }> = [
  { id: 'overview', key: 'tabOverview', icon: 'chart', capability: 'SUPPORT' },
  { id: 'analytics', key: 'tabAnalytics', icon: 'chart', capability: 'ANALYTICS' },
  { id: 'payments', key: 'tabPayments', icon: 'coin', capability: 'FINANCE' },
  { id: 'payouts', key: 'tabPayouts', icon: 'send', capability: 'FINANCE' },
  { id: 'settlements', key: 'tabSettlements', icon: 'calendar', capability: 'FINANCE' },
  { id: 'kyc', key: 'tabKyc', icon: 'shield', capability: 'FINANCE' },
  { id: 'moderation', key: 'tabModeration', icon: 'eye', capability: 'CONTENT' },
  { id: 'users', key: 'tabUsers', icon: 'users', capability: 'SUPPORT' },
  { id: 'stories', key: 'tabStories', icon: 'book', capability: 'CONTENT' },
  { id: 'categories', key: 'tabCategories', icon: 'book', capability: 'CONTENT' },
  { id: 'reports', key: 'tabReports', icon: 'alert', capability: 'MODERATION' },
  { id: 'groups', key: 'tabGroups', icon: 'users', capability: 'MODERATION' },
  { id: 'calls', key: 'tabCalls', icon: 'send', capability: 'MODERATION' },
  { id: 'comments', key: 'tabComments', icon: 'help', capability: 'MODERATION' },
  { id: 'writers', key: 'tabWriters', icon: 'pen', capability: 'FINANCE' },
  { id: 'wallet', key: 'tabWallet', icon: 'coin', capability: 'FINANCE' },
  { id: 'broadcast', key: 'tabBroadcast', icon: 'bell', capability: 'CONTENT' },
  { id: 'audit', key: 'tabAudit', icon: 'shield', capability: 'AUDIT' },
  { id: 'ads', key: 'tabAds', icon: 'chart', capability: 'FINANCE' },
  { id: 'jobs', key: 'tabJobs', icon: 'settings', capability: 'SYSTEM' },
  { id: 'push', key: 'tabPush', icon: 'settings', capability: 'SYSTEM' },
  { id: 'security', key: 'tabSecurity', icon: 'shield', capability: 'SYSTEM' },
  { id: 'system', key: 'tabSystem', icon: 'settings', capability: 'SYSTEM' },
  { id: 'languages', key: 'tabLanguages', icon: 'globe', capability: 'SYSTEM' },
  { id: 'search', key: 'tabSearch', icon: 'search', capability: 'CONTENT' },
  { id: 'recommendations', key: 'tabRecommendations', icon: 'spark', capability: 'CONTENT' },
  { id: 'roles', key: 'tabRoles', icon: 'shield', capability: 'ROLES' },
];

const PAYOUT_LABEL: Record<string, StringKey> = {
  REQUESTED: 'payoutStateRequested',
  PROCESSING: 'payoutStateProcessing',
  PAID: 'payoutStatePaid',
  REJECTED: 'payoutStateRejected',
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

const PAYMENT_STATUSES = PAYMENT_ORDER_STATUS;

/** Status colours for the content panel: live, paused, and out of the catalogue. */
const ADMIN_STATUS_TONE: Record<string, string> = {
  DRAFT: 'bg-ink-300 text-ink-600',
  ONGOING: 'bg-emerald-500/15 text-emerald-400',
  COMPLETED: 'bg-sky-500/15 text-sky-400',
  ON_HOLD: 'bg-amber-500/15 text-amber-400',
  DISCONTINUED: 'bg-ink-300 text-ink-500',
  UNDER_REVIEW: 'bg-saffron-500/15 text-saffron-600',
  REMOVED: 'bg-coral-500/15 text-coral-400',
};

/** PRD §32: the list is filterable by the status the row shows. */
const USER_STATUS_FILTERS: Array<{ id: string; label: StringKey }> = [
  { id: '', label: 'statusAll' },
  { id: 'ACTIVE', label: 'statusActive' },
  { id: 'SUSPENDED', label: 'statusSuspended' },
  { id: 'BANNED', label: 'statusBanned' },
  { id: 'DELETED', label: 'statusDeleted' },
];

const USER_STATUS_LABEL: Record<AdminUserStatus, StringKey> = {
  ACTIVE: 'statusActive',
  SUSPENDED: 'statusSuspended',
  BANNED: 'statusBanned',
  DELETED: 'statusDeleted',
};

const USER_STATUS_TONE: Record<AdminUserStatus, string> = {
  ACTIVE: 'bg-emerald-500/15 text-emerald-400',
  SUSPENDED: 'bg-amber-500/15 text-amber-400',
  BANNED: 'bg-coral-500/15 text-coral-400',
  DELETED: 'bg-ink-300 text-ink-500',
};

/** §56: the windows the reach block can be read over. */
const OVERVIEW_WINDOWS = [7, 30, 90] as const;

function OverviewGroup({
  title,
  hint,
  action,
  children,
}: {
  title: string;
  hint?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-display text-sm font-semibold text-ink-900">{title}</h2>
        {action ?? (hint && <span className="text-[10px] uppercase tracking-[0.14em] text-ink-400">{hint}</span>)}
      </div>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">{children}</div>
    </section>
  );
}

const HEALTH_TONE: Record<AdminOverviewHealth['status'], { card: string; dot: string; key: StringKey }> = {
  ok: { card: 'border-emerald-500/30 bg-emerald-500/5', dot: 'bg-emerald-500', key: 'ovHealthOk' },
  degraded: { card: 'border-amber-500/30 bg-amber-500/5', dot: 'bg-amber-500', key: 'ovHealthDegraded' },
  down: { card: 'border-coral-500/40 bg-coral-500/5', dot: 'bg-coral-500', key: 'ovHealthDown' },
};

/** §56: health is a card, not a number — the reasons matter more than the status. */
function OverviewHealthCard({
  health,
  onOpen,
}: {
  health: AdminOverviewHealth;
  onOpen: () => void;
}) {
  const { t } = usePrefs();
  const tone = HEALTH_TONE[health.status];
  const reasons: string[] = [];
  if (health.database === 'down') {
    reasons.push(t('ovHealthDatabase', { state: health.database }));
  }
  if (health.queue.pending > 0 || health.queue.failed > 0) {
    reasons.push(
      t('ovHealthQueue', {
        pending: health.queue.pending,
        failed: health.queue.failed,
      }),
    );
  }
  if (health.queue.oldestPendingMinutes !== null && health.queue.oldestPendingMinutes > 30) {
    reasons.push(t('ovHealthOldest', { minutes: health.queue.oldestPendingMinutes }));
  }
  if (health.criticalEvents > 0) {
    reasons.push(t('ovHealthCritical', { count: health.criticalEvents }));
  }

  return (
    <section className={`rounded-2xl border p-4 ${tone.card}`}>
      <div className="flex items-start gap-3">
        <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${tone.dot}`} />
        <div className="min-w-0 flex-1">
          <p className="font-display text-sm font-semibold text-ink-900">{t('ovHealth')}</p>
          <p className="text-xs text-ink-600">{t(tone.key)}</p>
          <p className="mt-1 text-[11px] text-ink-500">
            {reasons.length > 0 ? reasons.join(' · ') : t('ovHealthAllGood')}
          </p>
          <p className="mt-1 text-[10px] text-ink-400">
            {t('ovHealthChecked', {
              time: new Date(health.checkedAt).toLocaleTimeString(),
            })}
          </p>
        </div>
        <button onClick={onOpen} className="btn-ghost shrink-0 px-2 py-1 text-[11px]">
          <Icon name="settings" size={12} />
        </button>
      </div>
    </section>
  );
}

export function Admin() {
  const { t, locale } = usePrefs();
  const { user, loading } = useAuth();
  const [tab, setTab] = useState<Tab>('overview');
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [overviewDays, setOverviewDays] = useState<number>(ADMIN_OVERVIEW_DAYS.default);
  const [payments, setPayments] = useState<AdminPaymentRow[]>([]);
  const [payReport, setPayReport] = useState<AdminPaymentReport | null>(null);
  const [payNote, setPayNote] = useState('');
  const [payFilter, setPayFilter] = useState<{ status: string; provider: string; refund: string; q: string }>({
    status: '',
    provider: '',
    refund: '',
    q: '',
  });
  const [payouts, setPayouts] = useState<AdminPayoutRow[]>([]);
  const [revenue, setRevenue] = useState<RevenueSettingView | null>(null);
  const [revenueDraft, setRevenueDraft] = useState<Record<string, string>>({});
  const [revenueNote, setRevenueNote] = useState('');
  const [payoutNotes, setPayoutNotes] = useState<Record<string, string>>({});
  const [utrFor, setUtrFor] = useState<string | null>(null);
  const [utrDraft, setUtrDraft] = useState('');
  const [notice, setNotice] = useState('');
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [stories, setStories] = useState<AdminStoryRow[]>([]);
  const [kycQueue, setKycQueue] = useState<AdminKycRow[]>([]);
  const [moderationQueue, setModerationQueue] = useState<AdminModerationRow[]>([]);
  const [query, setQuery] = useState('');
  const [userStatus, setUserStatus] = useState('');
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
        if (target === 'overview') setOverview(await api.adminOverview(overviewDays));
        if (target === 'payments') {
          const [rows, report] = await Promise.all([
            api.adminPaymentQuery({
              ...(payFilter.status ? { status: payFilter.status } : {}),
              ...(payFilter.provider ? { provider: payFilter.provider } : {}),
              ...(payFilter.refund ? { refund: payFilter.refund } : {}),
              ...(payFilter.q ? { q: payFilter.q } : {}),
            }),
            api.adminPaymentReport({ days: 14 }),
          ]);
          setPayments(rows);
          setPayReport(report);
        }
        if (target === 'payouts') {
          const [rows, terms] = await Promise.all([
            api.adminPayouts(),
            api.adminRevenueSettings(),
          ]);
          setPayouts(rows);
          setRevenue(terms);
          setRevenueNote(terms.note ?? '');
          setRevenueDraft({
            premiumShareBps: String(terms.premiumShareBps / 100),
            giftShareBps: String(terms.giftShareBps / 100),
            adShareBps: String(terms.adShareBps / 100),
            gatewayFeeBps: String(terms.gatewayFeeBps / 100),
            holdDays: String(terms.holdDays),
            minPayoutCoins: String(terms.minPayoutCoins),
          });
        }
        if (target === 'users')
          setUsers(
            await api.adminUsers({
              q: query || undefined,
              status: userStatus || undefined,
            }),
          );
        if (target === 'stories') setStories(await api.adminStories());
        if (target === 'kyc') setKycQueue(await api.adminKycQueue());
        if (target === 'moderation') setModerationQueue(await api.adminModerationQueue());
      } catch (err) {
        setError(errorMessage(err));
      }
    },
    [query, payFilter, userStatus, overviewDays],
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

  if (loading) return <Spinner />;
  if (!isStaff) {
    return (
      <EmptyState
        title={t('adminStaffOnly')}
        hint={t('adminStaffOnlyHint')}
        action={
          <Link to="/" className="btn-ghost mt-2">
            {t('backHome')}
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

  /** The draft rates applied to a ₹100 chapter, so the effect is visible before saving. */
  function revenuePreview() {
    const bps = (value: string | undefined) => Math.round(Number(value || '0') * 100);
    return revenueSplit(100, {
      shareBps: bps(revenueDraft.premiumShareBps),
      gatewayFeeBps: bps(revenueDraft.gatewayFeeBps),
    });
  }

  /** Percent boxes are typed as percent and stored as basis points. */
  async function saveRevenue() {
    const toBps = (value: string) => Math.round(Number(value || '0') * 100);
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const updated = await api.adminUpdateRevenueSettings({
        premiumShareBps: toBps(revenueDraft.premiumShareBps ?? ''),
        giftShareBps: toBps(revenueDraft.giftShareBps ?? ''),
        adShareBps: toBps(revenueDraft.adShareBps ?? ''),
        gatewayFeeBps: toBps(revenueDraft.gatewayFeeBps ?? ''),
        holdDays: Math.round(Number(revenueDraft.holdDays || '0')),
        minPayoutCoins: Math.round(Number(revenueDraft.minPayoutCoins || '0')),
        ...(revenueNote.trim() ? { note: revenueNote.trim() } : {}),
      });
      setRevenue(updated);
      setNotice(t('admRevenueSaved'));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function approveEarnings() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await api.adminApproveEarnings({});
      setNotice(
        result.approved === 0
          ? t('admEarningsNothing')
          : t('admEarningsApproved', { count: result.approved, coins: result.coins }),
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  /** Approve, reject or park a payout, always with the note the writer will see. */
  async function decidePayout(id: string, status: 'PROCESSING' | 'PAID' | 'REJECTED') {
    const note = (payoutNotes[id] ?? '').trim();
    if (status === 'REJECTED' && !note) {
      setError(t('admPayoutNeedsNote'));
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api.adminUpdatePayout(id, status, note || undefined);
      setPayoutNotes((prev) => ({ ...prev, [id]: '' }));
      setNotice(t('admPayoutDecided'));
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
  async function releasePayout(id: string, utr?: string) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await api.adminPayPayout(id, utr ? { utr } : undefined);
      if (result.needsManualUtr) {
        setUtrFor(id);
        setUtrDraft('');
      } else {
        setUtrFor(null);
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
        ? (window.prompt(t('promptRejectNote')) ?? undefined)
        : undefined;
    await act(() => api.adminReviewStory(id, { status, note }));
  }

  return (
    <div className="admin-shell -mx-3 -mt-4 space-y-4 px-3 pb-6 pt-5 sm:-mx-5 sm:px-5">
      <header className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-[10px] uppercase tracking-[0.22em] text-gold-400">
            <Icon name="shield" size={12} /> {t('adminControlRoom')}
          </p>
          <h1 className="mt-1 font-display text-2xl font-semibold text-ink-900">{t('adminPanel')}</h1>
          <p className="text-xs text-ink-500">
            {t('adminPanelHint')} · {role}
          </p>
        </div>
        <button
          onClick={() => void act(async () => undefined)}
          disabled={busy}
          className="btn-ghost px-3 py-1.5 text-xs"
        >
          <Icon name="spark" size={13} /> {t('refresh')}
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
            {t(item.key)}
          </button>
        ))}
      </nav>

      {tab === 'overview' &&
        (!overview ? (
          <Spinner />
        ) : (
          <div className="space-y-4">
            <OverviewHealthCard health={overview.health} onOpen={() => setTab('jobs')} />

            <OverviewGroup
              title={t('ovGroupReach')}
              action={
                <div className="flex items-center gap-1">
                  {OVERVIEW_WINDOWS.map((days) => (
                    <button
                      key={days}
                      onClick={() => setOverviewDays(days)}
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold transition ${
                        overview.range.days === days
                          ? 'bg-gold-500 text-night-950'
                          : 'border border-ink-300 text-ink-500'
                      }`}
                    >
                      {days}
                    </button>
                  ))}
                </div>
              }
            >
              <Kpi
                label={t('ovUsers')}
                value={compactNumber(overview.users.total)}
                hint={t('ovUsersHint', {
                  readers: compactNumber(overview.users.readers),
                  writers: compactNumber(overview.users.writers),
                })}
              />
              <Kpi
                label={t('ovActive')}
                value={compactNumber(overview.users.activeMonth)}
                hint={t('ovActiveHint', { day: compactNumber(overview.users.activeDay) })}
                tone="aqua"
              />
              <Kpi
                label={t('ovNewWriters')}
                value={compactNumber(overview.users.newWriters)}
                hint={t('ovNewWritersHint', { count: overview.range.days })}
              />
            </OverviewGroup>

            <OverviewGroup title={t('ovGroupContent')} hint={t('ovLifetime')}>
              <Kpi
                label={t('ovStoriesPublished')}
                value={compactNumber(overview.content.publishedStories)}
                hint={t('ovStoriesHint', { stories: compactNumber(overview.content.stories) })}
              />
              <Kpi
                label={t('ovChaptersPublished')}
                value={compactNumber(overview.content.publishedChapters)}
                hint={t('ovChaptersHint', { count: compactNumber(overview.content.chapters) })}
              />
              <Kpi
                label={t('ovReads')}
                value={compactNumber(overview.content.totalReads)}
                hint={t('ovReadsHint')}
              />
            </OverviewGroup>

            <OverviewGroup title={t('ovGroupMoney')} hint={t('ovLifetime')}>
              <Kpi
                label={t('ovCoinSales')}
                value={rupees(overview.revenue.grossPaise)}
                hint={t('ovCoinSalesHint', {
                  count: compactNumber(overview.revenue.ordersPaid),
                  coins: compactNumber(overview.revenue.coinsSold),
                })}
                tone="gold"
              />
              <Kpi
                label={t('ovPremium')}
                value={compactNumber(overview.revenue.premiumCoins)}
                hint={t('ovPremiumHint', {
                  count: compactNumber(overview.revenue.premiumUnlocks),
                })}
              />
              <Kpi
                label={t('ovSubscriptions')}
                value={rupees(overview.revenue.subscriptionPaise)}
                hint={t('ovSubscriptionsHint', { count: compactNumber(overview.revenue.subscriptions) })}
              />
              <Kpi
                label={t('ovAds')}
                value={rupees(overview.revenue.adPaise)}
                hint={t('ovAdsHint', {
                  count: compactNumber(overview.revenue.adImpressions),
                })}
              />
              <Kpi
                label={t('ovWriterEarnings')}
                value={compactNumber(overview.revenue.authorCoins)}
                hint={t('ovWriterEarningsHint', {
                  platform: compactNumber(overview.revenue.platformCoins),
                })}
                tone="aqua"
              />
            </OverviewGroup>

            <OverviewGroup title={t('ovGroupOps')}>
              <button onClick={() => setTab('payouts')} className="text-left">
                <Kpi
                  label={t('ovPendingPayouts')}
                  value={compactNumber(overview.payouts.pendingCount)}
                  hint={t('ovPendingPayoutsHint', {
                    count: compactNumber(overview.payouts.pendingNetCoins),
                  })}
                  tone={overview.payouts.pendingCount > 0 ? 'coral' : 'default'}
                />
              </button>
              <button onClick={() => setTab('reports')} className="text-left">
                <Kpi
                  label={t('ovPendingReports')}
                  value={compactNumber(overview.moderation.openReports)}
                  hint={t('ovPendingReportsHint')}
                  tone={overview.moderation.openReports > 0 ? 'coral' : 'default'}
                />
              </button>
              <Kpi
                label={t('ovAiUsage')}
                value={compactNumber(overview.ai.translations)}
                hint={t('ovAiUsageHint', {
                  failed: compactNumber(overview.ai.failed),
                  rate: overview.ai.successRate,
                })}
              />
            </OverviewGroup>

            <section className="card p-4">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-semibold text-ink-900">{t('revenue14')}</h2>
                <span className="text-[11px] text-ink-500">{t('revenue14Unit')}</span>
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
                  <p className="text-[10px] text-ink-500">{t('shareAuthor')}</p>
                </div>
                <div>
                  <p className="text-sm font-semibold text-saffron-600">
                    {overview.revenue.platformCoins}
                  </p>
                  <p className="text-[10px] text-ink-500">{t('sharePlatform')}</p>
                </div>
                <div>
                  <p className="text-sm font-semibold text-coral-400">
                    {overview.moderation.openReports}
                  </p>
                  <p className="text-[10px] text-ink-500">{t('openReports')}</p>
                </div>
              </div>
            </section>

            <section className="card overflow-hidden">
              <h2 className="px-4 pt-4 font-display text-base font-semibold text-ink-900">
                {t('topStories')}
              </h2>
              <ul className="mt-2 divide-y divide-ink-200">
                {overview.topStories.map((story, position) => (
                  <li key={story.id} className="flex items-center gap-3 px-4 py-3">
                    <span className="font-display text-lg text-ink-400">{position + 1}</span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm text-ink-800">{story.title}</p>
                      <p className="text-[11px] text-ink-500">
                        {t('partsLikes', { parts: story.chapterCount, likes: compactNumber(story.likeCount) })}
                      </p>
                    </div>
                    <span className="text-xs text-ink-600">{compactNumber(story.readCount)}</span>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        ))}

      {tab === 'payments' && (
        <div className="space-y-4">
          {payReport && (
            <section className="card p-4">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-semibold text-ink-900">
                  {t('admPayReport')}
                </h2>
                <span className="text-[11px] text-ink-500">{t('admPayRange', { days: 14 })}</span>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
                <Kpi label={t('admPayCollected')} value={rupees(payReport.collectedPaise)} />
                <Kpi label={t('admPayRefunded')} value={rupees(payReport.refundedPaise)} />
                <Kpi label={t('admPayNet')} value={rupees(payReport.netPaise)} tone="gold" />
                <Kpi
                  label={t('admPayFailureRate')}
                  value={`${Math.round(payReport.failureRate * 100)}%`}
                  tone="coral"
                />
                <Kpi
                  label={t('admPayOpenRefunds')}
                  value={String(payReport.openRefundRequests)}
                  tone="aqua"
                />
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div>
                  <p className="text-[10px] uppercase tracking-[0.16em] text-ink-400">
                    {t('admPayByProvider')}
                  </p>
                  {payReport.byProvider.length === 0 && (
                    <p className="mt-1 text-[11px] text-ink-500">{t('admPayEmpty')}</p>
                  )}
                  {payReport.byProvider.map((row) => (
                    <p key={row.provider} className="mt-1 flex justify-between text-[11px] text-ink-600">
                      <span className="font-mono">{row.provider}</span>
                      <span>
                        {rupees(row.collectedPaise)} · {row.count}
                      </span>
                    </p>
                  ))}
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-[0.16em] text-ink-400">
                    {t('admPayByMethod')}
                  </p>
                  {payReport.byMethod.map((row) => (
                    <p key={row.method} className="mt-1 flex justify-between text-[11px] text-ink-600">
                      <span>{row.method}</span>
                      <span>
                        {rupees(row.collectedPaise)} · {row.count}
                      </span>
                    </p>
                  ))}
                </div>
              </div>

              {payReport.byDay.length > 0 && (
                <div className="mt-3">
                  <p className="text-[10px] uppercase tracking-[0.16em] text-ink-400">
                    {t('admPayByDay')}
                  </p>
                  <div className="mt-2 flex h-16 items-end gap-1">
                    {payReport.byDay.map((day) => (
                      <div
                        key={day.day}
                        className="flex-1 rounded-t bg-gradient-to-t from-emerald-500/30 to-emerald-500"
                        style={{
                          height: `${Math.max(
                            3,
                            (day.collectedPaise /
                              Math.max(1, ...payReport.byDay.map((item) => item.collectedPaise))) *
                              56,
                          )}px`,
                        }}
                        title={`${day.day}: ${rupees(day.collectedPaise)}`}
                      />
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}

          <section className="card overflow-hidden">
            <div className="flex items-center justify-between px-4 pt-4">
              <h2 className="font-display text-base font-semibold text-ink-900">
                {t('admPayQueue')}
              </h2>
              <span className="text-[11px] text-ink-500">{payReport?.openRefundRequests ?? 0}</span>
            </div>
            <div className="px-4 pt-2">
              <input
                value={payNote}
                onChange={(event) => setPayNote(event.target.value)}
                placeholder={t('admPayDecisionNote')}
                className="field w-full py-1 text-[11px]"
              />
            </div>
            <div className="divide-y divide-ink-200">
              {payments.filter((order) => order.refundRequestStatus === 'REQUESTED').length === 0 && (
                <p className="px-4 py-6 text-center text-sm text-ink-500">{t('admPayQueueEmpty')}</p>
              )}
              {payments
                .filter((order) => order.refundRequestStatus === 'REQUESTED')
                .map((order) => (
                  <div key={`req-${order.id}`} className="px-4 py-3">
                    <p className="text-sm text-ink-800">
                      {order.user.displayName} · {rupees(order.amountInPaise)} ·{' '}
                      {t('coinCount', { count: order.coins })}
                    </p>
                    <p className="mt-0.5 text-[11px] text-ink-600">{order.refundRequestReason}</p>
                    <p className="text-[10px] text-ink-500">
                      {order.user.email} · {relativeDate(order.createdAt)}
                    </p>
                    <div className="mt-2 flex gap-2">
                      <button
                        disabled={busy}
                        onClick={() => {
                          void act(async () => {
                            const result = await api.adminRefundRequestDecide(
                              order.id,
                              'approve',
                              payNote.trim() || undefined,
                            );
                            setError(
                              t('admPayApproved', { coins: result.coinsClawedBack ?? 0 }),
                            );
                          });
                        }}
                        className="btn-primary px-3 py-1 text-[11px]"
                      >
                        {t('admPayApprove')}
                      </button>
                      <button
                        disabled={busy}
                        onClick={() => {
                          void act(async () => {
                            await api.adminRefundRequestDecide(
                              order.id,
                              'reject',
                              payNote.trim() || undefined,
                            );
                            setError(t('admPayRejected'));
                          });
                        }}
                        className="btn-ghost px-3 py-1 text-[11px]"
                      >
                        {t('admPayReject')}
                      </button>
                    </div>
                  </div>
                ))}
            </div>
          </section>

          <section className="card overflow-hidden">
            <div className="flex items-center justify-between px-4 pt-4">
              <h2 className="font-display text-base font-semibold text-ink-900">
                {t('paymentOrders')}
              </h2>
              <span className="text-[11px] text-ink-500">
                {t('ordersCount', { count: payments.length })}
              </span>
            </div>

            <div className="mt-3 flex flex-wrap gap-2 px-4">
              <select
                value={payFilter.status}
                onChange={(event) =>
                  setPayFilter((prev) => ({ ...prev, status: event.target.value }))
                }
                className="field w-auto py-1 text-[11px]"
                aria-label={t('admPayFilterStatus')}
              >
                <option value="">{t('admPayFilterStatus')}</option>
                {PAYMENT_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {status}
                  </option>
                ))}
              </select>
              <select
                value={payFilter.provider}
                onChange={(event) =>
                  setPayFilter((prev) => ({ ...prev, provider: event.target.value }))
                }
                className="field w-auto py-1 text-[11px]"
                aria-label={t('pmProvider')}
              >
                <option value="">{t('pmProvider')}</option>
                {['razorpay', 'stripe', 'paddle', 'store'].map((provider) => (
                  <option key={provider} value={provider}>
                    {provider}
                  </option>
                ))}
              </select>
              <button
                onClick={() =>
                  setPayFilter((prev) => ({
                    ...prev,
                    refund: prev.refund === 'REQUESTED' ? '' : 'REQUESTED',
                  }))
                }
                className={`chip ${payFilter.refund === 'REQUESTED' ? 'chip-active' : ''}`}
              >
                {t('admPayRefundRequested')}
              </button>
              <input
                value={payFilter.q}
                onChange={(event) => setPayFilter((prev) => ({ ...prev, q: event.target.value }))}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void loadTab('payments');
                }}
                placeholder={t('admPaySearch')}
                className="field w-48 py-1 text-[11px]"
              />
              <button
                onClick={() => void loadTab('payments')}
                disabled={busy}
                className="btn-ghost px-3 py-1 text-[11px]"
              >
                {t('admPayApply')}
              </button>
            </div>

            <div className="mt-2 divide-y divide-ink-200">
              {payments.length === 0 && (
                <p className="px-4 py-8 text-center text-sm text-ink-500">{t('admPayEmpty')}</p>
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
                      {order.user.displayName} · {t('coinCount', { count: order.coins })}
                    </p>
                    <p className="truncate text-[11px] text-ink-500">
                      {order.provider}
                      {order.method ? ` · ${order.method}` : ''} · {order.country} ·{' '}
                      {relativeDate(order.createdAt)}
                    </p>
                    {order.status === 'FAILED' && order.failureReason && (
                      <p className="truncate text-[11px] text-coral-400">
                        {t('admPayFailedReason', { reason: order.failureReason })}
                      </p>
                    )}
                    {order.refundRequestStatus !== 'NONE' && (
                      <p className="text-[10px] text-amber-400">
                        {t('admPayRefundRequested')}: {order.refundRequestStatus}
                      </p>
                    )}
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-semibold text-ink-900">
                      {rupees(order.amountInPaise)}
                    </p>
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
                          const reason = window.prompt(t('promptRefundReason'));
                          if (!reason || reason.trim().length < 3) return;
                          void act(async () => {
                            const result = await api.adminRefundPayment(order.id, reason.trim());
                            setError(
                              result.shortfallCoins > 0
                                ? t('refundClawback', {
                                    back: result.coinsClawedBack,
                                    short: result.shortfallCoins,
                                  })
                                : '',
                            );
                          });
                        }}
                        disabled={busy}
                        className="mt-1 text-[10px] font-semibold text-coral-400"
                      >
                        {t('refund')}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {tab === 'payouts' && (
        <div className="space-y-4">
          <section className="card p-4">
            <h2 className="font-display text-base font-semibold text-ink-900">
              {t('admRevenueTitle')}
            </h2>
            <p className="text-[11px] text-ink-500">{t('admRevenueSub')}</p>

            {revenue && (
              <div className="mt-3 grid gap-2 sm:grid-cols-3">
                {(
                  [
                    ['premiumShareBps', 'admRevenuePremium'],
                    ['giftShareBps', 'admRevenueGift'],
                    ['adShareBps', 'admRevenueAd'],
                    ['gatewayFeeBps', 'admRevenueGateway'],
                    ['holdDays', 'admRevenueHold'],
                    ['minPayoutCoins', 'admRevenueMinPayout'],
                  ] as const
                ).map(([field, label]) => (
                  <label key={field} className="block">
                    <span className="text-[11px] text-ink-600">{t(label)}</span>
                    <input
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step={field.endsWith('Bps') ? '0.01' : '1'}
                      value={revenueDraft[field] ?? ''}
                      onChange={(event) =>
                        setRevenueDraft((prev) => ({ ...prev, [field]: event.target.value }))
                      }
                      className="input mt-1 w-full"
                    />
                  </label>
                ))}
              </div>
            )}

            <label className="mt-2 block">
              <span className="text-[11px] text-ink-600">{t('admRevenueNote')}</span>
              <input
                value={revenueNote}
                maxLength={500}
                onChange={(event) => setRevenueNote(event.target.value)}
                className="input mt-1 w-full"
              />
            </label>

            {revenue && (
              <p className="mt-2 rounded-xl bg-ink-100 px-3 py-2 text-[11px] text-ink-600">
                {t('admRevenuePreview', {
                  gross: revenuePreview().grossCoins,
                  writer: revenuePreview().authorCoins,
                  platform: revenuePreview().platformCoins,
                  fee: revenuePreview().gatewayFeeCoins,
                })}
                <span className="block text-ink-400">{t('admRevenueExampleNote')}</span>
              </p>
            )}

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                onClick={() => void saveRevenue()}
                disabled={busy}
                className="btn-primary px-3 py-1.5 text-[11px]"
              >
                {t('admRevenueSave')}
              </button>
              <button
                onClick={() => void approveEarnings()}
                disabled={busy}
                className="btn-ghost px-3 py-1.5 text-[11px]"
              >
                {t('admApproveEarnings', { days: revenue?.holdDays ?? 0 })}
              </button>
              <span className="text-[10px] text-ink-400">{t('admPayoutAudit')}</span>
            </div>
            {notice && <p className="mt-2 text-[11px] text-emerald-600">{notice}</p>}
          </section>

          <section className="card overflow-hidden">
            <div className="px-4 pt-4">
              <h2 className="font-display text-base font-semibold text-ink-900">
                {t('authorPayouts')}
              </h2>
              <p className="text-[11px] text-ink-500">{t('payoutsTransferNote')}</p>
              <div className="mt-3 flex items-center gap-2 rounded-xl bg-ink-100 px-3 py-2">
                <p className="flex-1 text-[11px] text-ink-600">
                  {t('settlementNote', { min: revenue?.minPayoutCoins ?? PAYOUT.minCoins })}
                </p>
                <button
                  onClick={() => void act(() => api.adminRunSettlement())}
                  disabled={busy}
                  className="btn-ghost shrink-0 px-3 py-1.5 text-[11px]"
                >
                  {t('runSettlement')}
                </button>
              </div>
            </div>
            <div className="mt-2 divide-y divide-ink-200">
              {payouts.length === 0 && (
                <p className="px-4 py-8 text-center text-sm text-ink-500">{t('noPayouts')}</p>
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
                        {t('payoutTdsLine', { gross: coinRupees(payout.grossCoins), tds: coinRupees(payout.tdsCoins) })}
                      </p>
                      <p className="text-[10px] text-ink-500">
                        {PAYOUT_LABEL[payout.status] ? t(PAYOUT_LABEL[payout.status]!) : payout.status}
                        {payout.utr ? ` · ${payout.utr}` : ''}
                      </p>
                    </div>
                  </div>

                  {(payout.status === 'REQUESTED' || payout.status === 'PROCESSING') && (
                    <div className="mt-2 space-y-2">
                      <input
                        value={payoutNotes[payout.id] ?? ''}
                        maxLength={500}
                        placeholder={t('admPayoutNotePlaceholder')}
                        onChange={(event) =>
                          setPayoutNotes((prev) => ({ ...prev, [payout.id]: event.target.value }))
                        }
                        className="input w-full text-[11px]"
                        aria-label={t('admPayoutNote')}
                      />
                      <div className="flex flex-wrap gap-2">
                        {payout.status === 'REQUESTED' && (
                          <button
                            onClick={() => void decidePayout(payout.id, 'PROCESSING')}
                            disabled={busy}
                            className="btn-ghost px-3 py-1.5 text-[11px]"
                          >
                            {t('markProcessing')}
                          </button>
                        )}
                        <button
                          onClick={() => void releasePayout(payout.id)}
                          disabled={busy}
                          className="btn-primary px-3 py-1.5 text-[11px]"
                        >
                          {t('releasePayment')}
                        </button>
                        <button
                          onClick={() => void decidePayout(payout.id, 'REJECTED')}
                          disabled={busy}
                          className="btn-quiet px-3 py-1.5 text-[11px] text-coral-400"
                        >
                          {t('rejectAction')}
                        </button>
                      </div>
                      {utrFor === payout.id && (
                        <div className="flex items-center gap-2">
                          <input
                            value={utrDraft}
                            maxLength={40}
                            placeholder={t('promptUtr')}
                            onChange={(event) => setUtrDraft(event.target.value)}
                            className="input flex-1 text-[11px]"
                          />
                          <button
                            onClick={() => void releasePayout(payout.id, utrDraft.trim())}
                            disabled={busy || utrDraft.trim().length < 6}
                            className="btn-primary px-3 py-1.5 text-[11px]"
                          >
                            {t('releasePayment')}
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {tab === 'kyc' && (
        <section className="card overflow-hidden">
          <div className="px-4 pt-4">
            <h2 className="font-display text-base font-semibold text-ink-900">{t('kycReview')}</h2>
            <p className="text-[11px] text-ink-500">
              {t('kycReviewHint')}
            </p>
          </div>
          <div className="mt-2 divide-y divide-ink-200">
            {kycQueue.length === 0 && (
              <p className="px-4 py-8 text-center text-sm text-ink-500">{t('noKycPending')}</p>
            )}
            {kycQueue.map((row) => (
              <div key={row.id} className="px-4 py-3">
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm text-ink-800">{row.user.displayName}</p>
                    <p className="truncate text-[11px] text-ink-500">
                      {row.user.email} · PAN ••••{row.panLast4} · {t('kycAttempts', { count: row.attempts })}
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
                    {t('approveAction')}
                  </button>
                  <button
                    onClick={() => {
                      const note = window.prompt(t('promptRejectReason')) ?? undefined;
                      void act(() =>
                        api.adminReviewKyc(row.id, { status: 'REJECTED', note }),
                      );
                    }}
                    disabled={busy}
                    className="btn-quiet px-3 py-1.5 text-[11px] text-coral-400"
                  >
                    {t('rejectAction')}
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
            <h2 className="font-display text-base font-semibold text-ink-900">{t('publishingReview')}</h2>
            <p className="text-[11px] text-ink-500">
              {t('publishingReviewHint')}
            </p>
          </div>
          <div className="mt-2 divide-y divide-ink-200">
            {moderationQueue.length === 0 && (
              <p className="px-4 py-8 text-center text-sm text-ink-500">{t('queueEmpty')}</p>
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
                      {t('writerChapterCount', { count: story.chapterCount })}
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
                    {t('publishNow')}
                  </button>
                  <button
                    onClick={() => void reviewStory(story.id, 'REJECTED')}
                    disabled={busy}
                    className="btn-quiet px-3 py-1.5 text-[11px] text-coral-400"
                  >
                    {t('rejectAction')}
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
              placeholder={t('searchByNameOrEmail')}
              className="w-full bg-transparent text-sm text-ink-900 placeholder:text-ink-400 focus:outline-none"
            />
            <button
              onClick={() => void loadTab('users')}
              className="text-xs font-semibold text-saffron-600"
            >
              {t('searchAction')}
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {USER_STATUS_FILTERS.map((item) => (
              <button
                key={item.id || 'all'}
                onClick={() => {
                  setUserStatus(item.id);
                  void (async () => {
                    setUsers(
                      await api.adminUsers({
                        q: query || undefined,
                        status: item.id || undefined,
                      }),
                    );
                  })().catch((err) => setError(errorMessage(err)));
                }}
                aria-pressed={userStatus === item.id}
                className={`rounded-full px-3 py-1 text-[11px] font-semibold ${
                  userStatus === item.id
                    ? 'bg-saffron-500/20 text-saffron-600'
                    : 'bg-ink-200 text-ink-500 hover:text-ink-800'
                }`}
              >
                {t(item.label)}
              </button>
            ))}
          </div>
          <div className="card divide-y divide-ink-200 overflow-hidden">
            {users.map((row) => (
              <div key={row.id} className="flex items-center gap-3 px-4 py-3">
                <button
                  onClick={() => setOpenUser(row.id)}
                  className="min-w-0 flex-1 text-left"
                  title={t('openFullAccount')}
                >
                  <p className="flex items-center gap-1 truncate text-sm text-ink-800">
                    {row.displayName}
                    {row.verified && <VerifiedBadge size={12} tier={(row.verifiedTier ?? 'SILVER') as 'SILVER' | 'GOLD' | 'DIAMOND'} />}
                    {row.status !== 'ACTIVE' && (
                      <span
                        className={`ml-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${USER_STATUS_TONE[row.status]}`}
                      >
                        {t(USER_STATUS_LABEL[row.status])}
                      </span>
                    )}
                  </p>
                  <p className="truncate text-[11px] text-ink-500">
                    {row.email} · {row.role} · {t('coinCount', { count: row.coins })}
                  </p>
                </button>
                <button
                  onClick={() => void act(() => api.verifyUser(row.id, !row.verified))}
                  disabled={busy}
                  title={t('verifyToggleHint')}
                  className={`rounded-full px-3 py-1.5 text-[11px] font-semibold ${
                    row.verified
                      ? 'bg-sky-500/15 text-sky-400'
                      : 'bg-ink-200 text-ink-500 hover:text-ink-800'
                  }`}
                >
                  {row.verified ? t('tickVerified') : t('giveTick')}
                </button>
                <button
                  onClick={() =>
                    void act(() =>
                      row.banned
                        ? api.unbanUser(row.id)
                        : api.suspendUser(row.id, { reason: t('defaultBanReason'), days: 7 }),
                    )
                  }
                  disabled={busy}
                  className={`rounded-full px-3 py-1.5 text-[11px] font-semibold ${
                    row.banned ? 'bg-emerald-500/15 text-emerald-400' : 'bg-coral-500/15 text-coral-400'
                  }`}
                >
                  {row.banned ? t('reinstate') : t('suspendAction')}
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
              <p className="flex-1 text-[11px] text-ink-600">{t('selectedCount', { count: selectedStories.length })}</p>
              <button
                onClick={() =>
                  void act(async () => {
                    await api.adminBulkStories({ ids: selectedStories, status: 'ONGOING' });
                    setSelectedStories([]);
                  })
                }
                disabled={busy}
                className="btn-ghost px-3 py-1.5 text-[11px]"
              >
                {t('publishNow')}
              </button>
              <button
                onClick={() =>
                  void act(async () => {
                    await api.adminBulkStories({ ids: selectedStories, status: 'REMOVED' });
                    setSelectedStories([]);
                  })
                }
                disabled={busy}
                className="btn-quiet px-3 py-1.5 text-[11px] text-coral-400"
              >
                {t('archived')}
              </button>
              <button
                onClick={() => setSelectedStories([])}
                className="text-[11px] text-ink-500"
              >
                {t('clearSelection')}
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
                    {languageLabel(story.language)} · {t('readCount', { count: compactNumber(story.readCount) })}
                  </p>
                </div>
                <span
                  className={`rounded-full px-2.5 py-1 text-[10px] font-semibold ${ADMIN_STATUS_TONE[story.status] ?? 'bg-ink-300 text-ink-600'}`}
                >
                  {storyStatusLabel(locale, story.status)}
                </span>
              </div>
              <div className="mt-2 flex gap-2">
                <Link to={`/story/${story.slug}`} className="btn-ghost px-3 py-1.5 text-[11px]">
                  {t('viewAction')}
                </Link>
                <select
                  className="field w-auto py-1 text-[11px]"
                  value={story.status}
                  disabled={busy}
                  aria-label={t('storyStatusField')}
                  onChange={(event) => void act(() => api.adminUpdateStory(story.id, event.target.value))}
                >
                  {STORY_STATUS.map((status) => (
                    <option key={status} value={status}>
                      {storyStatusLabel(locale, status)}
                    </option>
                  ))}
                </select>
                <button
                  onClick={() => {
                    const day = window.prompt(t('promptSchedule'), '');
                    if (day === null) return;
                    const at = day.trim() ? new Date(`${day.trim()}T09:00:00`) : new Date();
                    if (Number.isNaN(at.getTime())) return;
                    void act(() => api.adminScheduleStory(story.id, { publishAt: at.toISOString() }));
                  }}
                  disabled={busy}
                  className="btn-quiet px-3 py-1.5 text-[11px]"
                >
                  {t('scheduleAction')}
                </button>
                <button
                  onClick={() => {
                    const rank = window.prompt(t('promptFeatured'), '1');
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
                  {t('featuredAction')}
                </button>
              </div>
            </div>
          ))}
          </div>
        </section>
      )}

      {tab === 'push' && <PushPanel />}
      {tab === 'security' && <SecurityLogPanel />}
      {tab === 'reports' && <ReportsPanel />}

      {tab === 'analytics' && <AnalyticsPanel />}

      {tab === 'ads' && <AdManagerPanel />}

      {tab === 'audit' && <AuditPanel />}
      {tab === 'comments' && <CommentsPanel />}
      {tab === 'writers' && <WritersPanel />}
      {tab === 'wallet' && <WalletPanel />}
      {tab === 'settlements' && <SettlementsPanel />}
      {tab === 'broadcast' && <BroadcastPanel />}
      {tab === 'jobs' && <JobsPanel />}
      {tab === 'system' && <SystemPanel />}
      {tab === 'languages' && <LanguagesPanel />}
      {tab === 'search' && <SearchPanel />}
      {tab === 'recommendations' && <RecommendationsPanel />}
      {tab === 'categories' && <CategoriesPanel />}
      {tab === 'groups' && <GroupsPanel />}
      {tab === 'calls' && <CallsPanel />}
      {tab === 'roles' && <RolesPanel />}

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

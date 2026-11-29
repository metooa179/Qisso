import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AdminBroadcastRow,
  AdminCallRow,
  AdminRoleView,
  AdminChatRow,
  AdminCommentRow,
  AdminSettlementRow,
  AdminSystemView,
  AdminUserDetail,
  AdminWriterRow,
  AdminAuditRow,
  LanguageView,
  CategoryCatalogueView,
  CategoryView,
} from '@qisso/shared';
import { ROLES, canAdmin, roleLabel } from '@qisso/shared';
import { Icon } from './Icon';
import { Alert, Spinner } from './UI';
import { api, errorMessage } from '../lib/api';
import { refreshCategories } from '../lib/categories';
import { usePrefs } from '../lib/prefs';
import { compactNumber, relativeDate, rupees } from '../lib/format';

function PanelHeader({ title, hint, action }: { title: string; hint?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-2 px-4 pt-4">
      <div className="min-w-0">
        <h2 className="font-display text-base font-semibold text-ink-900">{title}</h2>
        {hint && <p className="mt-0.5 text-[11px] text-ink-500">{hint}</p>}
      </div>
      {action}
    </div>
  );
}

function Row({ children }: { children: React.ReactNode }) {
  return <div className="px-4 py-3">{children}</div>;
}

function Empty({ text }: { text: string }) {
  return <p className="px-4 py-8 text-center text-sm text-ink-500">{text}</p>;
}

export function AuditPanel() {
  const { t } = usePrefs();
  const [rows, setRows] = useState<AdminAuditRow[]>([]);
  const [action, setAction] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (filter: string) => {
    setLoading(true);
    setError('');
    try {
      setRows(await api.adminAudit({ action: filter || undefined, limit: 100 }));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load('');
  }, [load]);

  return (
    <section className="card overflow-hidden">
      <PanelHeader title={t('auditTrail')} hint={t('auditTrailHint')} />
      <div className="mt-3 flex items-center gap-2 px-4">
        <div className="flex flex-1 items-center gap-2 rounded-full border border-ink-300 bg-ink-100 px-3 py-2">
          <Icon name="search" size={14} className="text-ink-500" />
          <input
            value={action}
            onChange={(event) => setAction(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void load(action.trim());
            }}
            placeholder={t('auditFilterPlaceholder')}
            className="w-full bg-transparent text-xs text-ink-900 placeholder:text-ink-400 focus:outline-none"
          />
        </div>
        <button onClick={() => void load(action.trim())} className="btn-ghost px-3 py-1.5 text-[11px]">
          {t('filterAction')}
        </button>
      </div>
      {error && <div className="px-4 pt-3"><Alert>{error}</Alert></div>}
      <div className="mt-2 divide-y divide-ink-200">
        {loading && <div className="px-4 py-6"><Spinner /></div>}
        {!loading && rows.length === 0 && <Empty text={t('noActivityForFilter')} />}
        {rows.map((row) => (
          <Row key={row.id}>
            <div className="flex items-start gap-2">
              <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-ink-200 text-ink-600">
                <Icon name="shield" size={12} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-ink-800">{row.action}</p>
                <p className="truncate text-[11px] text-ink-500">
                  {row.actor?.displayName ?? t('systemActor')} · {row.targetType} {row.targetId.slice(0, 10)}
                </p>
                {row.metadata && (
                  <p className="mt-1 break-all text-[10px] text-ink-500">{row.metadata}</p>
                )}
              </div>
              <span className="shrink-0 text-[10px] text-ink-500">{relativeDate(row.createdAt)}</span>
            </div>
          </Row>
        ))}
      </div>
    </section>
  );
}

export function CommentsPanel() {
  const { t } = usePrefs();
  const [comments, setComments] = useState<AdminCommentRow[]>([]);
  const [chat, setChat] = useState<AdminChatRow[]>([]);
  const [query, setQuery] = useState('');
  const [view, setView] = useState<'comments' | 'chat'>('comments');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (q: string, target: 'comments' | 'chat') => {
    setError('');
    try {
      if (target === 'comments') setComments(await api.adminComments({ q: q || undefined, limit: 60 }));
      else setChat(await api.adminChatMessages({ q: q || undefined }));
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    void load('', view);
  }, [load, view]);

  async function toggle(row: AdminCommentRow) {
    setBusy(true);
    setError('');
    try {
      await api.adminHideComment(row.id, !row.hidden);
      setComments((current) =>
        current.map((item) => (item.id === row.id ? { ...item, hidden: !item.hidden } : item)),
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card overflow-hidden">
      <PanelHeader
        title={t('commentsAndChat')}
        hint={t('commentsAndChatHint')}
        action={
          <div className="flex gap-1">
            {(['comments', 'chat'] as const).map((item) => (
              <button
                key={item}
                onClick={() => setView(item)}
                className={`rounded-full px-2.5 py-1 text-[10px] font-semibold ${
                  view === item ? 'bg-gold-500 text-night-950' : 'border border-ink-300 text-ink-600'
                }`}
              >
                {item === 'comments' ? t('commentsTab') : t('chatTab')}
              </button>
            ))}
          </div>
        }
      />
      <div className="mt-3 flex items-center gap-2 px-4">
        <div className="flex flex-1 items-center gap-2 rounded-full border border-ink-300 bg-ink-100 px-3 py-2">
          <Icon name="search" size={14} className="text-ink-500" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void load(query.trim(), view);
            }}
            placeholder={t('messageSearchPlaceholder')}
            className="w-full bg-transparent text-xs text-ink-900 placeholder:text-ink-400 focus:outline-none"
          />
        </div>
        <button onClick={() => void load(query.trim(), view)} className="btn-ghost px-3 py-1.5 text-[11px]">
          {t('searchAction')}
        </button>
      </div>
      {error && <div className="px-4 pt-3"><Alert>{error}</Alert></div>}

      <div className="mt-2 divide-y divide-ink-200">
        {view === 'comments' &&
          (comments.length === 0 ? (
            <Empty text={t('noCommentsFound')} />
          ) : (
            comments.map((row) => (
              <Row key={row.id}>
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-ink-800">{row.body}</p>
                    <p className="truncate text-[11px] text-ink-500">
                      {row.user.displayName} · {row.story.title}
                      {row.reports > 0 ? ` · ${t('reportCount', { count: row.reports })}` : ''}
                    </p>
                  </div>
                  <button
                    onClick={() => void toggle(row)}
                    disabled={busy}
                    className={`shrink-0 rounded-full px-3 py-1.5 text-[10px] font-semibold ${
                      row.hidden ? 'bg-emerald-500/15 text-emerald-400' : 'bg-coral-500/15 text-coral-400'
                    }`}
                  >
                    {row.hidden ? t('unhideAction') : t('hideAction')}
                  </button>
                </div>
              </Row>
            ))
          ))}
        {view === 'chat' &&
          (chat.length === 0 ? (
            <Empty text={t('noChatFound')} />
          ) : (
            chat.map((row) => (
              <Row key={row.id}>
                <p className="text-sm text-ink-800">{row.body}</p>
                <p className="text-[11px] text-ink-500">
                  {row.user.displayName} · {row.room.title ?? row.room.kind} ·{' '}
                  {relativeDate(row.createdAt)}
                </p>
              </Row>
            ))
          ))}
      </div>
    </section>
  );
}

export function WritersPanel() {
  const { t } = usePrefs();
  const [rows, setRows] = useState<AdminWriterRow[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .adminWriters(25)
      .then(setRows)
      .catch((err: unknown) => setError(errorMessage(err)));
  }, []);

  return (
    <section className="card overflow-hidden">
      <PanelHeader title={t('writersLeaderboard')} hint={t('writersLeaderboardHint')} />
      {error && <div className="px-4 pt-3"><Alert>{error}</Alert></div>}
      <div className="mt-2 divide-y divide-ink-200">
        {rows.length === 0 && <Empty text={t('noWriterData')} />}
        {rows.map((row, position) => (
          <Row key={row.id}>
            <div className="flex items-center gap-3">
              <span className="w-5 shrink-0 font-display text-base text-ink-400">{position + 1}</span>
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1 truncate text-sm text-ink-800">
                  {row.displayName}
                  {row.badge && (
                    <span className="rounded-full bg-gold-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-gold-400">
                      {t('writer')}
                    </span>
                  )}
                </p>
                <p className="truncate text-[11px] text-ink-500">{row.email}</p>
              </div>
              <div className="text-right text-[11px] text-ink-600">
                <p>{t('readCount', { count: compactNumber(row.reads) })}</p>
                <p>{t('followersCount', { count: compactNumber(row.followers) })}</p>
                <p className="text-gold-400">{t('coinCount', { count: row.earnedCoins })}</p>
              </div>
            </div>
          </Row>
        ))}
      </div>
    </section>
  );
}

export function SettlementsPanel() {
  const { t } = usePrefs();
  const [rows, setRows] = useState<AdminSettlementRow[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .adminSettlements()
      .then(setRows)
      .catch((err: unknown) => setError(errorMessage(err)));
  }, []);

  async function download(kind: 'payouts' | 'tds') {
    setError('');
    try {
      const text = await api.adminExport(kind);
      const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `qisso-${kind}-${new Date().toISOString().slice(0, 10)}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <section className="card overflow-hidden">
      <PanelHeader
        title={t('settlementLog')}
        hint={t('settlementLogHint')}
        action={
          <div className="flex gap-2">
            <button onClick={() => void download('payouts')} className="btn-ghost px-3 py-1.5 text-[11px]">
              <Icon name="download" size={12} /> {t('payoutsCsv')}
            </button>
            <button onClick={() => void download('tds')} className="btn-ghost px-3 py-1.5 text-[11px]">
              <Icon name="download" size={12} /> TDS 194J
            </button>
          </div>
        }
      />
      {error && <div className="px-4 pt-3"><Alert>{error}</Alert></div>}
      <div className="mt-2 divide-y divide-ink-200">
        {rows.length === 0 && <Empty text={t('noSettlementRuns')} />}
        {rows.map((row) => (
          <Row key={row.id}>
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <p className="text-sm text-ink-800">
                  {row.period} · {row.trigger === 'MANUAL' ? t('triggerManual') : t('triggerScheduled')}
                </p>
                <p className="text-[11px] text-ink-500">
                  {t('settlementRunMeta', {
                    payouts: row.payoutCount,
                    skipped: row.skipped,
                    started: relativeDate(row.startedAt),
                  })}
                  {row.finishedAt
                    ? t('settlementFinished', { at: relativeDate(row.finishedAt) })
                    : t('settlementRunning')}
                </p>
                {row.failure && <p className="mt-1 text-[11px] text-coral-400">{row.failure}</p>}
              </div>
              <div className="text-right text-[11px]">
                <p className="text-gold-400">{t('coinCount', { count: row.netCoins })}</p>
                <p className="text-ink-500">TDS {row.tdsCoins}</p>
              </div>
            </div>
          </Row>
        ))}
      </div>
    </section>
  );
}

export function BroadcastPanel() {
  const { t } = usePrefs();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [href, setHref] = useState('');
  const [segment, setSegment] = useState('writers');
  const [rows, setRows] = useState<AdminBroadcastRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState('');

  const load = useCallback(async () => {
    try {
      setRows(await api.adminBroadcasts());
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function send() {
    setBusy(true);
    setError('');
    setResult('');
    try {
      const sent = await api.adminBroadcast({
        title: title.trim(),
        body: body.trim(),
        segment,
        ...(href.trim() ? { href: href.trim() } : {}),
      });
      setResult(t('broadcastSent', { recipients: sent.recipients, pushed: sent.pushed }));
      setTitle('');
      setBody('');
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3">
      <div className="card p-4">
        <PanelHeader title={t('broadcastSend')} hint={t('broadcastSendHint')} />
        <div className="mt-3 space-y-2 px-4 pb-1">
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={t('titleLabel')}
            className="w-full rounded-xl border border-ink-300 bg-ink-100 px-3 py-2 text-sm text-ink-900 placeholder:text-ink-400 focus:outline-none"
          />
          <textarea
            value={body}
            onChange={(event) => setBody(event.target.value)}
            placeholder={t('messagePlaceholder')}
            rows={3}
            className="w-full rounded-xl border border-ink-300 bg-ink-100 px-3 py-2 text-sm text-ink-900 placeholder:text-ink-400 focus:outline-none"
          />
          <div className="flex flex-wrap gap-2">
            <input
              value={href}
              onChange={(event) => setHref(event.target.value)}
              placeholder={t('linkOptionalPlaceholder')}
              className="min-w-[10rem] flex-1 rounded-xl border border-ink-300 bg-ink-100 px-3 py-2 text-xs text-ink-900 placeholder:text-ink-400 focus:outline-none"
            />
            <select
              value={segment}
              onChange={(event) => setSegment(event.target.value)}
              className="rounded-xl border border-ink-300 bg-ink-100 px-3 py-2 text-xs text-ink-900"
            >
              <option value="all">{t('segmentAll')}</option>
              <option value="writers">{t('writer')}</option>
              <option value="readers">{t('reader')}</option>
              <option value="language:hi">{t('segmentHindi')}</option>
              <option value="language:en">English</option>
              <option value="tier:GOLD">{t('segmentGold')}</option>
              <option value="tier:DIAMOND">{t('segmentDiamond')}</option>
            </select>
            <button
              onClick={() => void send()}
              disabled={busy || title.trim().length < 3 || body.trim().length < 3}
              className="btn-primary px-4 py-2 text-xs"
            >
              {t('sendAction')}
            </button>
          </div>
          {result && <Alert tone="info">{result}</Alert>}
          {error && <Alert>{error}</Alert>}
        </div>
      </div>

      <div className="card overflow-hidden">
        <PanelHeader title={t('pastBroadcasts')} />
        <div className="mt-2 divide-y divide-ink-200">
          {rows.length === 0 && <Empty text={t('noBroadcastsYet')} />}
          {rows.map((row) => (
            <Row key={row.id}>
              <p className="text-sm text-ink-800">{row.title}</p>
              <p className="text-[11px] text-ink-500">
                {row.segment} · {t('broadcastRowMeta', { people: row.recipients })} · {relativeDate(row.createdAt)}
              </p>
              <p className="mt-0.5 text-xs text-ink-600">{row.body}</p>
            </Row>
          ))}
        </div>
      </div>
    </section>
  );
}

export function SystemPanel() {
  const { t } = usePrefs();
  const [view, setView] = useState<AdminSystemView | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .adminSystem()
      .then(setView)
      .catch((err: unknown) => setError(errorMessage(err)));
  }, []);

  async function testAlert() {
    setBusy(true);
    setNote('');
    try {
      const result = await api.adminAlertTest();
      setNote(
        result.configured
          ? t('alertTestSent')
          : t('alertTestMissing'),
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (error) return <Alert>{error}</Alert>;
  if (!view) return <Spinner />;

  const statEntries: Array<[string, number]> = [
    [t('kpiUsers'), view.counts.users],
    [t('suspended'), view.counts.banned],
    [t('writer'), view.counts.writers],
    [t('storiesStat'), view.counts.stories],
    [t('chaptersHeading'), view.counts.chapters],
    [t('pendingReview'), view.counts.pendingReview],
    [t('openReports'), view.counts.openReports],
    [t('kycPendingLabel'), view.counts.pendingKyc],
    [t('payoutsPendingLabel'), view.counts.pendingPayouts],
    [t('pushDevices'), view.counts.pushDevices],
    [t('emailVerifiedLabel'), view.counts.emailVerified],
  ];

  return (
    <section className="space-y-3">
      <div className="card p-4">
        <PanelHeader
          title={t('systemStatus')}
          hint={`${view.environment} · ${view.databaseProvider} · v${view.version}`}
          action={
            <button onClick={() => void testAlert()} disabled={busy} className="btn-ghost px-3 py-1.5 text-[11px]">
              {t('alertTest')}
            </button>
          }
        />
        <div className="mt-3 flex flex-wrap gap-2 px-4">
          <span
            className={`rounded-full px-2.5 py-1 text-[10px] font-semibold ${
              view.database === 'ok'
                ? 'bg-emerald-500/15 text-emerald-400'
                : 'bg-coral-500/15 text-coral-400'
            }`}
          >
            DB {view.database}
          </span>
          {Object.entries(view.integrations).map(([key, on]) => (
            <span
              key={key}
              className={`rounded-full px-2.5 py-1 text-[10px] font-semibold ${
                on ? 'bg-sky-500/15 text-sky-400' : 'bg-ink-300 text-ink-600'
              }`}
            >
              {key} {on ? t('on') : t('off')}
            </span>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-2 px-4">
          {Object.entries(view.flags).map(([key, on]) => (
            <span key={key} className="rounded-full bg-ink-200 px-2.5 py-1 text-[10px] text-ink-600">
              {key}: {on ? 'on' : 'off'}
            </span>
          ))}
        </div>
        {note && <div className="mt-3 px-4"><Alert tone="info">{note}</Alert></div>}
      </div>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {statEntries.map(([label, value]) => (
          <div key={label} className="stat-tile">
            <p className="text-[10px] uppercase tracking-[0.16em] text-ink-400">{label}</p>
            <p className="mt-1.5 font-display text-xl font-semibold text-ink-900">
              {compactNumber(value)}
            </p>
          </div>
        ))}
      </div>

      <div className="card p-4">
        <p className="text-[11px] text-ink-500">
          {t('lastSettlement')}:{' '}
          {view.lastSettlement
            ? t('settlementLastMeta', {
                period: view.lastSettlement.period,
                payouts: view.lastSettlement.payoutCount,
                date: relativeDate(view.lastSettlement.startedAt),
              })
            : t('noneYet')}
        </p>
        <p className="mt-1 text-[11px] text-ink-500">
          {t('schedulerEvery', { hours: view.settlementIntervalHours })}
        </p>
      </div>
    </section>
  );
}

const CAPABILITY_KEYS = {
  MODERATION: 'capabilityModeration',
  CONTENT: 'capabilityContent',
  FINANCE: 'capabilityFinance',
  SUPPORT: 'capabilitySupport',
  AUDIT: 'capabilityAudit',
  SYSTEM: 'capabilitySystem',
  ROLES: 'capabilityRoles',
} as const;

/** Super Admin only: who holds which role, and what each role may do. */
export function RolesPanel() {
  const { t, locale } = usePrefs();
  const [view, setView] = useState<AdminRoleView | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .adminRoles()
      .then(setView)
      .catch((err: unknown) => setError(errorMessage(err)));
  }, []);

  if (error) return <Alert>{error}</Alert>;
  if (!view) return <Spinner />;

  return (
    <section className="space-y-3">
      <div className="card p-4">
        <PanelHeader title={t('tabRoles')} hint={t('rolesHint')} />
        <ul className="mt-3 grid grid-cols-2 gap-2 px-4 sm:grid-cols-4">
          {view.roles.map((row) => (
            <li key={row.role} className="rounded-xl bg-ink-200/60 px-3 py-2">
              <p className="text-[11px] font-semibold text-ink-900">{roleLabel(locale, row.role)}</p>
              <p className="text-[11px] text-ink-600">
                {compactNumber(row.count)} {t('roleCountSuffix')}
              </p>
            </li>
          ))}
        </ul>
      </div>

      <div className="card p-4">
        <PanelHeader title={t('tabRoles')} hint={t('roleAppliesNow')} />
        <table className="mt-2 w-full px-4 text-[11px]">
          <tbody>
            {view.capabilities.map((row) => (
              <tr key={row.capability} className="border-t border-ink-200 first:border-0">
                <th scope="row" className="py-2 pr-2 text-left font-medium text-ink-700">
                  {t(CAPABILITY_KEYS[row.capability as keyof typeof CAPABILITY_KEYS] ?? 'tabRoles')}
                </th>
                <td className="py-2 text-right text-ink-600">
                  {row.roles.map((role) => roleLabel(locale, role)).join(' · ')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function UserDrawer({
  id,
  role,
  onClose,
  onChanged,
}: {
  id: string;
  role: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { t, locale } = usePrefs();
  const [detail, setDetail] = useState<AdminUserDetail | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [delta, setDelta] = useState('');
  const [reason, setReason] = useState('');
  const [banReason, setBanReason] = useState('');
  const [banDays, setBanDays] = useState('7');

  const canFinance = canAdmin(role, 'FINANCE');
  const canRoles = canAdmin(role, 'ROLES');

  const load = useCallback(async () => {
    setError('');
    try {
      setDetail(await api.adminUser(id));
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const livePayouts = useMemo(
    () => (detail?.payouts ?? []).filter((row) => row.status !== 'REJECTED').slice(0, 4),
    [detail],
  );

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await action();
      await load();
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const days = Number(banDays);
  const until = Number.isFinite(days) && days > 0 ? new Date(Date.now() + days * 86_400_000).toISOString() : null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-night-950/60 sm:items-center">
      <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-2xl border border-ink-300 bg-night-900 p-4 sm:rounded-2xl">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[10px] uppercase tracking-[0.18em] text-gold-400">{t('account360')}</p>
            <h2 className="truncate font-display text-lg font-semibold text-ink-900">
              {detail?.user.displayName ?? t('loadingNow')}
            </h2>
            <p className="truncate text-[11px] text-ink-500">{detail?.user.email}</p>
          </div>
          <button onClick={onClose} className="btn-quiet px-3 py-1.5 text-[11px]">
            {t('closeAction')}
          </button>
        </div>

        {error && <div className="mt-3"><Alert>{error}</Alert></div>}
        {!detail && !error && <div className="mt-6"><Spinner /></div>}

        {detail && (
          <div className="mt-3 space-y-3">
            <div className="flex flex-wrap gap-1.5">
              <span className="rounded-full bg-ink-200 px-2 py-0.5 text-[10px] text-ink-600">{detail.user.role}</span>
              {detail.user.banned && (
                <span className="rounded-full bg-coral-500/15 px-2 py-0.5 text-[10px] text-coral-400">
                  {t('suspended')} {detail.user.bannedUntil ? `· ${detail.user.bannedUntil.slice(0, 10)}` : ''}
                </span>
              )}
              {detail.user.emailVerified && (
                <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-400">{t('emailVerifiedBadge')}</span>
              )}
              <span className="rounded-full bg-ink-200 px-2 py-0.5 text-[10px] text-ink-600">
                2FA {detail.user.twoFactorEnabled ? 'on' : 'off'}
              </span>
              {detail.kyc && (
                <span className="rounded-full bg-ink-200 px-2 py-0.5 text-[10px] text-ink-600">
                  KYC {detail.kyc.status} · ••••{detail.kyc.panLast4}
                </span>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="stat-tile">
                <p className="text-[10px] text-ink-400">{t('walletLabel')}</p>
                <p className="font-display text-base text-gold-400">{detail.wallet.coinBalance}</p>
              </div>
              <div className="stat-tile">
                <p className="text-[10px] text-ink-400">{t('earnings')}</p>
                <p className="font-display text-base text-ink-900">{detail.counts.earnings}</p>
              </div>
              <div className="stat-tile">
                <p className="text-[10px] text-ink-400">{t('tabReports')}</p>
                <p className="font-display text-base text-ink-900">{detail.counts.reportsAgainst}</p>
              </div>
            </div>

            <p className="text-[11px] text-ink-500">
              {t('accountCounts', {
                stories: detail.counts.stories,
                chapters: detail.counts.chapters,
                comments: detail.counts.comments,
                unlocks: detail.counts.unlocks,
                reports: detail.counts.reportsFiled,
              })}
            </p>

            {detail.user.banReason && (
              <p className="rounded-xl bg-coral-500/10 px-3 py-2 text-[11px] text-coral-400">
                {t('banReasonLast', { reason: detail.user.banReason })}
              </p>
            )}

            {canFinance && (
              <div className="rounded-xl border border-ink-300 p-3">
                <p className="text-[11px] font-semibold text-ink-700">{t('walletAdjust')}</p>
                <div className="mt-2 flex gap-2">
                  <input
                    value={delta}
                    onChange={(event) => setDelta(event.target.value)}
                    inputMode="numeric"
                    placeholder={t('deltaPlaceholder')}
                    className="w-24 rounded-lg border border-ink-300 bg-ink-100 px-2 py-1.5 text-xs text-ink-900"
                  />
                  <input
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    placeholder={t('reasonPlaceholder')}
                    className="min-w-0 flex-1 rounded-lg border border-ink-300 bg-ink-100 px-2 py-1.5 text-xs text-ink-900"
                  />
                  <button
                    onClick={() => {
                      const amount = Number(delta);
                      if (!Number.isFinite(amount) || amount === 0 || reason.trim().length < 3) return;
                      void run(() => api.adminAdjustCoins(id, { delta: amount, reason: reason.trim() })).then(
                        () => setDelta(''),
                      );
                    }}
                    disabled={busy}
                    className="btn-ghost px-3 py-1.5 text-[11px]"
                  >
                    {t('applyAction')}
                  </button>
                </div>
              </div>
            )}

            <div className="rounded-xl border border-ink-300 p-3">
              <p className="text-[11px] font-semibold text-ink-700">{t('suspensionTitle')}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <input
                  value={banReason}
                  onChange={(event) => setBanReason(event.target.value)}
                  placeholder={t('banReasonPlaceholder')}
                  className="min-w-0 flex-1 rounded-lg border border-ink-300 bg-ink-100 px-2 py-1.5 text-xs text-ink-900"
                />
                <input
                  value={banDays}
                  onChange={(event) => setBanDays(event.target.value)}
                  inputMode="numeric"
                  className="w-16 rounded-lg border border-ink-300 bg-ink-100 px-2 py-1.5 text-xs text-ink-900"
                />
                <span className="self-center text-[10px] text-ink-500">{t('daysLabel')}</span>
              </div>
              <div className="mt-2 flex gap-2">
                <button
                  onClick={() =>
                    void run(() =>
                      api.adminUpdateUser(id, {
                        banned: true,
                        banReason: banReason.trim() || t('defaultBanReason'),
                        bannedUntil: until,
                      }),
                    )
                  }
                  disabled={busy}
                  className="btn-quiet px-3 py-1.5 text-[11px] text-coral-400"
                >
                  {t('suspendAction')}
                </button>
                <button
                  onClick={() => void run(() => api.adminUpdateUser(id, { banned: false }))}
                  disabled={busy}
                  className="btn-ghost px-3 py-1.5 text-[11px]"
                >
                  {t('restoreAction')}
                </button>
              </div>
              {canRoles && (
                <div className="mt-2 flex items-center gap-2">
                  <select
                    value={detail.user.role}
                    onChange={(event) =>
                      void run(() => api.adminUpdateUser(id, { role: event.target.value }))
                    }
                    disabled={busy}
                    className="flex-1 rounded-lg border border-ink-300 bg-ink-100 px-2 py-1.5 text-xs text-ink-900"
                  >
                    {ROLES.map((item) => (
                      <option key={item} value={item}>
                        {roleLabel(locale, item)}
                      </option>
                    ))}
                  </select>
                  <span className="text-[10px] text-ink-500">{t('roleAppliesNow')}</span>
                </div>
              )}
            </div>

            {livePayouts.length > 0 && (
              <div>
                <p className="mb-1 text-[11px] font-semibold text-ink-700">{t('recentPayouts')}</p>
                <ul className="space-y-1 text-[11px] text-ink-600">
                  {livePayouts.map((payout) => (
                    <li key={payout.id} className="flex justify-between gap-2">
                      <span>
                        {payout.status} · {payout.bankAccountMasked}
                      </span>
                      <span className="text-gold-400">{rupees(payout.netCoins * 100)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div>
              <p className="mb-1 text-[11px] font-semibold text-ink-700">{t('coinLedger')}</p>
              <ul className="max-h-40 space-y-1 overflow-y-auto text-[11px] text-ink-600">
                {detail.ledger.map((row) => (
                  <li key={row.id} className="flex justify-between gap-2">
                    <span className="truncate">
                      {row.type} {row.reference ? `· ${row.reference.slice(0, 18)}` : ''}
                    </span>
                    <span className={row.delta > 0 ? 'text-emerald-400' : 'text-coral-400'}>
                      {row.delta > 0 ? '+' : ''}
                      {row.delta}
                    </span>
                  </li>
                ))}
                {detail.ledger.length === 0 && <li>{t('noTransactions')}</li>}
              </ul>
            </div>

            {detail.devices.length > 0 && (
              <p className="text-[11px] text-ink-500">
                {t('devicesLabel')}: {detail.devices.map((device) => `${device.platform} (${relativeDate(device.lastSeenAt)})`).join(', ')}
              </p>
            )}

            {detail.audit.length > 0 && (
              <div>
                <p className="mb-1 text-[11px] font-semibold text-ink-700">{t('actionsOnAccount')}</p>
                <ul className="space-y-1 text-[11px] text-ink-600">
                  {detail.audit.map((row) => (
                    <li key={row.id}>
                      {row.action} · {row.actor?.displayName ?? t('systemActor')} · {relativeDate(row.createdAt)}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Call safety log: who rang whom, how it ended, and a way to cut a live call.
 * Audio and video never reach this server, so there is nothing to play here.
 */
export function CallsPanel() {
  const { t } = usePrefs();
  const [rows, setRows] = useState<AdminCallRow[] | null>(null);
  const [status, setStatus] = useState<'ALL' | 'RINGING' | 'ACTIVE' | 'ENDED'>('ACTIVE');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try {
      setRows(await api.adminCalls(status === 'ALL' ? {} : { status }));
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [status]);

  useEffect(() => {
    void load();
  }, [load]);

  async function end(id: string) {
    setBusy(true);
    try {
      await api.adminEndCall(id, note.trim() || undefined);
      setNote('');
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card p-4">
      <PanelHeader title={t('tabCalls')} hint={t('adminCallsHint')} />
      <div className="mt-3 flex flex-wrap gap-1.5 px-4">
        {(['ACTIVE', 'RINGING', 'ENDED', 'ALL'] as const).map((option) => (
          <button
            key={option}
            onClick={() => setStatus(option)}
            className={`rounded-full px-3 py-1 text-[11px] ${
              status === option ? 'bg-saffron-500 text-night-950' : 'bg-ink-200 text-ink-700'
            }`}
          >
            {option === 'ALL' ? t('seeAll') : option}
          </button>
        ))}
      </div>

      {error && <p className="px-4 pt-2 text-xs text-coral-400">{error}</p>}
      {!rows ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <Empty text={t('adminCallsEmpty')} />
      ) : (
        <ul className="mt-2 divide-y divide-ink-200">
          {rows.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center gap-2 px-4 py-3 text-[11px]">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-ink-900">
                  {row.caller.displayName} → {row.callee.displayName}
                  <span className="ml-2 rounded-full bg-ink-200 px-2 py-0.5 text-[10px] text-ink-700">
                    {row.kind}
                  </span>
                </p>
                <p className="text-ink-500">
                  {row.status} · {row.durationSec}s · {relativeDate(row.createdAt)}
                  {row.endReason ? ` · ${row.endReason}` : ''}
                  {row.adminNote ? ` · ${row.adminNote}` : ''}
                </p>
              </div>
              {(row.status === 'RINGING' || row.status === 'ACTIVE') && (
                <button
                  onClick={() => void end(row.id)}
                  disabled={busy}
                  className="btn-quiet px-3 py-1 text-[11px] text-coral-400"
                >
                  {t('adminEndCall')}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="px-4 pb-4 pt-3">
        <input
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder={t('adminEndCallNote')}
          maxLength={300}
          className="field text-[12px]"
        />
      </div>
    </section>
  );
}

/**
 * Story languages are data, not a release: an admin adds a code here and the
 * writing pickers, search filter and Meera all offer it on the next load.
 */
export function LanguagesPanel() {
  const { t } = usePrefs();
  const [rows, setRows] = useState<LanguageView[] | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState({ code: '', label: '', english: '', rtl: false });

  const load = useCallback(async () => {
    try {
      setRows(await api.adminLanguages());
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function add() {
    setBusy(true);
    setError('');
    setNote('');
    try {
      await api.adminAddLanguage({
        code: draft.code.trim().toLowerCase(),
        label: draft.label.trim(),
        english: draft.english.trim(),
        rtl: draft.rtl,
      });
      setDraft({ code: '', label: '', english: '', rtl: false });
      setNote(t('languageSaved'));
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function toggle(row: LanguageView, enabled: boolean) {
    setBusy(true);
    setError('');
    setNote('');
    try {
      await api.adminUpdateLanguage(row.code, { enabled });
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (error && !rows) return <Alert>{error}</Alert>;
  if (!rows) return <Spinner />;

  const ready = draft.code.trim().length >= 2 && draft.label.trim() && draft.english.trim();

  return (
    <section className="space-y-3">
      <div className="card">
        <PanelHeader title={t('languageCatalogue')} hint={t('languageCatalogueHint')} />
        {error && <div className="px-4 pt-3"><Alert>{error}</Alert></div>}
        {note && <p className="px-4 pt-3 text-[11px] text-mint-400">{note}</p>}
        <ul className="mt-2 divide-y divide-ink-200">
          {rows.map((row) => (
            <li key={row.code} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
              <div className="min-w-0">
                <p className="text-[12px] font-semibold text-ink-900">
                  {row.label} <span className="text-ink-500">· {row.code}</span>
                </p>
                <p className="text-[11px] text-ink-500">
                  {row.english}
                  {row.rtl ? ` · ${t('languageRtl')}` : ''}
                </p>
              </div>
              <label className="flex items-center gap-2 text-[11px] text-ink-600">
                {t('languageEnabled')}
                <input
                  type="checkbox"
                  checked={row.enabled}
                  disabled={busy}
                  onChange={(event) => void toggle(row, event.target.checked)}
                />
              </label>
            </li>
          ))}
        </ul>
      </div>

      <div className="card p-4">
        <PanelHeader title={t('addLanguage')} hint={t('languageCodeHint')} />
        <div className="mt-3 grid gap-2 px-4 sm:grid-cols-3">
          <input
            value={draft.code}
            onChange={(event) => setDraft({ ...draft, code: event.target.value })}
            placeholder={t('languageCode')}
            maxLength={7}
            className="field text-[12px]"
          />
          <input
            value={draft.label}
            onChange={(event) => setDraft({ ...draft, label: event.target.value })}
            placeholder={t('languageNativeName')}
            maxLength={60}
            className="field text-[12px]"
          />
          <input
            value={draft.english}
            onChange={(event) => setDraft({ ...draft, english: event.target.value })}
            placeholder={t('languageEnglishName')}
            maxLength={60}
            className="field text-[12px]"
          />
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 px-4 pb-1">
          <label className="flex items-center gap-2 text-[11px] text-ink-600">
            <input
              type="checkbox"
              checked={draft.rtl}
              onChange={(event) => setDraft({ ...draft, rtl: event.target.checked })}
            />
            {t('languageRtl')}
          </label>
          <button onClick={() => void add()} disabled={busy || !ready} className="btn px-4 py-1.5 text-[12px]">
            {t('addLanguage')}
          </button>
        </div>
      </div>
    </section>
  );
}

/**
 * The shelf catalogue. Adding, renaming and switching a shelf off all land here;
 * readers and writers pick the change up on their next catalogue fetch.
 */
export function CategoriesPanel() {
  const { t } = usePrefs();
  const [catalogue, setCatalogue] = useState<CategoryCatalogueView | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState({ slug: '', label: '', english: '', group: 'romance-relationships' });
  const [editDraft, setEditDraft] = useState({ label: '', english: '', group: 'formats' });

  const load = useCallback(async () => {
    try {
      setCatalogue(await api.categories(true));
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function add() {
    setBusy(true);
    setError('');
    setNote('');
    try {
      await api.adminAddCategory({
        slug: draft.slug.trim().toLowerCase(),
        label: draft.label.trim(),
        english: draft.english.trim(),
        group: draft.group,
      });
      setDraft({ slug: '', label: '', english: '', group: draft.group });
      setNote(t('categorySaved'));
      refreshCategories();
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function startEdit(row: CategoryView) {
    setEditing(row.slug);
    setEditDraft({ label: row.label, english: row.english, group: row.group });
  }

  async function saveEdit(slug: string) {
    setBusy(true);
    setError('');
    setNote('');
    try {
      await api.adminUpdateCategory(slug, {
        label: editDraft.label.trim(),
        english: editDraft.english.trim(),
        group: editDraft.group,
      });
      setEditing(null);
      setNote(t('categorySaved'));
      refreshCategories();
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function toggle(row: CategoryView, active: boolean) {
    setBusy(true);
    setError('');
    setNote('');
    try {
      await api.adminUpdateCategory(row.slug, { active });
      refreshCategories();
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (error && !catalogue) return <Alert>{error}</Alert>;
  if (!catalogue) return <Spinner />;

  const ready = draft.slug.trim().length >= 2 && draft.label.trim() && draft.english.trim();

  return (
    <section className="space-y-3">
      <div className="card">
        <PanelHeader title={t('categoryCatalogue')} hint={t('categoryCatalogueHint')} />
        {error && <div className="px-4 pt-3"><Alert>{error}</Alert></div>}
        {note && <p className="px-4 pt-3 text-[11px] text-mint-400">{note}</p>}
        <div className="mt-2 space-y-3 pb-3">
          {catalogue.groups.map((group) => (
            <div key={group.slug} className="px-4">
              <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-400">
                {group.label} · {group.categories.length}
              </p>
              <ul className="mt-1 divide-y divide-ink-200">
                {group.categories.map((row) => (
                  <li key={row.slug} className="py-2">
                    {editing === row.slug ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          value={editDraft.label}
                          onChange={(event) => setEditDraft({ ...editDraft, label: event.target.value })}
                          maxLength={60}
                          className="field w-36 text-[12px]"
                        />
                        <input
                          value={editDraft.english}
                          onChange={(event) => setEditDraft({ ...editDraft, english: event.target.value })}
                          maxLength={60}
                          className="field w-36 text-[12px]"
                        />
                        <select
                          value={editDraft.group}
                          onChange={(event) => setEditDraft({ ...editDraft, group: event.target.value })}
                          className="field w-40 text-[12px]"
                        >
                          {catalogue.groups.map((option) => (
                            <option key={option.slug} value={option.slug}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                        <button
                          onClick={() => void saveEdit(row.slug)}
                          disabled={busy || !editDraft.label.trim() || !editDraft.english.trim()}
                          className="btn px-3 py-1 text-[11px]"
                        >
                          {t('categorySave')}
                        </button>
                        <button onClick={() => setEditing(null)} className="chip text-[11px]">
                          {t('categoryCancel')}
                        </button>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[12px] font-semibold text-ink-900">
                            {row.label} <span className="text-ink-500">· {row.slug}</span>
                          </p>
                          <p className="text-[11px] text-ink-500">
                            {row.english} · {row.storyCount} {t('categoryStoryCount')}
                            {row.active ? '' : ` · ${t('categoryDisabled')}`}
                          </p>
                        </div>
                        <div className="flex items-center gap-3">
                          <button onClick={() => startEdit(row)} className="chip text-[11px]">
                            {t('categoryRename')}
                          </button>
                          <label className="flex items-center gap-2 text-[11px] text-ink-600">
                            {t('categoryActive')}
                            <input
                              type="checkbox"
                              checked={row.active}
                              disabled={busy}
                              onChange={(event) => void toggle(row, event.target.checked)}
                            />
                          </label>
                        </div>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>

      <div className="card p-4">
        <PanelHeader title={t('addCategory')} hint={t('categorySlugHint')} />
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <input
            value={draft.slug}
            onChange={(event) => setDraft({ ...draft, slug: event.target.value })}
            placeholder={t('categorySlug')}
            maxLength={48}
            className="field text-[12px]"
          />
          <input
            value={draft.label}
            onChange={(event) => setDraft({ ...draft, label: event.target.value })}
            placeholder={t('categoryNativeName')}
            maxLength={60}
            className="field text-[12px]"
          />
          <input
            value={draft.english}
            onChange={(event) => setDraft({ ...draft, english: event.target.value })}
            placeholder={t('categoryEnglishName')}
            maxLength={60}
            className="field text-[12px]"
          />
          <select
            value={draft.group}
            onChange={(event) => setDraft({ ...draft, group: event.target.value })}
            className="field text-[12px]"
          >
            {catalogue.groups.map((group) => (
              <option key={group.slug} value={group.slug}>
                {group.label}
              </option>
            ))}
          </select>
        </div>
        <div className="mt-3 flex justify-end">
          <button onClick={() => void add()} disabled={busy || !ready} className="btn px-4 py-1.5 text-[12px]">
            {t('addCategory')}
          </button>
        </div>
      </div>
    </section>
  );
}

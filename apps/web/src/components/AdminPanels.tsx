import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AdminBroadcastRow,
  AdminCallRow,
  AdminGroupRow,
  AdminRoleView,
  AdminChatRow,
  AdminCommentRow,
  AdminSettlementRow,
  AdminSystemView,
  AdminUserActivityRow,
  AdminUserDetail,
  AdminUserReportRow,
  AdminWriterRow,
  AdminAuditRow,
  AdminWalletTransactionDetailView,
  AdminWalletTransactionView,
  StringKey,
  LanguageView,
  CategoryCatalogueView,
  CategoryView,
  RecommendationInsights,
  RecommendationRailId,
  RecommendationRuleView,
  SearchInsights,
  SearchRankingView,
  SearchSynonymView,
  AdminReportDetail,
  AdminReportRow,
  AdminReportSummary,
  ReportStatus,
} from '@qisso/shared';
import {
  COIN_TX_TYPES,
  DEFAULT_RECOMMENDATION_RULES,
  DEFAULT_SEARCH_RANKING,
  RECOMMENDATION_RAILS,
  ROLES,
  canAdmin,
  roleLabel,
} from '@qisso/shared';
import { Icon } from './Icon';
import { Alert, Spinner } from './UI';
import { api, errorMessage } from '../lib/api';
import { refreshCategories } from '../lib/categories';
import { usePrefs } from '../lib/prefs';
import { useRealtime } from '../lib/realtime';
import { useAuth } from '../lib/auth';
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

const REPORT_STATUS_TABS: Array<{ key: ReportStatus; label: StringKey }> = [
  { key: 'OPEN', label: 'reportStatusOpen' },
  { key: 'IN_REVIEW', label: 'reportStatusInReview' },
  { key: 'RESOLVED', label: 'reportStatusResolved' },
  { key: 'REJECTED', label: 'reportStatusRejected' },
];

const REASON_KEYS: Record<string, StringKey> = {
  COPYRIGHT: 'reportReasonCopyright',
  PLAGIARISM: 'reportReasonPlagiarism',
  ABUSE: 'reportReasonAbuse',
  HARASSMENT: 'reportReasonHarassment',
  HATE_SPEECH: 'reportReasonHate',
  THREATS: 'reportReasonThreats',
  FRAUD: 'reportReasonFraud',
  ILLEGAL: 'reportReasonIllegal',
  SPAM: 'reportReasonSpam',
  ADULT: 'reportReasonAdult',
  SELF_HARM: 'reportReasonSelfHarm',
  MISINFORMATION: 'reportReasonMisinformation',
  IMPERSONATION: 'reportReasonImpersonation',
  OTHER: 'reportReasonOther',
};

/**
 * The queue is read oldest-first, because a report is a promise of a decision and
 * the promise ages. Every row opens in place: the reviewer never leaves the list.
 */
export function ReportsPanel() {
  const { t } = usePrefs();
  const [status, setStatus] = useState<ReportStatus>('OPEN');
  const [rows, setRows] = useState<AdminReportRow[]>([]);
  const [summary, setSummary] = useState<AdminReportSummary | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminReportDetail | null>(null);
  const [note, setNote] = useState('');
  const [hideTarget, setHideTarget] = useState(false);
  const [banAuthor, setBanAuthor] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const [list, counts] = await Promise.all([
        api.adminReports({ status }),
        api.adminReportSummary(),
      ]);
      setRows(list);
      setSummary(counts);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }, [status]);

  useEffect(() => {
    void load();
  }, [load]);

  // PRD §41: the queue updates itself while the tab is open, so a new report
  // never waits for a manual refresh.
  const { on } = useRealtime();
  useEffect(
    () =>
      on('admin.report', () => {
        void load();
      }),
    [on, load],
  );

  const openRow = async (id: string) => {
    if (openId === id) {
      setOpenId(null);
      setDetail(null);
      return;
    }
    setOpenId(id);
    setDetail(null);
    setNote('');
    setHideTarget(false);
    setBanAuthor(false);
    try {
      setDetail(await api.adminReport(id));
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const decide = async (id: string, action: 'CLAIM' | 'RESOLVE' | 'REJECT' | 'REINSTATE') => {
    setBusy(true);
    setError('');
    try {
      await api.adminReportAction(id, {
        action,
        note: note.trim() || undefined,
        hideTarget: action === 'RESOLVE' ? hideTarget : undefined,
        banAuthor: action === 'RESOLVE' ? banAuthor : undefined,
      });
      setOpenId(null);
      setDetail(null);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {REPORT_STATUS_TABS.map((tab) => (
          <button
            key={tab.key}
            onClick={() => setStatus(tab.key)}
            aria-pressed={status === tab.key}
            className={`rounded-full px-3 py-1.5 text-[11px] font-semibold ${
              status === tab.key ? 'bg-coral-500/20 text-coral-400' : 'bg-ink-200 text-ink-600'
            }`}
          >
            {t(tab.label)} {summary ? `· ${summary.counts[tab.key] ?? 0}` : ''}
          </button>
        ))}
        <span className="ml-auto text-[11px] text-ink-500">
          {summary?.oldestOpenHours == null
            ? t('reportSummaryClear')
            : t('reportSummaryOldest').replace('{hours}', String(summary.oldestOpenHours))}
        </span>
      </div>

      {error && <Alert>{error}</Alert>}

      <section className="card divide-y divide-ink-200 overflow-hidden">
        {rows.length === 0 && (
          <p className="px-4 py-8 text-center text-sm text-ink-500">
            {busy ? t('loadingNow') : t('reportSummaryClear')}
          </p>
        )}
        {rows.map((row) => (
          <div key={row.id} className="px-4 py-3">
            <button onClick={() => void openRow(row.id)} className="w-full text-left">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-ink-800">
                    {t(REASON_KEYS[row.reason] ?? 'reportReasonOther')} · {row.targetType}
                  </p>
                  <p className="mt-0.5 text-[11px] text-ink-500">
                    {t('reportByLabel').replace(
                      '{name}',
                      row.reporter?.displayName ?? row.claimant?.name ?? t('reportRightsHolder'),
                    )}{' '}
                    ·{' '}
                    {relativeDate(row.createdAt)}
                    {row.targetReportCount > 1
                      ? ` · ${t('reportCountOnTarget').replace('{count}', String(row.targetReportCount))}`
                      : ''}
                  </p>
                </div>
                <span className="shrink-0 rounded-full bg-ink-200 px-2 py-0.5 text-[10px] font-semibold text-ink-600">
                  {row.status}
                </span>
              </div>
              <div className="mt-1 rounded-lg bg-ink-100 px-2.5 py-1.5">
                {row.targetPreview.kind === 'MISSING' ? (
                  <p className="text-[11px] italic text-ink-500">{t('reportTargetMissing')}</p>
                ) : (
                  <>
                    <p className="truncate text-[11px] font-semibold text-ink-700">
                      {row.targetPreview.title}
                    </p>
                    {row.targetPreview.excerpt && (
                      <p className="line-clamp-2 text-[11px] text-ink-500">
                        {row.targetPreview.excerpt}
                      </p>
                    )}
                  </>
                )}
              </div>
              {row.details && <p className="mt-1 text-xs text-ink-600">{row.details}</p>}
            </button>

            {openId === row.id && (
              <div className="mt-3 space-y-2 rounded-xl border border-ink-300 p-3">
                {detail ? (
                  <>
                    <p className="text-[11px] text-ink-500">
                      {t('reportHistoryTitle')} · {detail.targetReportCount}
                    </p>
                    {detail.history.length === 0 ? (
                      <p className="text-[11px] text-ink-500">{t('reportNoHistory')}</p>
                    ) : (
                      <ul className="space-y-1">
                        {detail.history.map((item) => (
                          <li key={item.id} className="text-[11px] text-ink-600">
                            {t(REASON_KEYS[item.reason] ?? 'reportReasonOther')} · {item.status} ·{' '}
                            {relativeDate(item.createdAt)}
                          </li>
                        ))}
                      </ul>
                    )}
                  </>
                ) : (
                  <Spinner />
                )}

                {detail?.claimant ? (
                  <div className="rounded-lg bg-ink-100 px-2.5 py-2 text-[11px] text-ink-600">
                    <p className="font-semibold text-ink-700">{t('reportClaimTitle')}</p>
                    <p className="mt-0.5">
                      {detail.claimant.name} · {detail.claimant.email}
                    </p>
                    <p className="mt-1 whitespace-pre-wrap text-ink-600">{detail.claimant.statement}</p>
                  </div>
                ) : null}

                {detail?.counterNotice ? (
                  <div className="rounded-lg bg-coral-500/10 px-2.5 py-2 text-[11px] text-ink-600">
                    <p className="font-semibold text-coral-400">{t('reportCounterNoticeTitle')}</p>
                    <p className="mt-1 whitespace-pre-wrap">{detail.counterNotice.statement}</p>
                    <p className="mt-0.5 text-[10px] text-ink-500">
                      {relativeDate(detail.counterNotice.at)}
                    </p>
                  </div>
                ) : null}

                <label className="block text-[11px] text-ink-500" htmlFor={`note-${row.id}`}>
                  {t('reportNoteLabel')}
                </label>
                <textarea
                  id={`note-${row.id}`}
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  rows={2}
                  maxLength={500}
                  className="w-full rounded-lg border border-ink-300 bg-ink-100 px-2.5 py-1.5 text-xs text-ink-900"
                />

                <div className="flex flex-wrap gap-3 text-[11px] text-ink-600">
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={hideTarget}
                      onChange={(event) => setHideTarget(event.target.checked)}
                    />
                    {t('reportHideTarget')}
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={banAuthor}
                      onChange={(event) => setBanAuthor(event.target.checked)}
                    />
                    {t('reportBanAuthor')}
                  </label>
                </div>

                <div className="flex flex-wrap gap-2">
                  {row.status === 'OPEN' && (
                    <button
                      onClick={() => void decide(row.id, 'CLAIM')}
                      disabled={busy}
                      className="btn-quiet px-3 py-1.5 text-[11px]"
                    >
                      {t('reportClaimAction')}
                    </button>
                  )}
                  <button
                    onClick={() => void decide(row.id, 'RESOLVE')}
                    disabled={busy}
                    className="btn-primary px-3 py-1.5 text-[11px]"
                  >
                    {t('reportResolveAction')}
                  </button>
                  <button
                    onClick={() => void decide(row.id, 'REJECT')}
                    disabled={busy}
                    className="btn-ghost px-3 py-1.5 text-[11px]"
                  >
                    {t('reportRejectAction')}
                  </button>
                  {detail?.canReinstate ? (
                    <button
                      onClick={() => void decide(row.id, 'REINSTATE')}
                      disabled={busy}
                      className="btn-quiet px-3 py-1.5 text-[11px]"
                    >
                      {t('reportReinstateAction')}
                    </button>
                  ) : null}
                </div>
              </div>
            )}
          </div>
        ))}
      </section>
    </div>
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
  const [reach, setReach] = useState<number | null>(null);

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

  async function preview() {
    setError('');
    try {
      const { recipients } = await api.adminBroadcastPreview(segment);
      setReach(recipients);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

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
            <button onClick={() => void preview()} className="btn-quiet px-3 py-2 text-xs">
              {t('broadcastPreviewAction')}
            </button>
            <button
              onClick={() => void send()}
              disabled={busy || title.trim().length < 3 || body.trim().length < 3}
              className="btn-primary px-4 py-2 text-xs"
            >
              {t('sendAction')}
            </button>
          </div>
          {reach !== null && (
            <p className="text-[11px] text-ink-500">
              {t('broadcastPreview', { count: reach })}
            </p>
          )}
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
                {row.segment} · {t('broadcastRowMeta', { people: row.recipients })} ·{' '}
                {t('broadcastPushedMeta', { pushed: row.pushed })} · {relativeDate(row.createdAt)}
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
  const [reports, setReports] = useState<AdminUserReportRow[]>([]);
  const [activity, setActivity] = useState<AdminUserActivityRow[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [delta, setDelta] = useState('');
  const [reason, setReason] = useState('');
  const [banReason, setBanReason] = useState('');
  const [banDays, setBanDays] = useState('7');

  const canFinance = canAdmin(role, 'FINANCE');
  const canRoles = canAdmin(role, 'ROLES');
  const canModerate = canAdmin(role, 'MODERATION');

  const load = useCallback(async () => {
    setError('');
    try {
      setDetail(await api.adminUser(id));
      // Reports and the audit trail need MODERATION; support may open the account only.
      if (canModerate) {
        const [reportRows, activityRows] = await Promise.all([
          api.adminUserReports(id),
          api.adminUserActivity(id, { limit: 30 }),
        ]);
        setReports(reportRows);
        setActivity(activityRows);
      }
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [id, canModerate]);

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
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  detail.user.status === 'ACTIVE'
                    ? 'bg-emerald-500/15 text-emerald-400'
                    : detail.user.status === 'SUSPENDED'
                      ? 'bg-amber-500/15 text-amber-400'
                      : detail.user.status === 'BANNED'
                        ? 'bg-coral-500/15 text-coral-400'
                        : 'bg-ink-300 text-ink-500'
                }`}
              >
                {t(
                  detail.user.status === 'ACTIVE'
                    ? 'statusActive'
                    : detail.user.status === 'SUSPENDED'
                      ? 'statusSuspended'
                      : detail.user.status === 'BANNED'
                        ? 'statusBanned'
                        : 'statusDeleted',
                )}
                {detail.user.bannedUntil ? ` · ${t('bannedUntilLabel')} ${detail.user.bannedUntil.slice(0, 10)}` : ''}
              </span>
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

            <p
              className={`rounded-xl px-3 py-2 text-[10px] ${
                detail.user.piiVisible
                  ? 'bg-amber-500/10 text-amber-400'
                  : 'bg-ink-200 text-ink-500'
              }`}
            >
              {detail.user.piiVisible ? t('piiVisibleNotice') : t('piiHiddenNotice')}
            </p>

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

            {canModerate && (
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
                    aria-label={t('suspendDaysField')}
                    className="w-16 rounded-lg border border-ink-300 bg-ink-100 px-2 py-1.5 text-xs text-ink-900"
                  />
                  <span className="self-center text-[10px] text-ink-500">{t('daysLabel')}</span>
                </div>
                <p className="mt-1 text-[10px] text-ink-500">{t('suspendHint')}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    onClick={() =>
                      void run(() =>
                        api.suspendUser(id, {
                          reason: banReason.trim() || t('defaultBanReason'),
                          days: Number(banDays) > 0 ? Number(banDays) : 7,
                        }),
                      )
                    }
                    disabled={busy}
                    className="btn-quiet px-3 py-1.5 text-[11px] text-amber-400"
                  >
                    {t('suspendAction')}
                  </button>
                  <button
                    onClick={() =>
                      void run(() =>
                        api.banUser(id, { reason: banReason.trim() || t('defaultBanReason') }),
                      )
                    }
                    disabled={busy}
                    className="btn-quiet px-3 py-1.5 text-[11px] text-coral-400"
                  >
                    {t('banAction')}
                  </button>
                  <button
                    onClick={() => void run(() => api.unbanUser(id))}
                    disabled={busy}
                    className="btn-ghost px-3 py-1.5 text-[11px]"
                  >
                    {t('unbanAction')}
                  </button>
                </div>
                <p className="mt-1 text-[10px] text-ink-500">{t('banHint')}</p>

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
            )}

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

            {canModerate && (
              <div>
                <p className="mb-1 text-[11px] font-semibold text-ink-700">{t('userReportsTitle')}</p>
                {reports.length === 0 ? (
                  <p className="text-[11px] text-ink-500">{t('noUserReports')}</p>
                ) : (
                  <ul className="max-h-40 space-y-1 overflow-y-auto text-[11px] text-ink-600">
                    {reports.map((report) => (
                      <li key={report.id}>
                        <span className="text-coral-400">{report.reason}</span> · {report.status} ·{' '}
                        {report.reporter?.displayName ?? t('reportRightsHolder')} ·{' '}
                        {relativeDate(report.createdAt)}
                        {report.details ? (
                          <span className="block text-[10px] text-ink-500">{report.details}</span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {canModerate && (
              <div>
                <p className="mb-1 text-[11px] font-semibold text-ink-700">{t('userActivityTitle')}</p>
                {activity.length === 0 ? (
                  <p className="text-[11px] text-ink-500">{t('noUserActivity')}</p>
                ) : (
                  <ul className="max-h-48 space-y-1 overflow-y-auto text-[11px] text-ink-600">
                    {activity.map((row) => (
                      <li key={row.id} className="flex items-start justify-between gap-2">
                        <span className="min-w-0">
                          <span className="text-ink-800">{row.action}</span>
                          {' · '}
                          {row.actor?.displayName ?? t('systemActor')}
                          {' · '}
                          <span className="text-ink-400">
                            {row.side === 'ACTOR' ? t('activitySideActor') : t('activitySideTarget')}
                          </span>
                        </span>
                        <span className="shrink-0 text-[10px] text-ink-400">{relativeDate(row.createdAt)}</span>
                      </li>
                    ))}
                  </ul>
                )}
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
                          <button
                            onClick={() => void toggle(row, !row.active)}
                            disabled={busy}
                            aria-pressed={row.active}
                            className={`chip text-[11px] ${row.active ? '' : 'chip-active'}`}
                          >
                            {row.active ? t('categoryDeactivate') : t('categoryActivate')}
                          </button>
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

const TX_LABEL: Record<string, StringKey> = {
  PURCHASE: 'wTxPurchase',
  UNLOCK: 'wTxUnlock',
  GIFT: 'wTxGift',
  PROMO_BONUS: 'wTxPromo',
  REFUND: 'wTxRefund',
  ADMIN_ADJUSTMENT: 'wTxAdminAdjust',
  PAYOUT: 'wTxPayout',
};

function txLabel(type: string, t: (key: StringKey) => string): string {
  const key = TX_LABEL[type];
  return key ? t(key) : type;
}

/**
 * The coin ledger from the support side (PRD §15): find a movement, see what it
 * points at, record a verdict. Rows are never edited — a wrong balance is fixed
 * with a new ADMIN_ADJUSTMENT row, so the history keeps its own mistakes.
 */
export function WalletPanel() {
  const { t } = usePrefs();
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [rows, setRows] = useState<AdminWalletTransactionView[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(
    async (cursor?: string) => {
      setBusy(true);
      setError('');
      try {
        const page = await api.adminWalletTransactions({
          ...(q.trim() ? { q: q.trim() } : {}),
          ...(type ? { type } : {}),
          ...(cursor ? { cursor } : {}),
          limit: 25,
        });
        setRows((prev) => (cursor ? [...prev, ...page.rows] : page.rows));
        setNextCursor(page.nextCursor);
        setTotal(page.total);
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setBusy(false);
      }
    },
    [q, type],
  );

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="card overflow-hidden">
      <PanelHeader
        title={t('tabWallet')}
        hint={t('admWalletHint')}
        action={<span className="text-[11px] text-ink-500">{t('admWalletTotal', { n: total })}</span>}
      />
      <div className="flex flex-wrap gap-2 px-4 pt-3">
        <input
          value={q}
          onChange={(event) => setQ(event.target.value)}
          placeholder={t('admWalletSearch')}
          className="min-w-0 flex-1 rounded-lg border border-ink-300 bg-ink-100 px-2 py-1.5 text-xs text-ink-900"
        />
        <select
          value={type}
          onChange={(event) => setType(event.target.value)}
          className="rounded-lg border border-ink-300 bg-ink-100 px-2 py-1.5 text-xs text-ink-900"
        >
          <option value="">{t('admWalletAllTypes')}</option>
          {COIN_TX_TYPES.map((option) => (
            <option key={option} value={option}>
              {txLabel(option, t)}
            </option>
          ))}
        </select>
      </div>
      {error && (
        <div className="px-4 pt-3">
          <Alert>{error}</Alert>
        </div>
      )}
      <div className="mt-2 divide-y divide-ink-200">
        {rows.length === 0 && <Empty text={t('admWalletEmpty')} />}
        {rows.map((row) => (
          <Row key={row.id}>
            <button onClick={() => setOpenId(row.id)} className="w-full text-left">
              <div className="flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-ink-800">
                    {txLabel(row.type, t)}
                    {row.review && (
                      <span
                        className={`ml-2 rounded-full px-1.5 py-0.5 text-[9px] font-semibold ${
                          row.review.verdict === 'OK'
                            ? 'bg-emerald-500/15 text-emerald-400'
                            : 'bg-amber-500/15 text-amber-400'
                        }`}
                      >
                        {row.review.verdict === 'OK'
                          ? t('admWalletVerdictOk')
                          : t('admWalletVerdictSuspicious')}
                      </span>
                    )}
                  </p>
                  <p className="truncate text-[11px] text-ink-500">
                    {row.user.displayName} · {row.user.email}
                  </p>
                  <p className="truncate font-mono text-[10px] text-ink-500">{row.id}</p>
                </div>
                <div className="text-right">
                  <p
                    className={`text-sm font-semibold ${
                      row.delta > 0 ? 'text-emerald-400' : 'text-coral-400'
                    }`}
                  >
                    {row.delta > 0 ? '+' : ''}
                    {row.delta}
                  </p>
                  <p className="text-[10px] text-ink-500">{relativeDate(row.createdAt)}</p>
                  <p className="text-[10px] text-ink-500">
                    {t('wBalanceAfter', { balance: row.balanceAfter })}
                  </p>
                </div>
              </div>
            </button>
          </Row>
        ))}
      </div>
      {nextCursor && (
        <div className="px-4 pb-4">
          <button
            onClick={() => void load(nextCursor)}
            disabled={busy}
            className="btn-ghost w-full py-2 text-xs"
          >
            {busy ? t('wProcessing') : t('wLoadMore')}
          </button>
        </div>
      )}
      {openId && (
        <WalletTxDrawer id={openId} onClose={() => setOpenId(null)} onChanged={() => void load()} />
      )}
    </section>
  );
}

function WalletTxDrawer({
  id,
  onClose,
  onChanged,
}: {
  id: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { t } = usePrefs();
  const { user: admin } = useAuth();
  const [detail, setDetail] = useState<AdminWalletTransactionDetailView | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [note, setNote] = useState('');
  const [bonus, setBonus] = useState('');
  const [bonusReason, setBonusReason] = useState('');
  const [delta, setDelta] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [bonusKey, setBonusKey] = useState(() => `bonus-${Date.now()}-${Math.random()}`);
  const [adjustKey, setAdjustKey] = useState(() => `adjust-${Date.now()}-${Math.random()}`);

  const canFinance = canAdmin(admin?.role, 'FINANCE');

  const load = useCallback(async () => {
    try {
      setDetail(await api.adminWalletTransaction(id));
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Runs one admin action and shows what it did; the message comes from the action. */
  async function run(action: () => Promise<string>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      setNotice(await action());
      await load();
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const userId = detail?.transaction.user.id;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/70">
      <button className="flex-1 cursor-default" onClick={onClose} aria-label={t('close')} />
      <aside className="no-scrollbar h-full w-full max-w-md overflow-y-auto border-l border-ink-300 bg-ink-100 p-4">
        <div className="flex items-start justify-between gap-2">
          <h2 className="font-display text-base font-semibold text-ink-900">
            {t('admWalletDetailTitle')}
          </h2>
          <button onClick={onClose} className="text-ink-500" aria-label={t('close')}>
            <span aria-hidden="true">✕</span>
          </button>
        </div>
        {error && (
          <div className="mt-3">
            <Alert>{error}</Alert>
          </div>
        )}
        {notice && (
          <p className="mt-3 rounded-xl bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-400">
            {notice}
          </p>
        )}
        {!detail && <Spinner />}
        {detail && (
          <div className="mt-3 space-y-3">
            <div className="rounded-xl border border-ink-300 p-3">
              <p className="text-sm font-semibold text-ink-800">
                {txLabel(detail.transaction.type, t)} ·{' '}
                <span
                  className={detail.transaction.delta > 0 ? 'text-emerald-400' : 'text-coral-400'}
                >
                  {detail.transaction.delta > 0 ? '+' : ''}
                  {detail.transaction.delta}
                </span>
              </p>
              <p className="mt-1 break-all font-mono text-[10px] text-ink-500">
                {detail.transaction.id}
              </p>
              <p className="mt-1 text-[11px] text-ink-600">
                {t('admWalletUser')}: {detail.transaction.user.displayName} ·{' '}
                {detail.transaction.user.email}
              </p>
              <p className="text-[11px] text-ink-600">
                {relativeDate(detail.transaction.createdAt)} ·{' '}
                {t('wBalanceAfter', { balance: detail.transaction.balanceAfter })}
              </p>
              {detail.transaction.reference && (
                <p className="mt-1 break-all text-[10px] text-ink-500">
                  {detail.transaction.reference}
                </p>
              )}
            </div>

            {detail.order && (
              <div className="rounded-xl border border-ink-300 p-3">
                <p className="text-[11px] font-semibold text-ink-700">{t('admWalletOrder')}</p>
                <p className="mt-1 text-[11px] text-ink-600">
                  {detail.order.provider} · {detail.order.status} ·{' '}
                  {rupees(detail.order.amountInPaise)} ·{' '}
                  {t('coinCount', { count: detail.order.coins })}
                </p>
                <p className="break-all font-mono text-[10px] text-ink-500">{detail.order.id}</p>
              </div>
            )}

            {detail.unlock && (
              <div className="rounded-xl border border-ink-300 p-3">
                <p className="text-[11px] font-semibold text-ink-700">{t('admWalletUnlock')}</p>
                <p className="mt-1 text-[11px] text-ink-600">
                  {detail.unlock.storyTitle} · {detail.unlock.chapterTitle} ·{' '}
                  {t('coinCount', { count: detail.unlock.coinsSpent })}
                </p>
              </div>
            )}

            {detail.gift && (
              <div className="rounded-xl border border-ink-300 p-3">
                <p className="text-[11px] font-semibold text-ink-700">{t('admWalletGift')}</p>
                <p className="mt-1 text-[11px] text-ink-600">
                  {detail.gift.storyTitle} · {detail.gift.label ?? ''} ·{' '}
                  {t('coinCount', { count: detail.gift.coins })}
                </p>
              </div>
            )}

            <div className="rounded-xl border border-ink-300 p-3">
              <p className="text-[11px] font-semibold text-ink-700">{t('admWalletReview')}</p>
              {detail.transaction.review && (
                <p className="mt-1 text-[11px] text-ink-600">
                  {detail.transaction.review.verdict === 'OK'
                    ? t('admWalletVerdictOk')
                    : t('admWalletVerdictSuspicious')}
                  {detail.transaction.review.note ? ` · ${detail.transaction.review.note}` : ''} ·{' '}
                  {relativeDate(detail.transaction.review.at)}
                </p>
              )}
              <input
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder={t('admWalletNote')}
                className="mt-2 w-full rounded-lg border border-ink-300 bg-ink-100 px-2 py-1.5 text-xs text-ink-900"
              />
              <div className="mt-2 flex gap-2">
                <button
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await api.reviewWalletTransaction(id, {
                        verdict: 'OK',
                        ...(note.trim() ? { note: note.trim() } : {}),
                      });
                      return t('admWalletReviewDone');
                    })
                  }
                  className="btn-ghost flex-1 py-1.5 text-[11px]"
                >
                  {t('admWalletVerdictOk')}
                </button>
                <button
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await api.reviewWalletTransaction(id, {
                        verdict: 'SUSPICIOUS',
                        ...(note.trim() ? { note: note.trim() } : {}),
                      });
                      return t('admWalletReviewDone');
                    })
                  }
                  className="btn-ghost flex-1 py-1.5 text-[11px] text-amber-400"
                >
                  {t('admWalletVerdictSuspicious')}
                </button>
              </div>
            </div>

            {canFinance && userId && (
              <>
                <div className="rounded-xl border border-ink-300 p-3">
                  <p className="text-[11px] font-semibold text-ink-700">{t('admWalletBonus')}</p>
                  <div className="mt-2 flex gap-2">
                    <input
                      value={bonus}
                      onChange={(event) => setBonus(event.target.value)}
                      inputMode="numeric"
                      placeholder={t('admWalletBonusCoins')}
                      className="w-20 rounded-lg border border-ink-300 bg-ink-100 px-2 py-1.5 text-xs text-ink-900"
                    />
                    <input
                      value={bonusReason}
                      onChange={(event) => setBonusReason(event.target.value)}
                      placeholder={t('admWalletBonusReason')}
                      className="min-w-0 flex-1 rounded-lg border border-ink-300 bg-ink-100 px-2 py-1.5 text-xs text-ink-900"
                    />
                  </div>
                  <button
                    disabled={busy}
                    onClick={() => {
                      const coins = Number(bonus);
                      if (!Number.isInteger(coins) || coins < 1 || bonusReason.trim().length < 3) {
                        setError(t('admWalletReasonNeeded'));
                        return;
                      }
                      void run(async () => {
                        const result = await api.adminBonusCoins(userId, {
                          coins,
                          reason: bonusReason.trim(),
                          idempotencyKey: bonusKey,
                        });
                        setBonus('');
                        setBonusKey(`bonus-${Date.now()}-${Math.random()}`);
                        return t('admWalletBonusDone', { coins, balance: result.coinBalance });
                      });
                    }}
                    className="btn-ghost mt-2 w-full py-1.5 text-[11px]"
                  >
                    {t('admWalletBonus')}
                  </button>
                </div>

                <div className="rounded-xl border border-ink-300 p-3">
                  <p className="text-[11px] font-semibold text-ink-700">{t('admWalletAdjust')}</p>
                  <div className="mt-2 flex gap-2">
                    <input
                      value={delta}
                      onChange={(event) => setDelta(event.target.value)}
                      inputMode="numeric"
                      placeholder={t('admWalletAdjustDelta')}
                      className="w-20 rounded-lg border border-ink-300 bg-ink-100 px-2 py-1.5 text-xs text-ink-900"
                    />
                    <input
                      value={reason}
                      onChange={(event) => setReason(event.target.value)}
                      placeholder={t('admWalletAdjustReason')}
                      className="min-w-0 flex-1 rounded-lg border border-ink-300 bg-ink-100 px-2 py-1.5 text-xs text-ink-900"
                    />
                  </div>
                  <button
                    disabled={busy}
                    onClick={() => {
                      const amount = Number(delta);
                      if (!Number.isInteger(amount) || amount === 0 || reason.trim().length < 3) {
                        setError(t('admWalletReasonNeeded'));
                        return;
                      }
                      void run(async () => {
                        const result = await api.adminAdjustCoins(userId, {
                          delta: amount,
                          reason: reason.trim(),
                          idempotencyKey: adjustKey,
                        });
                        setDelta('');
                        setAdjustKey(`adjust-${Date.now()}-${Math.random()}`);
                        return t('admWalletAdjustDone', { balance: result.coinBalance });
                      });
                    }}
                    className="btn-ghost mt-2 w-full py-1.5 text-[11px]"
                  >
                    {t('admWalletAdjust')}
                  </button>
                </div>
              </>
            )}

            <div className="rounded-xl border border-ink-300 p-3">
              <p className="text-[11px] font-semibold text-ink-700">{t('admWalletNeighbours')}</p>
              <ul className="mt-1 space-y-1">
                {detail.neighbours.length === 0 && (
                  <li className="text-[11px] text-ink-500">{t('admWalletNeighboursEmpty')}</li>
                )}
                {detail.neighbours.map((row) => (
                  <li key={row.id} className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="truncate text-ink-600">
                      {txLabel(row.type, t)} · {relativeDate(row.createdAt)}
                    </span>
                    <span className={row.delta > 0 ? 'text-emerald-400' : 'text-coral-400'}>
                      {row.delta > 0 ? '+' : ''}
                      {row.delta} → {row.balanceAfter}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-xl border border-ink-300 p-3">
              <p className="text-[11px] font-semibold text-ink-700">{t('admWalletAudit')}</p>
              <ul className="mt-1 space-y-1">
                {detail.audit.length === 0 && (
                  <li className="text-[11px] text-ink-500">{t('admWalletNoContext')}</li>
                )}
                {detail.audit.map((entry) => (
                  <li key={entry.id} className="text-[11px] text-ink-600">
                    {entry.action} · {relativeDate(entry.createdAt)}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}

/**
 * Groups are opened by readers, so staff get one screen to freeze a room that
 * broke the rules. Suspending keeps the history and tells the owner why.
 */
export function GroupsPanel() {
  const { t } = usePrefs();
  const [rows, setRows] = useState<AdminGroupRow[] | null>(null);
  const [status, setStatus] = useState<'ACTIVE' | 'SUSPENDED' | 'ALL'>('ACTIVE');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try {
      setRows(await api.adminGroups(status));
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [status]);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(id: string, action: 'SUSPEND' | 'REINSTATE') {
    setBusy(true);
    try {
      await api.adminGroupAction(id, action, notes[id]?.trim() || undefined);
      setNotes((current) => ({ ...current, [id]: '' }));
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card p-4">
      <PanelHeader title={t('tabGroups')} hint={t('adminGroupsHint')} />
      <div className="mt-3 flex flex-wrap gap-1.5 px-4">
        {(['ACTIVE', 'SUSPENDED', 'ALL'] as const).map((option) => (
          <button
            key={option}
            onClick={() => setStatus(option)}
            className={`rounded-full px-3 py-1 text-[11px] ${
              status === option ? 'bg-saffron-500 text-night-950' : 'bg-ink-200 text-ink-700'
            }`}
          >
            {option === 'ALL'
              ? t('seeAll')
              : option === 'ACTIVE'
                ? t('adminGroupActiveTag')
                : t('adminGroupSuspendedTag')}
          </button>
        ))}
      </div>

      {error && <p className="px-4 pt-2 text-xs text-coral-400">{error}</p>}
      {!rows ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <p className="px-4 py-8 text-center text-sm text-ink-500">{t('adminNoGroups')}</p>
      ) : (
        <div className="mt-3 divide-y divide-ink-200">
          {rows.map((row) => (
            <div key={row.id} className="px-4 py-3">
              <div className="flex items-start gap-3">
                {row.avatarUrl ? (
                  <img src={row.avatarUrl} alt="" className="h-9 w-9 rounded-full object-cover" />
                ) : (
                  <span className="grid h-9 w-9 place-items-center rounded-full bg-ink-200 text-[12px] font-semibold text-ink-700">
                    {row.name.slice(0, 1)}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-ink-900">
                    {row.name}
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] ${
                        row.status === 'SUSPENDED'
                          ? 'bg-coral-500/15 text-coral-500'
                          : 'bg-emerald-500/15 text-emerald-600'
                      }`}
                    >
                      {row.status === 'SUSPENDED'
                        ? t('adminGroupSuspendedTag')
                        : t('adminGroupActiveTag')}
                    </span>
                    {row.openReports > 0 && (
                      <span className="rounded-full bg-saffron-500/20 px-2 py-0.5 text-[10px] text-saffron-700">
                        {t('adminGroupReportsCount', { count: row.openReports })}
                      </span>
                    )}
                  </p>
                  <p className="mt-0.5 text-[11px] text-ink-500">
                    {t('adminGroupMembersCount', { count: row.memberCount })}
                    {' · '}
                    {t('adminGroupMessagesCount', { count: row.messageCount })}
                    {row.owner ? ` · ${row.owner.displayName}` : ''}
                  </p>
                  {row.description && (
                    <p className="mt-0.5 line-clamp-2 text-[11px] text-ink-500">{row.description}</p>
                  )}
                  {row.suspendedReason && (
                    <p className="mt-0.5 text-[11px] text-coral-400">{row.suspendedReason}</p>
                  )}
                </div>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <input
                  value={notes[row.id] ?? ''}
                  onChange={(event) =>
                    setNotes((current) => ({ ...current, [row.id]: event.target.value }))
                  }
                  placeholder={t('adminGroupSuspendNote')}
                  maxLength={500}
                  className="field max-w-xs !py-1.5 text-[11px]"
                />
                {row.status === 'SUSPENDED' ? (
                  <button
                    onClick={() => void act(row.id, 'REINSTATE')}
                    disabled={busy}
                    className="btn-primary px-3 py-1.5 text-[11px]"
                  >
                    {t('adminGroupReinstate')}
                  </button>
                ) : (
                  <button
                    onClick={() => void act(row.id, 'SUSPEND')}
                    disabled={busy}
                    className="btn-ghost px-3 py-1.5 text-[11px] text-coral-500"
                  >
                    {t('adminGroupSuspend')}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/** PRD §28: the weights the ranker uses, the synonym groups, and the misses. */
export function SearchPanel() {
  const { t } = usePrefs();
  const [ranking, setRanking] = useState<SearchRankingView | null>(null);
  const [synonyms, setSynonyms] = useState<SearchSynonymView[]>([]);
  const [insights, setInsights] = useState<SearchInsights | null>(null);
  const [draft, setDraft] = useState({ term: '', expansion: '' });
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [weights, groups, numbers] = await Promise.all([
        api.adminSearchRanking(),
        api.adminSearchSynonyms(),
        api.adminSearchInsights(),
      ]);
      setRanking(weights);
      setSynonyms(groups);
      setInsights(numbers);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const signals = [
    ['title', 'searchWeightTitle'],
    ['description', 'searchWeightDescription'],
    ['tags', 'searchWeightTags'],
    ['author', 'searchWeightAuthor'],
    ['popularity', 'searchWeightPopularity'],
    ['recency', 'searchWeightRecency'],
    ['completion', 'searchWeightCompletion'],
  ] as const;

  async function save() {
    if (!ranking) return;
    setBusy(true);
    setError('');
    setNote('');
    try {
      setRanking(
        await api.updateAdminSearchRanking({
          title: ranking.title,
          description: ranking.description,
          tags: ranking.tags,
          author: ranking.author,
          popularity: ranking.popularity,
          recency: ranking.recency,
          completion: ranking.completion,
        }),
      );
      setNote(t('searchWeightsSaved'));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    setBusy(true);
    setError('');
    setNote('');
    try {
      setRanking(await api.updateAdminSearchRanking({ ...DEFAULT_SEARCH_RANKING }));
      setNote(t('searchWeightsSaved'));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function addSynonym() {
    const term = draft.term.trim();
    const expansion = draft.expansion
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    if (!term || expansion.length === 0) return;
    setBusy(true);
    setError('');
    try {
      await api.createAdminSearchSynonym({ term, expansion });
      setDraft({ term: '', expansion: '' });
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function removeSynonym(id: string) {
    setBusy(true);
    try {
      await api.deleteAdminSearchSynonym(id);
      setSynonyms((rows) => rows.filter((row) => row.id !== id));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (!ranking) return error ? <Alert>{error}</Alert> : <Spinner />;

  return (
    <section className="space-y-3">
      <div className="card">
        <PanelHeader
          title={t('searchAdminTitle')}
          hint={t('searchAdminHint')}
          action={
            <span className="chip">
              {t('searchEngineLabel')}:{' '}
              {t(insights?.engine === 'opensearch' ? 'searchEngineOpenSearch' : 'searchEngineSql')}
            </span>
          }
        />
        {error && <div className="px-4 pt-3"><Alert>{error}</Alert></div>}
        {note && <p className="px-4 pt-3 text-[11px] text-mint-400">{note}</p>}
        <div className="mt-3 grid gap-2 px-4 sm:grid-cols-2 lg:grid-cols-4">
          {signals.map(([key, label]) => (
            <label key={key} className="text-[11px] text-ink-600">
              {t(label)}
              <input
                type="number"
                min={0}
                max={1000}
                value={ranking[key]}
                disabled={busy}
                onChange={(event) =>
                  setRanking({ ...ranking, [key]: Number(event.target.value) })
                }
                className="field mt-1 text-[12px]"
              />
            </label>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-2 px-4 pb-4">
          <button onClick={() => void save()} disabled={busy} className="btn-primary text-[12px]">
            {t('searchWeightsSave')}
          </button>
          <button onClick={() => void reset()} disabled={busy} className="chip">
            {t('searchWeightsReset')}
          </button>
        </div>
      </div>

      <div className="card">
        <PanelHeader title={t('searchInsightsTitle')} hint={t('searchInsightsSearches')} />
        <div className="mt-3 grid gap-3 px-4 pb-4 sm:grid-cols-2">
          <div>
            <p className="text-[11px] text-ink-500">{t('searchInsightsSearches')}</p>
            <p className="text-lg font-semibold text-ink-900">{insights?.searches ?? 0}</p>
            <p className="mt-1 text-[11px] text-ink-500">
              {t('searchInsightsEmptyCount')}: {insights?.empty ?? 0}
            </p>
          </div>
          <div>
            <p className="text-[11px] text-ink-500">{t('searchInsightsTop')}</p>
            <ul className="mt-1 space-y-0.5">
              {(insights?.topQueries ?? []).map((row) => (
                <li key={row.query} className="flex justify-between text-[12px] text-ink-800">
                  <span className="truncate">{row.query}</span>
                  <span className="text-ink-500">{row.count}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="sm:col-span-2">
            <p className="text-[11px] text-ink-500">{t('searchInsightsEmpty')}</p>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {(insights?.emptyQueries ?? []).map((row) => (
                <span key={row.query} className="chip">
                  {row.query} · {row.count}
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="card">
        <PanelHeader title={t('searchSynonymsTitle')} hint={t('searchAdminHint')} />
        <ul className="mt-2 divide-y divide-ink-200">
          {synonyms.map((row) => (
            <li key={row.id} className="flex items-center justify-between gap-2 px-4 py-2">
              <p className="min-w-0 text-[12px] text-ink-900">
                <span className="font-semibold">{row.term}</span>
                <span className="text-ink-500"> → {row.expansion.join(', ')}</span>
              </p>
              <button
                onClick={() => void removeSynonym(row.id)}
                disabled={busy}
                className="text-[11px] text-coral-500"
              >
                {t('searchSynonymDelete')}
              </button>
            </li>
          ))}
        </ul>
        <div className="grid gap-2 px-4 py-3 sm:grid-cols-2">
          <input
            value={draft.term}
            onChange={(event) => setDraft({ ...draft, term: event.target.value })}
            placeholder={t('searchSynonymTerm')}
            maxLength={60}
            className="field text-[12px]"
          />
          <input
            value={draft.expansion}
            onChange={(event) => setDraft({ ...draft, expansion: event.target.value })}
            placeholder={t('searchSynonymExpansion')}
            maxLength={240}
            className="field text-[12px]"
          />
        </div>
        <div className="px-4 pb-4">
          <button onClick={() => void addSynonym()} disabled={busy} className="chip">
            {t('searchSynonymAdd')}
          </button>
        </div>
      </div>
    </section>
  );
}

/** PRD §29: the weights, the fairness levers and what the rails actually served. */
export function RecommendationsPanel() {
  const { t } = usePrefs();
  const [rules, setRules] = useState<RecommendationRuleView | null>(null);
  const [insights, setInsights] = useState<RecommendationInsights | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [live, report] = await Promise.all([
        api.adminRecommendationRules(),
        api.adminRecommendationInsights({ days: 7 }),
      ]);
      setRules(live);
      setInsights(report);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const fields = [
    ['historyWeight', 'forYouWeightHistory'],
    ['categoryWeight', 'forYouWeightCategory'],
    ['languageWeight', 'forYouWeightLanguage'],
    ['trendingWeight', 'forYouWeightTrending'],
    ['newWriterBoost', 'forYouWeightNewWriter'],
    ['newWriterDays', 'forYouNewWriterDays'],
    ['explorationPercent', 'forYouExploration'],
    ['maxPerAuthor', 'forYouMaxPerAuthor'],
    ['diversityPercent', 'forYouDiversity'],
    ['trendingWindowDays', 'forYouTrendingWindow'],
  ] as const;

  async function save() {
    if (!rules) return;
    setBusy(true);
    setError('');
    setNote('');
    try {
      setRules(
        await api.updateAdminRecommendationRules({
          enabledRails: rules.enabledRails,
          historyWeight: rules.historyWeight,
          categoryWeight: rules.categoryWeight,
          languageWeight: rules.languageWeight,
          trendingWeight: rules.trendingWeight,
          newWriterBoost: rules.newWriterBoost,
          newWriterDays: rules.newWriterDays,
          explorationPercent: rules.explorationPercent,
          maxPerAuthor: rules.maxPerAuthor,
          diversityPercent: rules.diversityPercent,
          trendingWindowDays: rules.trendingWindowDays,
        }),
      );
      setNote(t('forYouRulesSaved'));
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    setBusy(true);
    setError('');
    setNote('');
    try {
      setRules(await api.updateAdminRecommendationRules({ ...DEFAULT_RECOMMENDATION_RULES }));
      setNote(t('forYouRulesSaved'));
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function toggleRail(id: RecommendationRailId) {
    if (!rules) return;
    const on = rules.enabledRails.includes(id);
    const next = on ? rules.enabledRails.filter((row) => row !== id) : [...rules.enabledRails, id];
    // The server refuses an empty list; keep the last rail switched on here too.
    if (next.length === 0) return;
    setRules({ ...rules, enabledRails: next });
  }

  if (!rules) return error ? <Alert>{error}</Alert> : <Spinner />;

  const percent = (value: number) => `${Math.round(value * 100)}%`;

  return (
    <section className="space-y-3">
      <div className="card">
        <PanelHeader
          title={t('forYouAdminTitle')}
          hint={t('forYouAdminHint')}
          action={
            rules.updatedByName ? (
              <span className="chip">
                {rules.updatedByName}
                {rules.updatedAt ? ` · ${new Date(rules.updatedAt).toLocaleDateString()}` : ''}
              </span>
            ) : undefined
          }
        />
        {error && <div className="px-4 pt-3"><Alert>{error}</Alert></div>}
        {note && <p className="px-4 pt-3 text-[11px] text-mint-400">{note}</p>}

        <div className="mt-3 grid gap-2 px-4 sm:grid-cols-2 lg:grid-cols-5">
          {fields.map(([key, label]) => (
            <label key={key} className="text-[11px] text-ink-600">
              {t(label)}
              <input
                type="number"
                min={0}
                max={key === 'newWriterDays' ? 365 : 100}
                value={rules[key]}
                disabled={busy}
                onChange={(event) => setRules({ ...rules, [key]: Number(event.target.value) })}
                className="field mt-1 text-[12px]"
              />
            </label>
          ))}
        </div>

        <div className="mt-3 px-4">
          <p className="text-[11px] text-ink-600">{t('forYouRails')}</p>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {RECOMMENDATION_RAILS.map((id) => {
              const on = rules.enabledRails.includes(id);
              return (
                <button
                  key={id}
                  onClick={() => toggleRail(id)}
                  disabled={busy}
                  className={on ? 'chip border-saffron-500/40 text-saffron-600' : 'chip opacity-60'}
                >
                  {t(RAIL_LABELS[id])}
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-3 flex flex-wrap gap-2 px-4 pb-4">
          <button onClick={() => void save()} disabled={busy} className="btn-primary text-[12px]">
            {t('forYouSaveRules')}
          </button>
          <button onClick={() => void reset()} disabled={busy} className="chip">
            {t('forYouResetRules')}
          </button>
        </div>
      </div>

      <div className="card">
        <PanelHeader title={t('forYouInsights')} hint={t('forYouInsightsWindow')} />
        <div className="mt-3 grid gap-3 px-4 pb-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <p className="text-[11px] text-ink-500">{t('forYouInsightsImpressions')}</p>
            <p className="text-lg font-semibold text-ink-900">{insights?.impressions ?? 0}</p>
          </div>
          <div>
            <p className="text-[11px] text-ink-500">{t('forYouInsightsReaders')}</p>
            <p className="text-lg font-semibold text-ink-900">{insights?.readers ?? 0}</p>
          </div>
          <div>
            <p className="text-[11px] text-ink-500">{t('forYouInsightsNewWriterShare')}</p>
            <p className="text-lg font-semibold text-ink-900">
              {percent(insights?.newWriterShare ?? 0)}
            </p>
          </div>
          <div>
            <p className="text-[11px] text-ink-500">{t('forYouInsightsDiversity')}</p>
            <p className="text-lg font-semibold text-ink-900">{percent(insights?.diversity ?? 0)}</p>
          </div>
        </div>
        {(insights?.rails.length ?? 0) > 0 && (
          <ul className="divide-y divide-ink-900/5 px-4 pb-4">
            {insights?.rails.map((row) => (
              <li key={row.rail} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                <span className="text-[12px] text-ink-800">{t(RAIL_LABELS[row.rail])}</span>
                <span className="text-[11px] text-ink-500">
                  {row.impressions} · {t('forYouInsightsAuthors')}: {row.authors} ·{' '}
                  {t('forYouInsightsNewWriterShare')}: {percent(row.newWriterShare)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/** Rail ids to their i18n titles; the reader screen uses the same keys. */
const RAIL_LABELS = {
  forYou: 'forYouRailForYou',
  fromHistory: 'forYouRailHistory',
  favoriteCategories: 'forYouRailCategories',
  preferredLanguages: 'forYouRailLanguages',
  trending: 'forYouRailTrending',
  newWriters: 'forYouRailNewWriters',
} as const;

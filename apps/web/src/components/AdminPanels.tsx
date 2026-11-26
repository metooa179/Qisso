import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AdminBroadcastRow,
  AdminChatRow,
  AdminCommentRow,
  AdminSettlementRow,
  AdminSystemView,
  AdminUserDetail,
  AdminWriterRow,
  AdminAuditRow,
} from '@qisso/shared';
import { ROLES } from '@qisso/shared';
import { Icon } from './Icon';
import { Alert, Spinner } from './UI';
import { api, errorMessage } from '../lib/api';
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
      <PanelHeader title="ऑडिट ट्रेल" hint="किसने क्या बदला — निलंबन, भूमिका, भुगतान, KYC" />
      <div className="mt-3 flex items-center gap-2 px-4">
        <div className="flex flex-1 items-center gap-2 rounded-full border border-ink-300 bg-ink-100 px-3 py-2">
          <Icon name="search" size={14} className="text-ink-500" />
          <input
            value={action}
            onChange={(event) => setAction(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void load(action.trim());
            }}
            placeholder="ACTION से छाँटें, जैसे USER_SUSPENDED"
            className="w-full bg-transparent text-xs text-ink-900 placeholder:text-ink-400 focus:outline-none"
          />
        </div>
        <button onClick={() => void load(action.trim())} className="btn-ghost px-3 py-1.5 text-[11px]">
          छाँटें
        </button>
      </div>
      {error && <div className="px-4 pt-3"><Alert>{error}</Alert></div>}
      <div className="mt-2 divide-y divide-ink-200">
        {loading && <div className="px-4 py-6"><Spinner /></div>}
        {!loading && rows.length === 0 && <Empty text="इस फ़िल्टर पर कोई गतिविधि नहीं।" />}
        {rows.map((row) => (
          <Row key={row.id}>
            <div className="flex items-start gap-2">
              <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-ink-200 text-ink-600">
                <Icon name="shield" size={12} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-ink-800">{row.action}</p>
                <p className="truncate text-[11px] text-ink-500">
                  {row.actor?.displayName ?? 'सिस्टम'} · {row.targetType} {row.targetId.slice(0, 10)}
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
        title="टिप्पणी व चैट"
        hint="रिपोर्ट किए गए संदेश यहाँ से छिपाएँ या देखें"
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
                {item === 'comments' ? 'टिप्पणियाँ' : 'चैट'}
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
            placeholder="संदेश का हिस्सा लिखें"
            className="w-full bg-transparent text-xs text-ink-900 placeholder:text-ink-400 focus:outline-none"
          />
        </div>
        <button onClick={() => void load(query.trim(), view)} className="btn-ghost px-3 py-1.5 text-[11px]">
          खोजें
        </button>
      </div>
      {error && <div className="px-4 pt-3"><Alert>{error}</Alert></div>}

      <div className="mt-2 divide-y divide-ink-200">
        {view === 'comments' &&
          (comments.length === 0 ? (
            <Empty text="कोई टिप्पणी नहीं मिली।" />
          ) : (
            comments.map((row) => (
              <Row key={row.id}>
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-ink-800">{row.body}</p>
                    <p className="truncate text-[11px] text-ink-500">
                      {row.user.displayName} · {row.story.title}
                      {row.reports > 0 ? ` · ${row.reports} रिपोर्ट` : ''}
                    </p>
                  </div>
                  <button
                    onClick={() => void toggle(row)}
                    disabled={busy}
                    className={`shrink-0 rounded-full px-3 py-1.5 text-[10px] font-semibold ${
                      row.hidden ? 'bg-emerald-500/15 text-emerald-400' : 'bg-coral-500/15 text-coral-400'
                    }`}
                  >
                    {row.hidden ? 'वापस दिखाएँ' : 'छिपाएँ'}
                  </button>
                </div>
              </Row>
            ))
          ))}
        {view === 'chat' &&
          (chat.length === 0 ? (
            <Empty text="कोई चैट संदेश नहीं मिला।" />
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
      <PanelHeader title="लेखक लीडरबोर्ड" hint="पाठ, फ़ॉलोअर, कमाई — प्रोमोशन के लिए" />
      {error && <div className="px-4 pt-3"><Alert>{error}</Alert></div>}
      <div className="mt-2 divide-y divide-ink-200">
        {rows.length === 0 && <Empty text="अभी कोई लेखक डेटा नहीं।" />}
        {rows.map((row, position) => (
          <Row key={row.id}>
            <div className="flex items-center gap-3">
              <span className="w-5 shrink-0 font-display text-base text-ink-400">{position + 1}</span>
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1 truncate text-sm text-ink-800">
                  {row.displayName}
                  {row.badge && (
                    <span className="rounded-full bg-gold-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-gold-400">
                      लेखक
                    </span>
                  )}
                </p>
                <p className="truncate text-[11px] text-ink-500">{row.email}</p>
              </div>
              <div className="text-right text-[11px] text-ink-600">
                <p>{compactNumber(row.reads)} पाठ</p>
                <p>{compactNumber(row.followers)} फ़ॉलोअर</p>
                <p className="text-gold-400">{row.earnedCoins} कॉइन</p>
              </div>
            </div>
          </Row>
        ))}
      </div>
    </section>
  );
}

export function SettlementsPanel() {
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
        title="सेटलमेंट लॉग"
        hint="हर रन दर्ज होता है, चाहे कोई भुगतान न बना हो"
        action={
          <div className="flex gap-2">
            <button onClick={() => void download('payouts')} className="btn-ghost px-3 py-1.5 text-[11px]">
              <Icon name="download" size={12} /> पेआउट CSV
            </button>
            <button onClick={() => void download('tds')} className="btn-ghost px-3 py-1.5 text-[11px]">
              <Icon name="download" size={12} /> TDS 194J
            </button>
          </div>
        }
      />
      {error && <div className="px-4 pt-3"><Alert>{error}</Alert></div>}
      <div className="mt-2 divide-y divide-ink-200">
        {rows.length === 0 && <Empty text="कोई सेटलमेंट रन नहीं।" />}
        {rows.map((row) => (
          <Row key={row.id}>
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <p className="text-sm text-ink-800">
                  {row.period} · {row.trigger === 'MANUAL' ? 'मैन्युअल' : 'शेड्यूल्ड'}
                </p>
                <p className="text-[11px] text-ink-500">
                  {row.payoutCount} भुगतान · {row.skipped} छोड़े · शुरू {relativeDate(row.startedAt)}
                  {row.finishedAt ? ` · पूरा ${relativeDate(row.finishedAt)}` : ' · चल रहा है'}
                </p>
                {row.failure && <p className="mt-1 text-[11px] text-coral-400">{row.failure}</p>}
              </div>
              <div className="text-right text-[11px]">
                <p className="text-gold-400">{row.netCoins} कॉइन</p>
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
      setResult(`${sent.recipients} लोगों तक भेजा गया · ${sent.pushed} डिवाइस पर पुश`);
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
        <PanelHeader title="घोषणा भेजें" hint="चुने हुए समूह के इनबॉक्स में जाएगी, और पुश भी" />
        <div className="mt-3 space-y-2 px-4 pb-1">
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="शीर्षक"
            className="w-full rounded-xl border border-ink-300 bg-ink-100 px-3 py-2 text-sm text-ink-900 placeholder:text-ink-400 focus:outline-none"
          />
          <textarea
            value={body}
            onChange={(event) => setBody(event.target.value)}
            placeholder="संदेश"
            rows={3}
            className="w-full rounded-xl border border-ink-300 bg-ink-100 px-3 py-2 text-sm text-ink-900 placeholder:text-ink-400 focus:outline-none"
          />
          <div className="flex flex-wrap gap-2">
            <input
              value={href}
              onChange={(event) => setHref(event.target.value)}
              placeholder="लिंक (वैकल्पिक) /story/..."
              className="min-w-0 flex-1 rounded-xl border border-ink-300 bg-ink-100 px-3 py-2 text-xs text-ink-900 placeholder:text-ink-400 focus:outline-none"
            />
            <select
              value={segment}
              onChange={(event) => setSegment(event.target.value)}
              className="rounded-xl border border-ink-300 bg-ink-100 px-3 py-2 text-xs text-ink-900"
            >
              <option value="all">सभी</option>
              <option value="writers">लेखक</option>
              <option value="readers">पाठक</option>
              <option value="language:hi">हिंदी</option>
              <option value="language:en">English</option>
              <option value="tier:GOLD">गोल्ड सदस्य</option>
              <option value="tier:DIAMOND">डायमंड सदस्य</option>
            </select>
            <button
              onClick={() => void send()}
              disabled={busy || title.trim().length < 3 || body.trim().length < 3}
              className="btn-primary px-4 py-2 text-xs"
            >
              भेजें
            </button>
          </div>
          {result && <Alert tone="info">{result}</Alert>}
          {error && <Alert>{error}</Alert>}
        </div>
      </div>

      <div className="card overflow-hidden">
        <PanelHeader title="पिछली घोषणाएँ" />
        <div className="mt-2 divide-y divide-ink-200">
          {rows.length === 0 && <Empty text="अभी कोई घोषणा नहीं भेजी गई।" />}
          {rows.map((row) => (
            <Row key={row.id}>
              <p className="text-sm text-ink-800">{row.title}</p>
              <p className="text-[11px] text-ink-500">
                {row.segment} · {row.recipients} लोग · {relativeDate(row.createdAt)}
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
          ? 'टेस्ट अलर्ट भेज दिया गया।'
          : 'ALERT_WEBHOOK_URL सेट नहीं है — अलर्ट कहीं नहीं जाएगा।',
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
    ['उपयोगकर्ता', view.counts.users],
    ['निलंबित', view.counts.banned],
    ['लेखक', view.counts.writers],
    ['कहानियाँ', view.counts.stories],
    ['अध्याय', view.counts.chapters],
    ['समीक्षा बाक़ी', view.counts.pendingReview],
    ['खुली रिपोर्ट', view.counts.openReports],
    ['KYC बाक़ी', view.counts.pendingKyc],
    ['पेआउट बाक़ी', view.counts.pendingPayouts],
    ['पुश डिवाइस', view.counts.pushDevices],
    ['ईमेल सत्यापित', view.counts.emailVerified],
  ];

  return (
    <section className="space-y-3">
      <div className="card p-4">
        <PanelHeader
          title="सिस्टम स्थिति"
          hint={`${view.environment} · ${view.databaseProvider} · v${view.version}`}
          action={
            <button onClick={() => void testAlert()} disabled={busy} className="btn-ghost px-3 py-1.5 text-[11px]">
              अलर्ट टेस्ट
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
              {key} {on ? 'चालू' : 'बंद'}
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
          आख़िरी सेटलमेंट:{' '}
          {view.lastSettlement
            ? `${view.lastSettlement.period} · ${view.lastSettlement.payoutCount} भुगतान · ${relativeDate(view.lastSettlement.startedAt)}`
            : 'अभी तक कोई नहीं'}
        </p>
        <p className="mt-1 text-[11px] text-ink-500">
          शेड्यूलर हर {view.settlementIntervalHours} घंटे में जाँचता है
        </p>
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
  const [detail, setDetail] = useState<AdminUserDetail | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [delta, setDelta] = useState('');
  const [reason, setReason] = useState('');
  const [banReason, setBanReason] = useState('');
  const [banDays, setBanDays] = useState('7');

  const canFinance = role === 'FINANCE' || role === 'ADMIN';
  const canSystem = role === 'ADMIN';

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
            <p className="text-[10px] uppercase tracking-[0.18em] text-gold-400">अकाउंट 360</p>
            <h2 className="truncate font-display text-lg font-semibold text-ink-900">
              {detail?.user.displayName ?? 'लोड हो रहा है…'}
            </h2>
            <p className="truncate text-[11px] text-ink-500">{detail?.user.email}</p>
          </div>
          <button onClick={onClose} className="btn-quiet px-3 py-1.5 text-[11px]">
            बंद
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
                  निलंबित {detail.user.bannedUntil ? `· ${detail.user.bannedUntil.slice(0, 10)}` : ''}
                </span>
              )}
              {detail.user.emailVerified && (
                <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-400">ईमेल ✓</span>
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
                <p className="text-[10px] text-ink-400">वॉलेट</p>
                <p className="font-display text-base text-gold-400">{detail.wallet.coinBalance}</p>
              </div>
              <div className="stat-tile">
                <p className="text-[10px] text-ink-400">कमाई</p>
                <p className="font-display text-base text-ink-900">{detail.counts.earnings}</p>
              </div>
              <div className="stat-tile">
                <p className="text-[10px] text-ink-400">रिपोर्ट</p>
                <p className="font-display text-base text-ink-900">{detail.counts.reportsAgainst}</p>
              </div>
            </div>

            <p className="text-[11px] text-ink-500">
              {detail.counts.stories} कहानी · {detail.counts.chapters} अध्याय · {detail.counts.comments} टिप्पणी ·{' '}
              {detail.counts.unlocks} अनलॉक · {detail.counts.reportsFiled} उसकी रिपोर्ट
            </p>

            {detail.user.banReason && (
              <p className="rounded-xl bg-coral-500/10 px-3 py-2 text-[11px] text-coral-400">
                अंतिम निलंबन कारण: {detail.user.banReason}
              </p>
            )}

            {canFinance && (
              <div className="rounded-xl border border-ink-300 p-3">
                <p className="text-[11px] font-semibold text-ink-700">वॉलेट सुधार</p>
                <div className="mt-2 flex gap-2">
                  <input
                    value={delta}
                    onChange={(event) => setDelta(event.target.value)}
                    inputMode="numeric"
                    placeholder="+50 या -20"
                    className="w-24 rounded-lg border border-ink-300 bg-ink-100 px-2 py-1.5 text-xs text-ink-900"
                  />
                  <input
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    placeholder="कारण (टिकट #)"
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
                    लागू
                  </button>
                </div>
              </div>
            )}

            <div className="rounded-xl border border-ink-300 p-3">
              <p className="text-[11px] font-semibold text-ink-700">निलंबन</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <input
                  value={banReason}
                  onChange={(event) => setBanReason(event.target.value)}
                  placeholder="कारण (उपयोगकर्ता को दिखेगा)"
                  className="min-w-0 flex-1 rounded-lg border border-ink-300 bg-ink-100 px-2 py-1.5 text-xs text-ink-900"
                />
                <input
                  value={banDays}
                  onChange={(event) => setBanDays(event.target.value)}
                  inputMode="numeric"
                  className="w-16 rounded-lg border border-ink-300 bg-ink-100 px-2 py-1.5 text-xs text-ink-900"
                />
                <span className="self-center text-[10px] text-ink-500">दिन</span>
              </div>
              <div className="mt-2 flex gap-2">
                <button
                  onClick={() =>
                    void run(() =>
                      api.adminUpdateUser(id, {
                        banned: true,
                        banReason: banReason.trim() || 'समुदाय नियमों का उल्लंघन',
                        bannedUntil: until,
                      }),
                    )
                  }
                  disabled={busy}
                  className="btn-quiet px-3 py-1.5 text-[11px] text-coral-400"
                >
                  निलंबित करें
                </button>
                <button
                  onClick={() => void run(() => api.adminUpdateUser(id, { banned: false }))}
                  disabled={busy}
                  className="btn-ghost px-3 py-1.5 text-[11px]"
                >
                  बहाल करें
                </button>
              </div>
              {canSystem && (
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
                        {item}
                      </option>
                    ))}
                  </select>
                  <span className="text-[10px] text-ink-500">भूमिका बदलते ही लागू</span>
                </div>
              )}
            </div>

            {livePayouts.length > 0 && (
              <div>
                <p className="mb-1 text-[11px] font-semibold text-ink-700">हाल के पेआउट</p>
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
              <p className="mb-1 text-[11px] font-semibold text-ink-700">कॉइन लेजर</p>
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
                {detail.ledger.length === 0 && <li>कोई लेनदेन नहीं।</li>}
              </ul>
            </div>

            {detail.devices.length > 0 && (
              <p className="text-[11px] text-ink-500">
                डिवाइस: {detail.devices.map((device) => `${device.platform} (${relativeDate(device.lastSeenAt)})`).join(', ')}
              </p>
            )}

            {detail.audit.length > 0 && (
              <div>
                <p className="mb-1 text-[11px] font-semibold text-ink-700">इस अकाउंट पर कार्रवाई</p>
                <ul className="space-y-1 text-[11px] text-ink-600">
                  {detail.audit.map((row) => (
                    <li key={row.id}>
                      {row.action} · {row.actor?.displayName ?? 'सिस्टम'} · {relativeDate(row.createdAt)}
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

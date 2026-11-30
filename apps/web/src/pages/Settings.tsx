import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  SYSTEM_LANGUAGES,
  isStaff,
  roleLabel,
  type AuthSessionView,
  type BlockedUserView,
  type FollowRequestView,
  type MyReportRow,
  type ReportReason,
  type ReportStatus,
  type StringKey,
} from '@qisso/shared';
import { openLanguageSheet } from '../components/LanguageSheet';
import { Icon, type IconName } from '../components/Icon';
import { Avatar, EmptyState } from '../components/UI';
import { SecurityPanel } from '../components/SecurityPanel';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { categoryLabel, relativeDate, useLabelLocale } from '../lib/format';
import { useContentLanguages } from '../lib/languages';
import { useShelves } from '../lib/categories';
import { THEMES, usePrefs } from '../lib/prefs';
import { BACKGROUND_SWATCHES, useReaderSettings } from '../lib/reader-settings';

const REPORT_STATUS_LABEL: Record<ReportStatus, StringKey> = {
  OPEN: 'reportStatusOpen',
  IN_REVIEW: 'reportStatusInReview',
  RESOLVED: 'reportStatusResolved',
  REJECTED: 'reportStatusRejected',
};

const REASON_LABEL: Record<ReportReason, StringKey> = {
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

/** Swatches match the `data-reader-bg` palettes in styles.css. */
const READER_PAPERS = [
  { id: 'paper', label: 'bgPaper' },
  { id: 'cream', label: 'bgCream' },
  { id: 'sepia', label: 'bgSepia' },
  { id: 'grey', label: 'bgGrey' },
  { id: 'night', label: 'bgNight' },
] as const;

const PREFS_KEY = 'qisso.prefs';

interface Prefs {
  categories: string[];
  notifications: boolean;
}

function readPrefs(): Prefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) return { categories: [], notifications: true, ...JSON.parse(raw) } as Prefs;
  } catch {
    /* ignore malformed prefs and fall back to defaults */
  }
  return { categories: [], notifications: true };
}

export function Settings() {
  const { user, signOut, signOutEverywhere, refresh } = useAuth();
  const { settings, setTheme, setBackground } = useReaderSettings();
  const { theme, setTheme: setAppTheme, locale, contentLocale, t } = usePrefs();
  const shelves = useShelves();
  const contentLanguages = useContentLanguages();
  useLabelLocale();
  const navigate = useNavigate();
  const [prefs, setPrefs] = useState<Prefs>(readPrefs);
  const [notice, setNotice] = useState('');
  const [devices, setDevices] = useState<AuthSessionView[]>([]);
  const [requests, setRequests] = useState<FollowRequestView[]>([]);
  const [blocked, setBlocked] = useState<BlockedUserView[]>([]);
  const [reports, setReports] = useState<MyReportRow[]>([]);
  const [deactivatePassword, setDeactivatePassword] = useState('');
  const [confirmDeactivate, setConfirmDeactivate] = useState(false);

  const loadDevices = useCallback(async () => {
    try {
      setDevices((await api.sessions()).sessions);
    } catch {
      /* the list is a nicety; a failure must not blank the settings screen */
    }
  }, []);

  const loadSocial = useCallback(async () => {
    // Both lists belong to the signed-in owner only; a failure leaves them empty.
    const [asked, banned, mine] = await Promise.all([
      api.followRequests().catch(() => ({ items: [] as FollowRequestView[] })),
      api.blockedUsers().catch(() => ({ items: [] as BlockedUserView[] })),
      api.myReports().catch(() => [] as MyReportRow[]),
    ]);
    setRequests(asked.items);
    setBlocked(banned.items);
    setReports(mine);
  }, []);

  useEffect(() => {
    if (user) void loadDevices();
    if (user) void loadSocial();
  }, [user, loadDevices, loadSocial]);

  useEffect(() => {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  }, [prefs]);

  if (!user) {
    return (
      <EmptyState
        title={t('settingsSignIn')}
        action={
          <Link to="/login" className="btn-primary mt-2">
            {t('signIn')}
          </Link>
        }
      />
    );
  }


  async function answer(userId: string, action: 'ACCEPT' | 'DECLINE') {
    await api.respondFollowRequest(userId, action).catch(() => undefined);
    await loadSocial();
    await refresh();
  }

  async function unblock(userId: string) {
    await api.unblockUser(userId).catch(() => undefined);
    await loadSocial();
  }

  async function invite() {
    const url = `${window.location.origin}/signup?ref=${user?.id.slice(0, 6) ?? ''}`;
    try {
      await navigator.clipboard.writeText(url);
      setNotice(t('inviteCopied'));
    } catch {
      setNotice(url);
    }
  }

  const rows: Array<{ label: string; icon: IconName; onClick: () => void; hint?: string }> = [
    { label: t('accountRow'), icon: 'users', onClick: () => navigate('/account') },
    { label: t('favouriteCategories'), icon: 'heart', onClick: () => document.getElementById('prefs')?.scrollIntoView({ behavior: 'smooth' }) },
    { label: t('notifications'), icon: 'bell', onClick: () => setPrefs((p) => ({ ...p, notifications: !p.notifications })), hint: prefs.notifications ? t('on') : t('off') },
    {
      label: t('theme'),
      icon: 'palette',
      onClick: () => document.getElementById('themes')?.scrollIntoView({ behavior: 'smooth' }),
      hint: t(THEMES.find((option) => option.id === theme)?.label ?? 'dark'),
    },
    {
      label: t('appLanguage'),
      icon: 'globe',
      onClick: openLanguageSheet,
      hint: `${SYSTEM_LANGUAGES.find((language) => language.code === locale)?.label ?? locale} · ${
        contentLanguages.find((language) => language.code === contentLocale)?.label ?? contentLocale
      }`,
    },
    {
      label: t('readingTheme'),
      icon: 'moon',
      onClick: () => document.getElementById('reading-theme')?.scrollIntoView({ behavior: 'smooth' }),
      hint: t(settings.theme),
    },
    { label: t('inviteFriends'), icon: 'share', onClick: () => void invite() },
    { label: t('checkUpdates'), icon: 'download', onClick: () => setNotice(t('allUpToDate')) },
    {
      label: t('helpCentre'),
      icon: 'help',
      onClick: () => window.dispatchEvent(new Event('qisso:support-open')),
    },
    { label: t('contactUs'), icon: 'mail', onClick: () => { window.location.href = 'mailto:support@qisso.app'; } },
    ...(isStaff(user.role)
      ? [{ label: t('adminPanel'), icon: 'shield' as IconName, onClick: () => navigate('/admin') }]
      : []),
  ];

  return (
    <div className="mx-auto max-w-2xl">
      <header className="-mx-3 flex items-center gap-2 px-3 pb-1 sm:-mx-5 sm:px-5">
        <button onClick={() => navigate(-1)} className="btn-quiet -ml-2 px-2" aria-label={t('back')}>
          <Icon name="arrowLeft" size={18} />
        </button>
        <h1 className="font-display text-lg font-semibold text-ink-900">{t('settings')}</h1>
      </header>

      <section className="flex flex-col items-center gap-2 py-6">
        <Link to="/profile" className="relative">
          <span className="block rounded-full p-[3px] ring-2 ring-gold-500/70">
            <Avatar name={user.displayName} src={user.avatarUrl} size={80} />
          </span>
        </Link>
        <p className="mt-1 text-base font-semibold text-ink-900">{user.displayName}</p>
        <p className="text-xs text-ink-500">
          {roleLabel(locale, user.role)} · {user.email}
        </p>
      </section>

      {notice && (
        <p className="mb-3 rounded-xl border border-saffron-500/40 bg-saffron-500/10 px-3 py-2 text-xs text-saffron-600">
          {notice}
        </p>
      )}

      <section className="card divide-y divide-ink-200 overflow-hidden">
        {rows.map((row) => (
          <button
            key={row.label}
            onClick={row.onClick}
            className="flex w-full items-center gap-3.5 px-4 py-3.5 text-left transition hover:bg-ink-200/40"
          >
            <Icon name={row.icon} size={20} className="shrink-0 text-saffron-600" />
            <span className="min-w-0 flex-1 truncate text-sm text-ink-800">{row.label}</span>
            {row.hint && <span className="shrink-0 text-xs text-ink-400">{row.hint}</span>}
            <Icon name="chevronRight" size={16} className="shrink-0 text-ink-400" />
          </button>
        ))}
      </section>

      <section id="themes" className="card mt-4 scroll-mt-32 p-4">
        <h2 className="text-sm font-semibold text-ink-900">{t('theme')}</h2>
        <p className="text-[11px] text-ink-500">{t('themeHint')}</p>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {THEMES.map((option) => (
            <button
              key={option.id}
              onClick={() => setAppTheme(option.id)}
              className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left transition ${
                theme === option.id
                  ? 'border-saffron-500 bg-saffron-500/10'
                  : 'border-ink-300 bg-ink-200/40 hover:border-saffron-400'
              }`}
              aria-pressed={theme === option.id}
            >
              <span className="flex shrink-0 overflow-hidden rounded-full border border-ink-300">
                {option.swatch.map((color) => (
                  <span key={color} style={{ background: color }} className="h-5 w-3" />
                ))}
              </span>
              <span className="min-w-0 flex-1 truncate text-sm text-ink-800">{t(option.label)}</span>
              {theme === option.id && <Icon name="check" size={14} className="text-saffron-600" />}
            </button>
          ))}
        </div>
      </section>

      <section id="reading-theme" className="card mt-4 scroll-mt-32 p-4">
        <h2 className="text-sm font-semibold text-ink-900">{t('readingTheme')}</h2>
        <p className="text-[11px] text-ink-500">{t('readingThemeHint')}</p>
        <div className="mt-3 grid grid-cols-3 gap-2">
          {READER_PAPERS.map((option) => {
            const swatch = BACKGROUND_SWATCHES[option.id];
            const active = settings.background === option.id;
            return (
              <button
                key={option.id}
                onClick={() => setBackground(option.id)}
                className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-left transition ${
                  active
                    ? 'border-saffron-500 bg-saffron-500/10'
                    : 'border-ink-300 bg-ink-200/40 hover:border-saffron-400'
                }`}
                aria-pressed={active}
              >
                <span
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-ink-300 text-[10px] font-semibold"
                  style={{ background: swatch.bg, color: swatch.fg }}
                >
                  A
                </span>
                <span className="min-w-0 flex-1 truncate text-sm text-ink-800">{t(option.label)}</span>
                {active && <Icon name="check" size={14} className="text-saffron-600" />}
              </button>
            );
          })}
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2">
          {(['light', 'dark'] as const).map((mode) => (
            <button
              key={mode}
              onClick={() => setTheme(mode)}
              className={`rounded-xl border px-3 py-2 text-sm font-semibold transition ${
                settings.theme === mode
                  ? 'border-saffron-500 bg-saffron-500/10 text-saffron-600'
                  : 'border-ink-300 bg-ink-200/40 text-ink-800 hover:border-saffron-400'
              }`}
              aria-pressed={settings.theme === mode}
            >
              {t(mode)}
            </button>
          ))}
        </div>
      </section>

      <section id="app-language" className="card mt-4 scroll-mt-32 p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-ink-900">{t('appLanguage')}</h2>
            <p className="text-[11px] text-ink-500">{t('systemLanguageHint')}</p>
          </div>
          <button onClick={openLanguageSheet} className="btn-quiet shrink-0 text-xs">
            {t('change')}
          </button>
        </div>
        <div className="mt-3 space-y-2">
          <button
            onClick={(event) => {
              event.stopPropagation();
              openLanguageSheet();
            }}
            className="flex w-full items-center justify-between gap-3 rounded-xl border border-ink-300 bg-ink-200/40 px-3 py-2 text-left"
          >
            <span className="text-sm text-ink-700">{t('systemLanguage')}</span>
            <span className="flex items-center gap-1.5 text-sm font-semibold text-ink-900">
              {SYSTEM_LANGUAGES.find((language) => language.code === locale)?.label ?? locale}
              <Icon name="chevronRight" size={14} className="text-ink-400" />
            </span>
          </button>
          <button
            onClick={openLanguageSheet}
            className="flex w-full items-center justify-between gap-3 rounded-xl border border-ink-300 bg-ink-200/40 px-3 py-2 text-left"
          >
            <span className="text-sm text-ink-700">{t('contentLanguage')}</span>
            <span className="flex items-center gap-1.5 text-sm font-semibold text-ink-900">
              {contentLanguages.find((language) => language.code === contentLocale)?.label ??
                contentLocale}
              <Icon name="chevronRight" size={14} className="text-ink-400" />
            </span>
          </button>
        </div>
      </section>

      <section id="privacy" className="card mt-4 p-4">
        <h2 className="text-sm font-semibold text-ink-900">{t('messagePrivacy')}</h2>
        <p className="text-[11px] text-ink-500">{t('messagePrivacyHint')}</p>
        <div className="mt-3 space-y-2">
          {[
            { id: 'EVERYONE', label: t('everyone'), hint: '' },
            { id: 'FOLLOWERS', label: t('followersOnly'), hint: '' },
            { id: 'NOBODY', label: t('nobody'), hint: '' },
          ].map((option) => {
            const active = (user?.messagePrivacy ?? 'EVERYONE') === option.id;
            return (
              <button
                key={option.id}
                onClick={async () => {
                  await api.setMessagePrivacy(option.id as 'EVERYONE' | 'FOLLOWERS' | 'NOBODY').catch(
                    () => undefined,
                  );
                  await refresh();
                }}
                className={`flex w-full items-center justify-between rounded-xl border px-3.5 py-2.5 text-left text-sm transition ${
                  active
                    ? 'border-saffron-500 bg-saffron-500/10 text-ink-900'
                    : 'border-ink-200 text-ink-600 hover:border-ink-300'
                }`}
              >
                <span>
                  {option.label}
                  <span className="block text-[11px] text-ink-400">{option.hint}</span>
                </span>
                {active && <Icon name="check" size={15} className="text-saffron-600" />}
              </button>
            );
          })}
        </div>
      </section>

      <section id="visibility" className="card mt-4 scroll-mt-32 p-4">
        <h2 className="text-sm font-semibold text-ink-900">{t('profileVisibility')}</h2>
        <p className="text-[11px] text-ink-500">
          {(user.profileVisibility ?? 'PUBLIC') === 'PRIVATE'
            ? t('visibilityPrivateHint')
            : t('visibilityPublicHint')}
        </p>
        <div className="mt-3 space-y-2">
          {(
            [
              { id: 'PUBLIC' as const, label: t('visibilityPublic'), hint: t('visibilityPublicHint') },
              { id: 'PRIVATE' as const, label: t('visibilityPrivate'), hint: t('visibilityPrivateHint') },
            ]
          ).map((option) => {
            const active = (user.profileVisibility ?? 'PUBLIC') === option.id;
            return (
              <button
                key={option.id}
                onClick={async () => {
                  await api.updateProfile({ profileVisibility: option.id }).catch(() => undefined);
                  await refresh();
                }}
                className={`flex w-full items-center justify-between rounded-xl border px-3.5 py-2.5 text-left text-sm transition ${
                  active
                    ? 'border-saffron-500 bg-saffron-500/10 text-ink-900'
                    : 'border-ink-200 text-ink-600 hover:border-ink-300'
                }`}
              >
                <span>
                  {option.label}
                  <span className="block text-[11px] text-ink-400">{option.hint}</span>
                </span>
                {active && <Icon name="check" size={15} className="text-saffron-600" />}
              </button>
            );
          })}
        </div>
        <Link to="/profile/edit" className="btn-quiet mt-3 block w-full py-2 text-center">
          {t('editProfile')}
        </Link>
      </section>

      {requests.length > 0 && (
        <section id="requests" className="card mt-4 p-4">
          <h2 className="text-sm font-semibold text-ink-900">{t('followRequests')}</h2>
          <p className="text-[11px] text-ink-500">{t('followRequestsHint')}</p>
          <div className="mt-3 divide-y divide-ink-200">
            {requests.map((person) => (
              <div key={person.id} className="flex items-center gap-3 py-2.5">
                <Avatar name={person.displayName} src={person.avatarUrl} size={38} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-ink-900">{person.displayName}</p>
                  {person.username && (
                    <p className="truncate text-[11px] text-ink-500">@{person.username}</p>
                  )}
                </div>
                <button
                  onClick={() => void answer(person.id, 'ACCEPT')}
                  className="shrink-0 rounded-full bg-saffron-500 px-3 py-1.5 text-[11px] font-semibold text-night-950"
                >
                  {t('accept')}
                </button>
                <button
                  onClick={() => void answer(person.id, 'DECLINE')}
                  className="shrink-0 rounded-full border border-ink-300 px-3 py-1.5 text-[11px] font-semibold text-ink-700"
                >
                  {t('decline')}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      <section id="blocked" className="card mt-4 p-4">
        <h2 className="text-sm font-semibold text-ink-900">{t('blockedUsers')}</h2>
        <p className="text-[11px] text-ink-500">{t('blockedUsersHint')}</p>
        <div className="mt-3 divide-y divide-ink-200">
          {blocked.length === 0 ? (
            <p className="py-2 text-xs text-ink-500">{t('noBlockedUsers')}</p>
          ) : (
            blocked.map((person) => (
              <div key={person.id} className="flex items-center gap-3 py-2.5">
                <Avatar name={person.displayName} src={person.avatarUrl} size={38} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-ink-900">{person.displayName}</p>
                  {person.username && (
                    <p className="truncate text-[11px] text-ink-500">@{person.username}</p>
                  )}
                </div>
                <button
                  onClick={() => void unblock(person.id)}
                  className="shrink-0 rounded-full border border-ink-300 px-3 py-1.5 text-[11px] font-semibold text-ink-700"
                >
                  {t('unblock')}
                </button>
              </div>
            ))
          )}
        </div>
      </section>

      <section id="reports" className="card mt-4 scroll-mt-32 p-4">
        <h2 className="text-sm font-semibold text-ink-900">{t('myReportsTitle')}</h2>
        <p className="text-[11px] text-ink-500">{t('myReportsHint')}</p>
        <div className="mt-3 divide-y divide-ink-200">
          {reports.length === 0 ? (
            <p className="py-2 text-xs text-ink-500">{t('myReportsEmpty')}</p>
          ) : (
            reports.map((report) => (
              <div key={report.id} className="flex items-start gap-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-ink-900">
                    {report.targetPreview.kind === 'MISSING'
                      ? t('reportTargetMissing')
                      : report.targetPreview.title}
                  </p>
                  <p className="text-[11px] text-ink-500">
                    {t(REASON_LABEL[report.reason])} · {relativeDate(report.createdAt)}
                  </p>
                </div>
                <span className="shrink-0 rounded-full bg-ink-200 px-2 py-0.5 text-[10px] font-semibold text-ink-600">
                  {t(REPORT_STATUS_LABEL[report.status])}
                </span>
              </div>
            ))
          )}
        </div>
      </section>

      <section id="prefs" className="card mt-4 p-4">
        <h2 className="text-sm font-semibold text-ink-900">{t('favouriteCategories')}</h2>
        <p className="text-[11px] text-ink-500">{t('categoriesHint')}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {shelves.map((category) => {
            const active = prefs.categories.includes(category.slug);
            return (
              <button
                key={category.slug}
                onClick={() =>
                  setPrefs((current) => ({
                    ...current,
                    categories: active
                      ? current.categories.filter((slug) => slug !== category.slug)
                      : [...current.categories, category.slug],
                  }))
                }
                className={`chip ${active ? 'chip-active' : ''}`}
              >
                {categoryLabel(category.slug)}
              </button>
            );
          })}
        </div>
      </section>

      {/* PRD §43: staff must be able to enrol a second factor from the app they use. */}
      {user && isStaff(user.role) && <SecurityPanel required />}

      <section id="devices" className="card mt-4 scroll-mt-32 p-4">
        <h2 className="text-sm font-semibold text-ink-900">{t('devicesTitle')}</h2>
        <p className="text-[11px] text-ink-500">{t('devicesHint')}</p>
        <div className="mt-3 divide-y divide-ink-200">
          {devices.map((session) => (
            <div key={session.id} className="flex items-center gap-3 py-2.5">
              <Icon
                name={/iOS|Android/.test(session.deviceName ?? '') ? 'phone' : 'monitor'}
                size={18}
                className="shrink-0 text-saffron-600"
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-ink-800">
                  {session.deviceName ?? session.userAgent ?? t('devicesLabel')}
                  {session.current && (
                    <span className="ml-2 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-500">
                      {t('thisDevice')}
                    </span>
                  )}
                </p>
                <p className="truncate text-[11px] text-ink-400">
                  {t('lastActive', { when: new Date(session.lastSeenAt).toLocaleString(locale) })}
                </p>
              </div>
              <button
                onClick={async () => {
                  await api.revokeSession(session.id).catch(() => undefined);
                  if (session.current) {
                    signOut();
                    navigate('/');
                    return;
                  }
                  await loadDevices();
                }}
                className="btn-quiet shrink-0 px-2 text-[11px]"
              >
                {t('signOutDevice')}
              </button>
            </div>
          ))}
        </div>
        <button
          onClick={async () => {
            await signOutEverywhere();
            navigate('/');
          }}
          className="btn-ghost mt-3 w-full text-xs"
        >
          {t('signOutEverywhere')}
        </button>
      </section>

      <section className="card mt-4 p-4">
        <h2 className="text-sm font-semibold text-ink-900">{t('deactivateAccount')}</h2>
        <p className="text-[11px] text-ink-500">{t('deactivateHint')}</p>
        {confirmDeactivate ? (
          <div className="mt-3 space-y-2">
            <input
              type="password"
              value={deactivatePassword}
              onChange={(event) => setDeactivatePassword(event.target.value)}
              placeholder={t('passwordRequired')}
              className="field"
              autoFocus
            />
            <div className="flex gap-2">
              <button
                onClick={async () => {
                  try {
                    await api.deactivateAccount(deactivatePassword);
                    signOut();
                    navigate('/');
                  } catch {
                    setNotice(t('wrongPassword'));
                  }
                }}
                disabled={deactivatePassword.length < 8}
                className="btn bg-coral-500 text-white disabled:opacity-50"
              >
                {t('deactivateConfirm')}
              </button>
              <button onClick={() => setConfirmDeactivate(false)} className="btn-quiet">
                {t('cancel')}
              </button>
            </div>
          </div>
        ) : (
          <button onClick={() => setConfirmDeactivate(true)} className="btn-ghost mt-3 text-xs">
            {t('deactivateAccount')}
          </button>
        )}
      </section>

      <section className="card mt-4 divide-y divide-ink-200 overflow-hidden">
        <Link to="/notifications/settings" className="row text-sm text-ink-800">
          {t('notifPrefsTitle')}
          <Icon name="chevronRight" size={14} />
        </Link>
        <button
          onClick={() => {
            signOut();
            navigate('/');
          }}
          className="row w-full text-left text-sm text-coral-400"
        >
          {t('signOut')}
          <Icon name="chevronRight" size={14} />
        </button>
        <Link to="/account" className="row text-sm text-coral-400">
          {t('deleteAccount')}
          <Icon name="chevronRight" size={14} />
        </Link>
      </section>
    </div>
  );
}

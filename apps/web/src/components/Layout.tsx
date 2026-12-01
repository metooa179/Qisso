import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { ADMIN_ROLES, SYSTEM_LANGUAGES, roleLabel, type StringKey } from '@qisso/shared';
import { api } from '../lib/api';
import { useNotificationCenter } from '../lib/notifications';
import { useAuth } from '../lib/auth';
import { THEMES, usePrefs } from '../lib/prefs';
import { Icon, type IconName } from './Icon';
import { LanguageSheet, useLanguageSheetShortcut } from './LanguageSheet';
import { SupportBot } from './SupportBot';
import { Avatar } from './UI';
import { VerifiedBadge } from './VerifiedBadge';

interface NavItem {
  to: string;
  label: StringKey;
  icon: IconName;
  end?: boolean;
}

const NAV: NavItem[] = [
  { to: '/', label: 'home', icon: 'home', end: true },
  { to: '/for-you', label: 'forYou', icon: 'spark' },
  { to: '/me', label: 'readerDashboard', icon: 'monitor' },
  { to: '/library', label: 'library', icon: 'book' },
  { to: '/write', label: 'write', icon: 'pen' },
  { to: '/feed', label: 'updates', icon: 'bell' },
  { to: '/profile', label: 'profile', icon: 'user' },
];

export function Layout() {
  const { user, signOut } = useAuth();
  const isStaff = Boolean(user && (ADMIN_ROLES as readonly string[]).includes(user.role));
  const { t, theme, setTheme, locale } = usePrefs();
  const [coins, setCoins] = useState<number | null>(null);
  const { unread } = useNotificationCenter();
  const [menu, setMenu] = useState(false);
  const [themeMenu, setThemeMenu] = useState(false);
  const [langSheet, setLangSheet] = useState(false);
  const headerRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const location = useLocation();

  const items = NAV;
  const openSheet = useCallback(() => setLangSheet(true), []);
  useLanguageSheetShortcut(openSheet);

  // The Electron menu cannot route; it asks the page to open the inbox.
  useEffect(() => {
    function openInbox() {
      navigate('/notifications');
    }
    // The desktop menu owns its own routes; the renderer is the only side that
    // can navigate, so the menu forwards a request and this listens for it.
    function openLibrary() {
      navigate('/library');
    }
    function openSearch() {
      navigate('/search');
    }
    window.addEventListener('qisso:open-notifications', openInbox);
    window.addEventListener('qisso:open-library', openLibrary);
    window.addEventListener('qisso:open-search', openSearch);
    return () => {
      window.removeEventListener('qisso:open-notifications', openInbox);
      window.removeEventListener('qisso:open-library', openLibrary);
      window.removeEventListener('qisso:open-search', openSearch);
    };
  }, [navigate]);

  useEffect(() => {
    if (!user) {
      setCoins(null);
      return;
    }
    void api
      .wallet()
      .then((wallet) => setCoins(wallet.coinBalance))
      .catch(() => setCoins(null));
  }, [user, location.pathname]);

  // Spending screens (unlock, gift, membership) announce the new balance.
  useEffect(() => {
    function onWallet(event: Event) {
      const detail = (event as CustomEvent<{ coinBalance?: number }>).detail;
      if (typeof detail?.coinBalance === 'number') setCoins(detail.coinBalance);
    }
    window.addEventListener('qisso:wallet-changed', onWallet);
    return () => window.removeEventListener('qisso:wallet-changed', onWallet);
  }, []);

  useEffect(() => {
    setMenu(false);
    setThemeMenu(false);
  }, [location.pathname]);

  useEffect(() => {
    function onPointerDown(event: MouseEvent) {
      if (!headerRef.current?.contains(event.target as Node)) {
        setMenu(false);
        setThemeMenu(false);
      }
    }
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, []);

  const activeLanguage = SYSTEM_LANGUAGES.find((language) => language.code === locale);

  return (
    <div className="min-h-screen pb-24 md:pb-8">
      <header className="sticky top-0 z-30 border-b border-ink-200 bg-ink-50/90 backdrop-blur-md">
        <div
          ref={headerRef}
          className="mx-auto flex h-14 max-w-6xl items-center gap-1.5 px-3 sm:h-16 sm:gap-2 sm:px-5"
        >
          <Link
            to="/"
            className="mr-1 shrink-0 font-display text-lg font-semibold text-ink-900 sm:text-xl"
          >
            {t('appName')}
          </Link>

          {user?.adFree ? (
            <span className="mx-auto hidden min-w-0 items-center gap-2 rounded-full border border-leaf-400/40 bg-leaf-400/10 px-3 py-1.5 text-xs font-medium text-leaf-600 sm:text-sm md:flex">
              <Icon name="check" size={14} className="shrink-0" />
              <span className="truncate">{t('adFreeActive')}</span>
            </span>
          ) : (
            <Link
              to="/membership"
              className="mx-auto hidden min-w-0 items-center gap-2 rounded-full border border-gold-500/40 bg-gold-500/10 px-3 py-1.5 text-xs font-medium text-gold-400 sm:text-sm md:flex"
            >
              <Icon name="diamond" size={14} className="shrink-0 text-gold-400" />
              <span className="truncate">{t('adFree')}</span>
            </Link>
          )}

          <div className="ml-auto flex items-center gap-1.5 md:ml-0 sm:gap-2">
            <Link
              to="/notifications"
              className="relative grid h-8 w-8 shrink-0 place-items-center rounded-full bg-ink-200 text-ink-700 transition hover:bg-ink-300/70 sm:h-9 sm:w-9"
              aria-label={t('notifications')}
            >
              <Icon name="bell" size={16} />
              {unread > 0 && (
                <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-coral-500 px-1 text-[9px] font-bold text-white">
                  {unread > 9 ? '9+' : unread}
                </span>
              )}
            </Link>

            <Link
              to="/search"
              className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-ink-200 text-ink-700 transition hover:bg-ink-300/70 sm:h-9 sm:w-9"
              aria-label={t('searchTitle')}
            >
              <Icon name="search" size={16} />
            </Link>

            <Link
              to="/coins"
              className="flex h-8 shrink-0 items-center gap-1 rounded-full border border-gold-500/40 bg-gold-500/10 px-2 text-xs font-semibold text-gold-400 transition hover:bg-gold-500/20 sm:h-9 sm:gap-1.5 sm:px-2.5"
              aria-label={t('coinsTitle')}
            >
              <Icon name="coin" size={14} className="shrink-0 text-gold-400" />
              {coins !== null && <span className="tabular-nums">{coins}</span>}
            </Link>

            <div className="relative hidden shrink-0 sm:block">
              <button
                onClick={() => {
                  setThemeMenu((open) => !open);
                  setMenu(false);
                }}
                className="grid h-8 w-8 place-items-center rounded-full bg-ink-200 text-ink-700 transition hover:bg-ink-300/70 sm:h-9 sm:w-9"
                aria-label={t('theme')}
                aria-expanded={themeMenu}
              >
                <Icon name="palette" size={16} />
              </button>
              {themeMenu && (
                <div className="absolute right-0 top-11 w-52 animate-fade-up rounded-2xl border border-ink-300 bg-ink-100 p-2 shadow-lift">
                  <p className="px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-ink-400">
                    {t('theme')}
                  </p>
                  {THEMES.map((option) => (
                    <button
                      key={option.id}
                      onClick={() => {
                        setTheme(option.id);
                        setThemeMenu(false);
                      }}
                      className={`flex w-full items-center gap-2.5 rounded-xl px-2 py-2 text-left text-sm ${
                        theme === option.id
                          ? 'bg-ink-200 text-ink-900'
                          : 'text-ink-600 hover:bg-ink-200/60'
                      }`}
                    >
                      <span className="flex shrink-0 overflow-hidden rounded-full border border-ink-300">
                        {option.swatch.map((color) => (
                          <span key={color} style={{ background: color }} className="h-4 w-2.5" />
                        ))}
                      </span>
                      <span className="flex-1">{t(option.label)}</span>
                      {theme === option.id && <span className="text-saffron-500">✓</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              onClick={openSheet}
              className="flex h-8 shrink-0 items-center gap-1 rounded-full bg-ink-200 px-2 text-xs font-semibold text-ink-700 transition hover:bg-ink-300/70 sm:h-9 sm:px-2.5"
              aria-label={t('appLanguage')}
              aria-haspopup="dialog"
            >
              <Icon name="globe" size={15} />
              <span className="hidden sm:inline">{activeLanguage?.label ?? locale}</span>
              <span className="sm:hidden uppercase">{locale}</span>
            </button>

            {user ? (
              <div className="relative shrink-0">
                <button
                  onClick={() => {
                    setMenu((open) => !open);
                    setThemeMenu(false);
                  }}
                  className="grid h-8 w-8 place-items-center rounded-full sm:h-9 sm:w-9"
                  aria-label={t('profileMenu')}
                >
                  <Avatar name={user.displayName} size={34} />
                </button>
                {menu && (
                  <div className="absolute right-0 top-11 w-60 animate-fade-up overflow-hidden rounded-2xl border border-ink-300 bg-ink-100 shadow-lift">
                    <div className="border-b border-ink-200 px-4 py-3">
                      <p className="flex items-center gap-1 truncate text-sm font-semibold text-ink-900">
                        {user.displayName}
                        {user.verified && (
                          <VerifiedBadge size={13} tier={user.verifiedTier ?? 'SILVER'} />
                        )}
                      </p>
                      <p className="truncate text-[11px] text-ink-500">
                        {roleLabel(locale, user.role)}
                      </p>
                    </div>
                    {[
                      { to: '/profile', label: t('profile') },
                      { to: '/feed', label: t('updates') },
                      { to: '/membership', label: t('membership') },
                      { to: '/dashboard', label: t('dashboard') },
                      { to: '/settings', label: t('settings') },
                      ...(isStaff ? [{ to: '/admin', label: t('adminPanel') }] : []),
                      { to: '/wallet', label: t('payment') },
                    ].map((item) => (
                      <Link
                        key={item.to}
                        to={item.to}
                        className="block px-4 py-2.5 text-sm text-ink-700 hover:bg-ink-200"
                      >
                        {item.label}
                      </Link>
                    ))}
                    <button
                      onClick={() => {
                        signOut();
                        navigate('/');
                      }}
                      className="block w-full border-t border-ink-200 px-4 py-2.5 text-left text-sm text-coral-400 hover:bg-ink-200"
                    >
                      {t('signOut')}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <Link to="/login" className="btn-primary shrink-0 px-3 py-1.5 text-xs">
                {t('signIn')}
              </Link>
            )}
          </div>
        </div>

        <div className="mx-auto hidden max-w-6xl items-center justify-between gap-4 px-5 pb-2 md:flex">
          <nav className="flex items-center gap-1">
            {items.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `rounded-full px-3.5 py-1.5 text-sm font-medium transition ${
                    isActive
                      ? 'bg-saffron-500/15 text-saffron-600'
                      : 'text-ink-500 hover:bg-ink-200/70 hover:text-ink-800'
                  }`
                }
              >
                {t(item.label)}
              </NavLink>
            ))}
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-3 pb-10 pt-4 sm:px-5">
        <Outlet />
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-ink-200 bg-ink-100/95 backdrop-blur-md md:hidden">
        <div
          className="mx-auto grid max-w-5xl"
          style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
        >
          {items.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `flex flex-col items-center gap-1 py-2.5 text-[11px] transition ${
                  isActive ? 'text-saffron-600' : 'text-ink-500 hover:text-ink-800'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <span
                    className={`grid h-8 w-8 place-items-center rounded-full ${
                      isActive ? 'bg-saffron-500/15' : ''
                    }`}
                  >
                    <Icon name={item.icon} size={19} filled={isActive && item.icon === 'home'} />
                  </span>
                  {t(item.label)}
                </>
              )}
            </NavLink>
          ))}
        </div>
      </nav>

      <SupportBot />
      <LanguageSheet open={langSheet} onClose={() => setLangSheet(false)} />
    </div>
  );
}

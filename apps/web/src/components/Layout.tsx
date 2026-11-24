import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Icon, type IconName } from './Icon';
import { SupportBot } from './SupportBot';
import { Avatar, CoinPill } from './UI';

const NAV: Array<{ to: string; label: string; icon: IconName; end?: boolean }> = [
  { to: '/', label: 'होम', icon: 'home', end: true },
  { to: '/library', label: 'लाइब्रेरी', icon: 'book' },
  { to: '/write', label: 'लिखें', icon: 'pen' },
  { to: '/wallet', label: 'बटुआ', icon: 'coin' },
];

export function Layout() {
  const { user, signOut } = useAuth();
  const [coins, setCoins] = useState<number | null>(null);
  const [menu, setMenu] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();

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

  useEffect(() => {
    setMenu(false);
  }, [location.pathname]);

  return (
    <div className="min-h-screen pb-24">
      <header className="sticky top-0 z-30 border-b border-ink-200 bg-ink-50/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-5xl items-center gap-2 px-3 sm:h-16 sm:px-5">
          <Link
            to="/settings"
            title="पढ़ने की सेटिंग्स"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-ink-200 text-[13px] font-semibold text-ink-700"
          >
            अ<span className="text-[9px]">/A</span>
          </Link>

          <Link
            to="/wallet"
            className="mx-auto flex min-w-0 items-center gap-2 rounded-full border border-gold-500/40 bg-gold-500/10 px-3 py-1.5 text-xs font-medium text-gold-400 sm:text-sm"
          >
            <Icon name="diamond" size={14} className="shrink-0 text-gold-400" />
            <span className="truncate">ऐड-फ्री पढ़ने का आनंद लें</span>
          </Link>

          <Link
            to="/"
            state={{ focusSearch: true }}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-ink-200 text-ink-700"
            aria-label="खोजें"
          >
            <Icon name="search" size={16} />
          </Link>

          {user ? (
            <div className="relative shrink-0">
              <button
                onClick={() => setMenu((open) => !open)}
                className="grid h-9 w-9 place-items-center"
                aria-label="प्रोफ़ाइल मेन्यू"
              >
                <Avatar name={user.displayName} size={34} />
              </button>
              {menu && (
                <div className="absolute right-0 top-11 w-56 animate-fade-up overflow-hidden rounded-2xl border border-ink-300 bg-ink-100 shadow-lift">
                  <div className="border-b border-ink-200 px-4 py-3">
                    <p className="truncate text-sm font-semibold text-ink-900">{user.displayName}</p>
                    <p className="truncate text-[11px] text-ink-500">
                      {user.role === 'ADMIN' ? 'प्रशासक' : user.role === 'WRITER' ? 'लेखक' : 'पाठक'}
                    </p>
                  </div>
                  {[
                    { to: '/profile', label: 'प्रोफ़ाइल' },
                    { to: '/settings', label: 'सेटिंग्स' },
                    ...(user.role === 'ADMIN' ? [{ to: '/admin', label: 'एडमिन पैनल' }] : []),
                    { to: '/wallet', label: 'भुगतान' },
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
                    साइन आउट
                  </button>
                </div>
              )}
            </div>
          ) : (
            <Link to="/login" className="btn-primary shrink-0 px-3 py-1.5 text-xs">
              साइन इन
            </Link>
          )}
        </div>

        {coins !== null && (
          <div className="mx-auto flex max-w-5xl items-center justify-end px-3 pb-2 sm:px-5">
            <Link to="/wallet" title="कॉइन बटुआ">
              <CoinPill coins={coins} />
            </Link>
          </div>
        )}
      </header>

      <main className="mx-auto max-w-5xl px-3 pb-10 pt-4 sm:px-5">
        <Outlet />
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-ink-200 bg-ink-100/95 backdrop-blur-md">
        <div className="mx-auto grid max-w-5xl grid-cols-4">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `flex flex-col items-center gap-1 py-2.5 text-[11px] transition ${
                  isActive
                    ? 'text-saffron-600'
                    : 'text-ink-500 hover:text-ink-800'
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
                  {item.label}
                </>
              )}
            </NavLink>
          ))}
        </div>
      </nav>

      <SupportBot />
    </div>
  );
}

import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Avatar, CoinPill } from './UI';

const NAV = [
  { to: '/', label: 'खोजें', end: true },
  { to: '/library', label: 'लाइब्रेरी' },
  { to: '/write', label: 'लिखें' },
  { to: '/wallet', label: 'बटुआ' },
];

export function Layout() {
  const { user, signOut } = useAuth();
  const [coins, setCoins] = useState<number | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!user) {
      setCoins(null);
      return;
    }
    void api
      .wallet()
      .then((wallet) => setCoins(wallet.coinBalance))
      .catch(() => setCoins(null));
  }, [user]);

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b border-ink-100/80 bg-ink-50/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-4 px-4 sm:px-6">
          <Link to="/" className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-ink-900 font-display text-lg text-saffron-400">
              क
            </span>
            <span className="font-display text-lg font-semibold tracking-tight text-ink-900">
              कथा
            </span>
          </Link>

          <nav className="ml-2 hidden items-center gap-1 sm:flex">
            {NAV.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `rounded-full px-3 py-1.5 text-sm transition ${
                    isActive
                      ? 'bg-ink-900 text-ink-50'
                      : 'text-ink-500 hover:bg-ink-100/70 hover:text-ink-900'
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-2">
            {coins !== null && (
              <Link to="/wallet" title="कॉइन बटुआ">
                <CoinPill coins={coins} />
              </Link>
            )}
            {user ? (
              <div className="flex items-center gap-2">
                <Link
                  to="/profile"
                  className="flex items-center gap-2 rounded-full py-1 pl-1 pr-3 transition hover:bg-ink-100/70"
                >
                  <Avatar name={user.displayName} size={30} />
                  <span className="hidden max-w-24 truncate text-sm text-ink-700 sm:block">
                    {user.displayName}
                  </span>
                </Link>
                <button
                  className="btn-quiet hidden text-xs sm:inline-flex"
                  onClick={() => {
                    signOut();
                    navigate('/');
                  }}
                >
                  साइन आउट
                </button>
              </div>
            ) : (
              <>
                <Link className="btn-ghost" to="/login">
                  साइन इन
                </Link>
                <Link className="btn-primary" to="/signup">
                  साइन अप
                </Link>
              </>
            )}
          </div>
        </div>

        <nav className="flex items-center gap-1 overflow-x-auto px-4 pb-2 sm:hidden">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `shrink-0 rounded-full px-3 py-1.5 text-sm ${
                  isActive ? 'bg-ink-900 text-ink-50' : 'text-ink-500'
                }`
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-6xl px-4 pb-24 pt-8 sm:px-6">
        <Outlet />
      </main>

      <footer className="border-t border-ink-100 py-8 text-center text-xs text-ink-400">
        <p>
          कथा · भारतीय भाषाओं की कहानियाँ · लेखक लिखते हैं, पाठक पढ़ते हैं, कमाई बँटती है।
        </p>
        <p className="mt-1">चरण 1–7 · MVP · प्रीमियम अध्याय सर्वर पर सुरक्षित रहते हैं</p>
      </footer>
    </div>
  );
}

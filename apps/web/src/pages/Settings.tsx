import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CATEGORIES, LANGUAGES, isLocale } from '@katha/shared';
import { Icon, type IconName } from '../components/Icon';
import { Avatar, EmptyState } from '../components/UI';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { THEMES, usePrefs } from '../lib/prefs';
import { useReaderSettings } from '../lib/reader-settings';

const PREFS_KEY = 'katha.prefs';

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
  const { user, signOut, refresh } = useAuth();
  const { settings, setTheme } = useReaderSettings();
  const { theme, setTheme: setAppTheme, locale, setLocale, t } = usePrefs();
  const navigate = useNavigate();
  const [prefs, setPrefs] = useState<Prefs>(readPrefs);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  }, [prefs]);

  if (!user) {
    return (
      <EmptyState
        title="सेटिंग्स के लिए साइन इन करें"
        action={
          <Link to="/login" className="btn-primary mt-2">
            साइन इन
          </Link>
        }
      />
    );
  }

  const darkMode = settings.theme === 'dark';

  async function invite() {
    const url = `${window.location.origin}/signup?ref=${user?.id.slice(0, 6) ?? ''}`;
    try {
      await navigator.clipboard.writeText(url);
      setNotice('आमंत्रण लिंक कॉपी हो गया — दोस्तों को भेजें।');
    } catch {
      setNotice(url);
    }
  }

  const rows: Array<{ label: string; icon: IconName; onClick: () => void; hint?: string }> = [
    { label: 'अकाउंट', icon: 'users', onClick: () => navigate('/account') },
    { label: 'पसंदीदा श्रेणी', icon: 'heart', onClick: () => document.getElementById('prefs')?.scrollIntoView({ behavior: 'smooth' }) },
    { label: 'सूचनाएँ', icon: 'bell', onClick: () => setPrefs((p) => ({ ...p, notifications: !p.notifications })), hint: prefs.notifications ? 'चालू' : 'बंद' },
    {
      label: 'थीम',
      icon: 'palette',
      onClick: () => document.getElementById('themes')?.scrollIntoView({ behavior: 'smooth' }),
      hint: t(THEMES.find((option) => option.id === theme)?.label ?? 'dark'),
    },
    {
      label: 'भाषा',
      icon: 'globe',
      onClick: () => document.getElementById('languages')?.scrollIntoView({ behavior: 'smooth' }),
      hint: LANGUAGES.find((language) => language.code === locale)?.label ?? locale,
    },
    {
      label: 'पढ़ने की थीम',
      icon: 'moon',
      onClick: () => setTheme(darkMode ? 'light' : 'dark'),
      hint: darkMode ? 'चालू' : 'बंद',
    },
    { label: 'दोस्तों को आमंत्रित करें', icon: 'share', onClick: () => void invite() },
    { label: 'अपडेट', icon: 'download', onClick: () => setNotice('कथा v0.1.0 · सब कुछ अप-टू-डेट है।') },
    {
      label: 'हेल्प सेंटर',
      icon: 'help',
      onClick: () => window.dispatchEvent(new Event('katha:support-open')),
    },
    { label: 'हमें संपर्क करें', icon: 'mail', onClick: () => { window.location.href = 'mailto:support@katha.app'; } },
    ...(user.role === 'ADMIN'
      ? [{ label: 'एडमिन पैनल', icon: 'shield' as IconName, onClick: () => navigate('/admin') }]
      : []),
  ];

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="flex items-center gap-3">
        <button onClick={() => navigate(-1)} className="btn-quiet -ml-2 px-2" aria-label="वापस">
          <Icon name="arrowLeft" size={18} />
        </button>
        <h1 className="font-display text-lg font-semibold text-ink-900">सेटिंग्स</h1>
      </div>

      <section className="flex flex-col items-center gap-2 py-4">
        <Link to="/account" className="relative">
          <Avatar name={user.displayName} size={86} />
          <span className="absolute -bottom-1 -right-1 grid h-7 w-7 place-items-center rounded-full border-2 border-ink-50 bg-ink-300 text-ink-800">
            <Icon name="camera" size={13} />
          </span>
        </Link>
        <p className="text-base font-semibold text-ink-900">{user.displayName}</p>
        <p className="text-xs text-ink-500">
          {user.role === 'ADMIN' ? 'प्रशासक' : user.role === 'WRITER' ? 'लेखक' : 'पाठक'} · {user.email}
        </p>
      </section>

      {notice && (
        <p className="rounded-xl border border-saffron-500/40 bg-saffron-500/10 px-3 py-2 text-xs text-saffron-600">
          {notice}
        </p>
      )}

      <section className="card divide-y divide-ink-200 overflow-hidden">
        {rows.map((row) => (
          <button key={row.label} onClick={row.onClick} className="row w-full text-left">
            <span className="flex items-center gap-3">
              <span className="grid h-8 w-8 place-items-center rounded-full bg-ink-200 text-saffron-600">
                <Icon name={row.icon} size={15} />
              </span>
              <span className="text-sm text-ink-800">{row.label}</span>
            </span>
            <span className="flex items-center gap-2 text-xs text-ink-500">
              {row.hint}
              <Icon name="chevronRight" size={14} />
            </span>
          </button>
        ))}
      </section>

      <section id="themes" className="card p-4">
        <h2 className="text-sm font-semibold text-ink-900">{t('theme')}</h2>
        <p className="text-[11px] text-ink-500">पूरे ऐप का रंग बदलें — पढ़ने की थीम अलग है।</p>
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

      <section id="languages" className="card p-4">
        <h2 className="text-sm font-semibold text-ink-900">{t('language')}</h2>
        <p className="text-[11px] text-ink-500">
          {LANGUAGES.length} भाषाएँ — मेन्यू, बटन और लेबल आपकी भाषा में दिखेंगे।
        </p>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {LANGUAGES.map((language) => {
            const active = locale === language.code;
            return (
              <button
                key={language.code}
                onClick={() => {
                  if (isLocale(language.code)) setLocale(language.code);
                }}
                className={`rounded-xl border px-3 py-2 text-left transition ${
                  active
                    ? 'border-saffron-500 bg-saffron-500/10'
                    : 'border-ink-300 bg-ink-200/40 hover:border-saffron-400'
                }`}
                aria-pressed={active}
              >
                <span className="block truncate text-sm text-ink-800">{language.label}</span>
                <span className="block text-[10px] text-ink-500">{language.english}</span>
              </button>
            );
          })}
        </div>
      </section>

      <section id="privacy" className="card p-4">
        <h2 className="text-sm font-semibold text-ink-900">संदेश प्राइवेसी</h2>
        <p className="text-[11px] text-ink-500">
          तय करें कि आपको कौन सीधा संदेश भेज सकता है। बातचीत हमेशा सिर्फ़ आप दोनों को दिखती है।
        </p>
        <div className="mt-3 space-y-2">
          {[
            { id: 'EVERYONE', label: 'सभी', hint: 'कोई भी पाठक संदेश भेज सकता है' },
            { id: 'FOLLOWERS', label: 'सिर्फ़ फ़ॉलोअर', hint: 'जो आपको फ़ॉलो करते हैं' },
            { id: 'NOBODY', label: 'कोई नहीं', hint: 'सिर्फ़ आप संदेश शुरू कर सकते हैं' },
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

      <section id="prefs" className="card p-4">
        <h2 className="text-sm font-semibold text-ink-900">पसंदीदा श्रेणियाँ</h2>
        <p className="text-[11px] text-ink-500">इन श्रेणियों की कहानियाँ होम पर पहले दिखेंगी।</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {CATEGORIES.map((category) => {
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
                {category.label}
              </button>
            );
          })}
        </div>
      </section>

      <section className="card divide-y divide-ink-200 overflow-hidden">
        <button
          onClick={() => {
            signOut();
            navigate('/');
          }}
          className="row w-full text-left text-sm text-coral-400"
        >
          साइन आउट
          <Icon name="chevronRight" size={14} />
        </button>
        <Link to="/account" className="row text-sm text-coral-400">
          अकाउंट डिलीट/डीएक्टिवेट करें
          <Icon name="chevronRight" size={14} />
        </Link>
      </section>
    </div>
  );
}

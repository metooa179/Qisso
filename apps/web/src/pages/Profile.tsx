import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { LANGUAGES, type WalletSnapshot } from '@qisso/shared';
import { Alert, Avatar, Button, EmptyState, Field, Spinner, Stat } from '../components/UI';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { languageLabel } from '../lib/format';

export function Profile() {
  const { user, loading, signOut, refresh } = useAuth();
  const [displayName, setDisplayName] = useState('');
  const [locale, setLocale] = useState('hi');
  const [wallet, setWallet] = useState<WalletSnapshot | null>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!user) return;
    setDisplayName(user.displayName);
    setLocale(user.locale);
    void api.wallet().then(setWallet).catch(() => setWallet(null));
  }, [user]);

  if (loading) return <Spinner />;
  if (!user) {
    return (
      <EmptyState
        title="प्रोफ़ाइल के लिए साइन इन करें"
        action={
          <Link to="/login" className="btn-primary mt-2">
            साइन इन
          </Link>
        }
      />
    );
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setNotice('');
    try {
      await api.updateProfile({ displayName, locale });
      await refresh();
      setNotice('प्रोफ़ाइल अपडेट हो गई।');
    } catch (err) {
      setNotice(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div className="card flex items-center gap-4 p-6">
        <Avatar name={user.displayName} size={64} />
        <div className="min-w-0">
          <h1 className="truncate text-xl font-semibold">{user.displayName}</h1>
          <p className="text-sm text-ink-400">
            {user.role === 'WRITER' ? 'लेखक' : user.role === 'ADMIN' ? 'प्रशासक' : 'पाठक'} ·{' '}
            {languageLabel(user.locale)}
          </p>
          <p className="mt-1 text-xs text-ink-400">
            जुड़े: {new Date(user.createdAt).toLocaleDateString('hi-IN')}
          </p>
        </div>
      </div>

      {wallet && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="कॉइन" value={wallet.coinBalance} />
          <Stat label="ख़रीदे" value={wallet.lifetimePurchased} />
          <Stat label="खर्च" value={wallet.lifetimeSpent} />
          <Stat label="कमाई" value={wallet.lifetimeEarned} />
        </div>
      )}

      <form className="card space-y-4 p-6" onSubmit={save}>
        <h2 className="font-display text-lg font-semibold">जानकारी बदलें</h2>
        <Field
          label="नाम"
          value={displayName}
          onChange={(event) => setDisplayName(event.target.value)}
          minLength={2}
        />
        <label className="block">
          <span className="label">पसंदीदा भाषा</span>
          <select className="field" value={locale} onChange={(event) => setLocale(event.target.value)}>
            {LANGUAGES.map((language) => (
              <option key={language.code} value={language.code}>
                {language.label}
              </option>
            ))}
          </select>
        </label>
        {notice && <Alert tone="info">{notice}</Alert>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy}>
            सहेजें
          </Button>
          {user.role === 'WRITER' && (
            <Link to="/write" className="btn-ghost">
              लेखक डेस्क
            </Link>
          )}
          <button
            type="button"
            className="btn-quiet ml-auto text-red-600 hover:bg-red-50"
            onClick={signOut}
          >
            साइन आउट
          </button>
        </div>
      </form>
    </div>
  );
}

import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { LANGUAGES } from '@katha/shared';
import { Alert, Button, Field } from '../components/UI';
import { errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';

export function Auth({ mode }: { mode: 'login' | 'signup' }) {
  const { signIn, signUp } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const next = (location.state as { next?: string } | null)?.next ?? '/';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<'READER' | 'WRITER'>('READER');
  const [locale, setLocale] = useState('hi');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (mode === 'login') await signIn(email, password);
      else await signUp({ email, password, displayName, role, locale });
      navigate(next);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-md py-6">
      <div className="card p-7">
        <p className="eyebrow">{mode === 'login' ? 'स्वागत है' : 'नया खाता'}</p>
        <h1 className="mt-1 text-2xl font-semibold">
          {mode === 'login' ? 'कथा में साइन इन करें' : 'कथा से जुड़ें'}
        </h1>
        <p className="mt-2 text-sm text-ink-500">
          {mode === 'login'
            ? 'अपनी लाइब्रेरी, कॉइन और लिखी हुई कहानियाँ फिर से खोलें।'
            : 'पाठक बनें या लेखक — दोनों के लिए एक ही खाता।'}
        </p>

        <form className="mt-6 space-y-4" onSubmit={submit}>
          {mode === 'signup' && (
            <>
              <Field
                label="आपका नाम"
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                placeholder="जैसे: मीरा शर्मा"
                required
                minLength={2}
              />
              <div>
                <span className="label">आप क्या करना चाहते हैं?</span>
                <div className="grid grid-cols-2 gap-2">
                  {(['READER', 'WRITER'] as const).map((option) => (
                    <button
                      type="button"
                      key={option}
                      onClick={() => setRole(option)}
                      className={`rounded-xl border px-3 py-3 text-sm transition ${
                        role === option
                          ? 'border-ink-900 bg-ink-900 text-ink-50'
                          : 'border-ink-200 text-ink-600 hover:border-ink-300'
                      }`}
                    >
                      {option === 'READER' ? 'पढ़ना है' : 'लिखना है'}
                    </button>
                  ))}
                </div>
              </div>
              <label className="block">
                <span className="label">भाषा</span>
                <select
                  className="field"
                  value={locale}
                  onChange={(event) => setLocale(event.target.value)}
                >
                  {LANGUAGES.map((language) => (
                    <option key={language.code} value={language.code}>
                      {language.label}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}

          <Field
            label="ईमेल"
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="you@example.com"
            required
          />
          <Field
            label="पासवर्ड"
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="कम से कम 8 अक्षर"
            required
            minLength={mode === 'signup' ? 8 : 1}
          />

          {error && <Alert>{error}</Alert>}

          <Button type="submit" className="w-full" disabled={busy}>
            {busy ? 'रुकिए…' : mode === 'login' ? 'साइन इन' : 'खाता बनाएँ'}
          </Button>
        </form>

        <p className="mt-5 text-center text-sm text-ink-500">
          {mode === 'login' ? (
            <>
              खाता नहीं है?{' '}
              <Link className="font-medium text-saffron-700 hover:underline" to="/signup">
                साइन अप करें
              </Link>
            </>
          ) : (
            <>
              पहले से खाता है?{' '}
              <Link className="font-medium text-saffron-700 hover:underline" to="/login">
                साइन इन करें
              </Link>
            </>
          )}
        </p>
      </div>

      <p className="mt-4 text-center text-xs text-ink-400">
        डेमो खाते: pathak@katha.app / katha12345 (पाठक) · lekhak@katha.app / katha12345 (लेखक)
      </p>
    </div>
  );
}

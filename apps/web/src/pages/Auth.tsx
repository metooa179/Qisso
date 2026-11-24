import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { LANGUAGES } from '@katha/shared';
import { Icon } from '../components/Icon';
import { MeeraAvatar } from '../components/SupportBot';
import { Alert } from '../components/UI';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { usePrefs } from '../lib/prefs';

type Step = 'welcome' | 'phone' | 'otp' | 'email';

/**
 * Sign-in wall. The app is closed until a session exists, so this screen is the
 * only thing an anonymous visitor ever sees — it keeps the reference layout:
 * story collage, phone / Google / Facebook, then email as the fallback.
 */
export function Auth({ mode: initialMode = 'login' }: { mode?: 'login' | 'signup' }) {
  const { signIn, signUp, adoptSession, user } = useAuth();
  const { locale, setLocale } = usePrefs();
  const navigate = useNavigate();
  const location = useLocation();
  const next = (location.state as { next?: string } | null)?.next ?? '/';

  const [step, setStep] = useState<Step>('welcome');
  const [mode, setMode] = useState<'login' | 'signup'>(initialMode);
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [devCode, setDevCode] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<'READER' | 'WRITER'>('READER');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (user) navigate(next, { replace: true });
  }, [user, navigate, next]);

  async function guard(task: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await task();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const requestCode = () =>
    guard(async () => {
      if (!/^[0-9]{10}$/.test(phone)) {
        setError('10 अंकों का मोबाइल नंबर डालें');
        return;
      }
      const challenge = await api.requestPhoneCode(phone);
      setDevCode(challenge.devCode);
      setStep('otp');
    });

  const verifyCode = () =>
    guard(async () => {
      const session = await api.verifyPhoneCode({ phone, code: otp, displayName: displayName || undefined });
      adoptSession(session);
      navigate(next, { replace: true });
    });

  const social = (provider: 'google' | 'facebook') =>
    guard(async () => {
      const session = await api.socialSignIn({ provider });
      adoptSession(session);
      navigate(next, { replace: true });
    });

  const submitEmail = (event: React.FormEvent) => {
    event.preventDefault();
    void guard(async () => {
      if (mode === 'login') await signIn(email, password);
      else await signUp({ email, password, displayName, role, locale });
      navigate(next, { replace: true });
    });
  };

  return (
    <div className="relative min-h-screen overflow-hidden bg-[#0b0b0d] text-white">
      {/* Soft story collage behind the logo, matching the reference art direction. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-64 overflow-hidden" aria-hidden="true">
        <div className="mx-auto flex h-full max-w-md items-start justify-center gap-2 px-6 pt-6 opacity-55 blur-[3px]">
          {[
            'from-[#2a1b3d] to-[#120b18]',
            'from-[#5a1d22] to-[#1a0a0c]',
            'from-[#1d3a4a] to-[#0a1418]',
            'from-[#4a3a12] to-[#140f06]',
          ].map((tone, index) => (
            <div
              key={tone}
              className={`flex-1 rounded-xl bg-gradient-to-b ${tone}`}
              style={{ height: index % 2 === 0 ? '62%' : '80%' }}
            />
          ))}
        </div>
        <div className="absolute inset-0 bg-gradient-to-b from-[#0b0b0d]/30 via-[#0b0b0d]/80 to-[#0b0b0d]" />
      </div>

      <div className="relative mx-auto flex min-h-screen w-full max-w-md flex-col px-5 pb-8 pt-5">
        <div className="flex justify-end">
          <label className="flex items-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-3 py-1.5 text-xs text-white/90 backdrop-blur">
            <Icon name="globe" size={13} />
            <select
              value={locale}
              onChange={(event) => setLocale(event.target.value as typeof locale)}
              className="bg-transparent text-xs outline-none [&>option]:text-night-950"
              aria-label="भाषा"
            >
              {LANGUAGES.map((language) => (
                <option key={language.code} value={language.code}>
                  {language.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="mt-10 flex flex-col items-center text-center">
          <span className="grid h-20 w-20 place-items-center rounded-full bg-[#d81f26] font-display text-4xl font-semibold text-white shadow-[0_10px_40px_rgba(216,31,38,0.45)]">
            क
          </span>
          <h1 className="mt-6 font-display text-[26px] font-semibold leading-tight">
            कथा में आपका स्वागत है
          </h1>
          <p className="mt-2 text-sm text-white/70">
            पढ़ें हज़ारों कहानियाँ बिल्कुल मुफ़्त अपनी मातृभाषा में!
          </p>
        </div>

        <div className="mt-8 rounded-2xl border border-white/12 bg-white/[0.04] p-4">
          {error && (
            <div className="mb-3">
              <Alert>{error}</Alert>
            </div>
          )}

          {step === 'welcome' && (
            <div className="space-y-3">
              <button
                onClick={() => setStep('phone')}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/20 bg-white/[0.06] px-4 py-3.5 text-sm font-semibold text-white transition hover:bg-white/10"
              >
                <span className="grid h-6 w-6 place-items-center rounded-full bg-[#3ddc4a] text-[#0b0b0d]">
                  <Icon name="phone" size={13} />
                </span>
                फ़ोन नंबर के साथ आगे बढ़ें
              </button>

              <div className="grid grid-cols-2 gap-3">
                <button
                  onClick={() => void social('google')}
                  disabled={busy}
                  className="flex items-center justify-center gap-2 rounded-xl border border-white/20 bg-white/[0.06] px-3 py-3 text-sm font-medium text-white transition hover:bg-white/10 disabled:opacity-50"
                >
                  <span className="grid h-5 w-5 place-items-center rounded-full bg-white text-[12px] font-bold text-[#4285F4]">
                    G
                  </span>
                  Google
                </button>
                <button
                  onClick={() => void social('facebook')}
                  disabled={busy}
                  className="flex items-center justify-center gap-2 rounded-xl border border-white/20 bg-white/[0.06] px-3 py-3 text-sm font-medium text-white transition hover:bg-white/10 disabled:opacity-50"
                >
                  <span className="grid h-5 w-5 place-items-center rounded-full bg-[#1877F2] text-[12px] font-bold text-white">
                    f
                  </span>
                  Facebook
                </button>
              </div>

              <button
                onClick={() => setStep('email')}
                className="flex w-full items-center justify-center gap-2 py-3 text-sm font-semibold text-[#14b8d0]"
              >
                <Icon name="mail" size={15} />
                ईमेल से साइन इन करें
              </button>
            </div>
          )}

          {step === 'phone' && (
            <form
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                void requestCode();
              }}
            >
              <label className="block text-left">
                <span className="text-xs text-white/60">मोबाइल नंबर</span>
                <div className="mt-1 flex items-center gap-2 rounded-xl border border-white/20 bg-black/30 px-3">
                  <span className="text-sm text-white/60">+91</span>
                  <input
                    value={phone}
                    onChange={(event) => setPhone(event.target.value.replace(/\D/g, '').slice(0, 10))}
                    inputMode="numeric"
                    placeholder="98765 43210"
                    className="w-full bg-transparent py-3 text-sm text-white outline-none placeholder:text-white/30"
                    autoFocus
                  />
                </div>
              </label>
              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-xl bg-[#14b8d0] py-3 text-sm font-semibold text-[#04191d] disabled:opacity-50"
              >
                {busy ? 'भेज रहे हैं…' : 'OTP भेजें'}
              </button>
              <button type="button" onClick={() => setStep('welcome')} className="w-full py-1 text-xs text-white/60">
                वापस
              </button>
            </form>
          )}

          {step === 'otp' && (
            <form
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                void verifyCode();
              }}
            >
              <p className="text-left text-xs text-white/60">
                {phone} पर भेजा गया 6 अंकों का कोड डालें
              </p>
              <input
                value={otp}
                onChange={(event) => setOtp(event.target.value.replace(/\D/g, '').slice(0, 6))}
                inputMode="numeric"
                placeholder="______"
                className="w-full rounded-xl border border-white/20 bg-black/30 px-3 py-3 text-center text-lg tracking-[0.5em] text-white outline-none placeholder:text-white/20"
                autoFocus
              />
              {devCode && (
                <p className="rounded-lg bg-white/5 px-3 py-2 text-left text-[11px] text-white/60">
                  डेमो कोड: <span className="font-semibold text-white">{devCode}</span> (लाइव ऐप में SMS
                  से आएगा)
                </p>
              )}
              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-xl bg-[#14b8d0] py-3 text-sm font-semibold text-[#04191d] disabled:opacity-50"
              >
                {busy ? 'जाँच रहे हैं…' : 'आगे बढ़ें'}
              </button>
              <button type="button" onClick={() => setStep('phone')} className="w-full py-1 text-xs text-white/60">
                नंबर बदलें
              </button>
            </form>
          )}

          {step === 'email' && (
            <form className="space-y-3" onSubmit={submitEmail}>
              {mode === 'signup' && (
                <>
                  <input
                    value={displayName}
                    onChange={(event) => setDisplayName(event.target.value)}
                    placeholder="आपका नाम"
                    className="w-full rounded-xl border border-white/20 bg-black/30 px-3 py-3 text-sm text-white outline-none placeholder:text-white/30"
                    required
                    minLength={2}
                  />
                  <div className="grid grid-cols-2 gap-2">
                    {(['READER', 'WRITER'] as const).map((option) => (
                      <button
                        type="button"
                        key={option}
                        onClick={() => setRole(option)}
                        className={`rounded-xl border px-3 py-2.5 text-sm transition ${
                          role === option
                            ? 'border-[#14b8d0] bg-[#14b8d0]/15 text-white'
                            : 'border-white/20 text-white/70'
                        }`}
                      >
                        {option === 'READER' ? 'पढ़ना है' : 'लिखना है'}
                      </button>
                    ))}
                  </div>
                </>
              )}
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@example.com"
                className="w-full rounded-xl border border-white/20 bg-black/30 px-3 py-3 text-sm text-white outline-none placeholder:text-white/30"
                required
              />
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="पासवर्ड (कम से कम 8 अक्षर)"
                className="w-full rounded-xl border border-white/20 bg-black/30 px-3 py-3 text-sm text-white outline-none placeholder:text-white/30"
                required
                minLength={mode === 'signup' ? 8 : 1}
              />
              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-xl bg-[#14b8d0] py-3 text-sm font-semibold text-[#04191d] disabled:opacity-50"
              >
                {busy ? 'रुकिए…' : mode === 'login' ? 'साइन इन' : 'खाता बनाएँ'}
              </button>
              <div className="flex items-center justify-between text-xs text-white/60">
                <button
                  type="button"
                  onClick={() => setMode(mode === 'login' ? 'signup' : 'login')}
                  className="font-medium text-[#14b8d0]"
                >
                  {mode === 'login' ? 'नया खाता बनाएँ' : 'पहले से खाता है? साइन इन'}
                </button>
                <button type="button" onClick={() => setStep('welcome')}>
                  वापस
                </button>
              </div>
            </form>
          )}
        </div>

        <div className="mt-6 flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.03] p-3">
          <MeeraAvatar size={36} />
          <p className="text-[11px] leading-relaxed text-white/60">
            मदद चाहिए? <span className="font-semibold text-white/85">मीरा</span> से पूछें — कॉइन,
            मेंबरशिप, प्राइवेसी या कहानी लिखने के बारे में। साइन इन के बाद नीचे दाईं ओर मीरा मिलेंगी।
          </p>
        </div>

        <div className="mt-auto pt-8 text-center text-[11px] leading-relaxed text-white/50">
          आगे बढ़कर, आप हमारी{' '}
          <Link to="/terms" className="text-[#14b8d0]">
            सेवा की शर्तों
          </Link>{' '}
          और{' '}
          <Link to="/privacy" className="text-[#14b8d0]">
            गोपनीयता नीति
          </Link>{' '}
          से सहमत होते हैं।
          <p className="mt-2 text-white/35">
            डेमो: pathak@katha.app · lekhak@katha.app · admin@katha.app — पासवर्ड katha12345
          </p>
        </div>
      </div>
    </div>
  );
}

import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ApiError, SYSTEM_LANGUAGES } from '@qisso/shared';
import { Icon } from '../components/Icon';
import { MeeraAvatar } from '../components/SupportBot';
import { Alert } from '../components/UI';
import { api, errorMessage } from '../lib/api';
import { useContentLanguages } from '../lib/languages';
import { useAuth } from '../lib/auth';
import { usePrefs } from '../lib/prefs';

type Step = 'welcome' | 'phone' | 'otp' | 'email';

/**
 * Sign-in wall. The app is closed until a session exists, so this screen is the
 * only thing an anonymous visitor ever sees — it keeps the reference layout:
 * story collage, phone / Google / Facebook, then email as the fallback.
 */
export function Auth({ mode: initialMode = 'login' }: { mode?: 'login' | 'signup' }) {
  const { signIn, signUp, adoptSession, user, sessionExpired, clearSessionExpired } = useAuth();
  const { locale, setLocale, t } = usePrefs();
  const contentLanguages = useContentLanguages();
  const navigate = useNavigate();
  // Signing in always lands on the homepage, whatever page sent the reader here.
  const HOME = '/';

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
  const [totpCode, setTotpCode] = useState('');
  const [needsTotp, setNeedsTotp] = useState(false);

  // The notice is for this arrival only: the next attempt clears it so a real error
  // is not hidden behind a stale "session ended".
  useEffect(() => () => clearSessionExpired(), [clearSessionExpired]);

  useEffect(() => {
    if (user) navigate(HOME, { replace: true });
  }, [user, navigate]);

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
        setError(t('invalidPhone'));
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
      navigate(HOME, { replace: true });
    });

  const social = (provider: 'google' | 'facebook' | 'apple') =>
    guard(async () => {
      const session = await api.socialSignIn({ provider });
      adoptSession(session);
      navigate(HOME, { replace: true });
    });

  const submitEmail = (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    void (async () => {
      try {
        if (mode === 'login') await signIn(email, password, needsTotp ? totpCode : undefined);
        else await signUp({ email, password, displayName, role, locale });
        navigate(HOME, { replace: true });
      } catch (err) {
        // A 2FA account answers `totp_required` once the password is right; that
        // is a prompt, not a failure, so the password field stays filled.
        if (err instanceof ApiError && err.code === 'totp_required') setNeedsTotp(true);
        setError(errorMessage(err));
      } finally {
        setBusy(false);
      }
    })();
  };

  return (
    <div className="min-h-screen bg-[#0b0b0d] text-white lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,470px)]">
      {/* Cover art: a banner on phones, a full-height panel from lg up. */}
      <div className="relative h-48 w-full overflow-hidden sm:h-64 lg:h-screen">
        <img
          src="/qisso-cover.svg"
          alt=""
          className="h-full w-full object-cover object-center"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#0b0b0d] via-[#0b0b0d]/25 to-transparent lg:bg-gradient-to-r lg:from-transparent lg:via-[#0b0b0d]/10 lg:to-[#0b0b0d]" />
        <div className="absolute inset-x-4 bottom-3 sm:inset-x-6 lg:inset-x-10 lg:bottom-10">
          <p className="font-display text-lg font-semibold sm:text-xl lg:text-3xl">{t('appName')}</p>
          <p className="mt-1 text-[11px] text-white/80 sm:text-xs lg:text-sm">{t('tagline')}</p>
          <p className="mt-1 hidden text-[11px] text-white/55 sm:block">
            {contentLanguages.length}{' '}
            {t('languagesCount', { count: contentLanguages.length })} · {t('storiesCount')} ·{' '}
            {t('readFree')}
          </p>
        </div>
      </div>

      <div className="relative flex min-h-[calc(100vh-12rem)] w-full flex-col px-5 pb-8 pt-5 sm:min-h-0 lg:h-screen lg:min-h-0 lg:overflow-y-auto lg:justify-center lg:px-10">
        <div className="mx-auto flex w-full max-w-md flex-1 flex-col">
        <div className="flex justify-end">
          <label className="flex items-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-3 py-1.5 text-xs text-white/90 backdrop-blur">
            <Icon name="globe" size={13} />
            <select
              value={locale}
              onChange={(event) => setLocale(event.target.value as typeof locale)}
              className="bg-transparent text-xs outline-none [&>option]:text-night-950"
              aria-label={t('language')}
            >
              {SYSTEM_LANGUAGES.map((language) => (
                <option key={language.code} value={language.code}>
                  {language.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="mt-10 flex flex-col items-center text-center">
          <span className="grid h-20 w-20 place-items-center rounded-full bg-[#14b8d0] font-display text-4xl font-semibold text-[#04191d] shadow-[0_10px_40px_rgba(20,184,208,0.35)]">
            Q
          </span>
          <h1 className="mt-6 font-display text-[26px] font-semibold leading-tight">
            {t('welcome')}
          </h1>
          <p className="mt-2 text-sm text-white/70">
            {t('welcomeSub')}
          </p>
        </div>

        <div className="mt-8 rounded-2xl border border-white/12 bg-white/[0.04] p-4">
          {sessionExpired && !error && (
            <div className="mb-3">
              <Alert>{t('sessionExpired')}</Alert>
            </div>
          )}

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
                {t('continuePhone')}
              </button>

              <div className="grid grid-cols-3 gap-2">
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
                {/* Apple asks for this button wherever the app also offers Google. */}
                <button
                  onClick={() => void social('apple')}
                  disabled={busy}
                  className="flex items-center justify-center gap-2 rounded-xl border border-white/20 bg-white/[0.06] px-3 py-3 text-sm font-medium text-white transition hover:bg-white/10 disabled:opacity-50"
                >
                  <span className="grid h-5 w-5 place-items-center rounded-full bg-white text-[13px] font-bold text-black">
                    &#63743;
                  </span>
                  Apple
                </button>
              </div>

              <button
                onClick={() => setStep('email')}
                className="flex w-full items-center justify-center gap-2 py-3 text-sm font-semibold text-[#14b8d0]"
              >
                <Icon name="mail" size={15} />
                {t('emailSignIn')}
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
                <span className="text-xs text-white/60">{t('mobileNumber')}</span>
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
                {busy ? t('sendingCode') : t('sendCode')}
              </button>
              <button type="button" onClick={() => setStep('welcome')} className="w-full py-1 text-xs text-white/60">
                {t('back')}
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
                +91 {phone} · {t('otpSentNote')}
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
                  {t('demoCode')}: <span className="font-semibold text-white">{devCode}</span> ·{' '}
                  {t('demoCodeHint')}
                </p>
              )}
              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-xl bg-[#14b8d0] py-3 text-sm font-semibold text-[#04191d] disabled:opacity-50"
              >
                {busy ? t('verifying') : t('verifyCode')}
              </button>
              <button type="button" onClick={() => setStep('phone')} className="w-full py-1 text-xs text-white/60">
                {t('changeNumber')}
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
                    placeholder={t('displayName')}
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
                        {option === 'READER' ? t('reader') : t('writer')}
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
                placeholder={`${t('password')} (8+)`}
                className="w-full rounded-xl border border-white/20 bg-black/30 px-3 py-3 text-sm text-white outline-none placeholder:text-white/30"
                required
                minLength={mode === 'signup' ? 8 : 1}
              />
              {needsTotp && (
                <input
                  value={totpCode}
                  onChange={(event) => setTotpCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder={t('totpCodePlaceholder')}
                  className="w-full rounded-xl border border-white/20 bg-black/30 px-3 py-3 tracking-[0.4em] text-sm text-white outline-none placeholder:tracking-normal placeholder:text-white/30"
                  required
                />
              )}
              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-xl bg-[#14b8d0] py-3 text-sm font-semibold text-[#04191d] disabled:opacity-50"
              >
                {busy ? t('loading') : mode === 'login' ? t('signIn') : t('createAccount')}
              </button>
              <div className="flex items-center justify-between text-xs text-white/60">
                <button
                  type="button"
                  onClick={() => setMode(mode === 'login' ? 'signup' : 'login')}
                  className="font-medium text-[#14b8d0]"
                >
                  {mode === 'login' ? t('newAccount') : t('existingAccount')}
                </button>
                {mode === 'login' ? (
                  <Link to="/forgot-password" className="text-[#14b8d0]">
                    {t('forgotPassword')}
                  </Link>
                ) : (
                  <button type="button" onClick={() => setStep('welcome')}>
                    {t('back')}
                  </button>
                )}
              </div>
            </form>
          )}
        </div>

        <div className="mt-6 flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.03] p-3">
          <MeeraAvatar size={36} />
          <p className="text-[11px] leading-relaxed text-white/60">{t('authHelp')}</p>
        </div>

        <div className="mt-auto pt-8 text-center text-[11px] leading-relaxed text-white/50">
          {t('legalIntro')}{' '}
          <Link to="/terms" className="text-[#14b8d0]">
            {t('terms')}
          </Link>{' '}
          ·{' '}
          <Link to="/privacy" className="text-[#14b8d0]">
            {t('privacyPolicy')}
          </Link>
          {import.meta.env.DEV && (
            <p className="mt-2 text-white/35">
              {t('demoLogins')}: pathak@qisso.app · lekhak@qisso.app · admin@qisso.app —
              qisso12345
            </p>
          )}
        </div>
        </div>
      </div>
    </div>
  );
}

import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, errorMessage } from '../lib/api';
import { usePrefs } from '../lib/prefs';

type Mode = 'email' | 'phone';

/**
 * Password recovery, both halves of PRD §6.3: a reset link by mail, or an OTP to
 * the registered phone when the mailbox is out of reach. The same screen finishes
 * the job once the reader arrives from the link.
 */
export function Recovery({ mode }: { mode: 'forgot' | 'reset' }) {
  const { t } = usePrefs();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';

  const [channel, setChannel] = useState<Mode>('email');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [otpStage, setOtpStage] = useState<'request' | 'reset'>('request');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function sendLink() {
    setBusy(true);
    setError('');
    try {
      const result = await api.forgotPassword(email);
      setNotice(result.devLink ? `${t('resetLinkSent')} ${result.devLink}` : t('resetLinkSent'));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function sendOtp() {
    setBusy(true);
    setError('');
    try {
      const result = await api.forgotPasswordOtp(phone);
      setDevCode(result.devCode ?? null);
      setOtpStage('reset');
      setNotice(t('otpSentTo', { phone }));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function resetWithOtp() {
    setBusy(true);
    setError('');
    try {
      await api.resetPasswordOtp({ phone, code, password });
      navigate('/login', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function resetWithToken() {
    setBusy(true);
    setError('');
    try {
      await api.resetPassword({ token, password });
      navigate('/login', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const finish = mode === 'reset' ? resetWithToken : resetWithOtp;

  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-5 py-10">
      <Link to="/login" className="mb-6 text-sm text-ink-500">
        ← {t('signIn')}
      </Link>
      <h1 className="font-display text-2xl font-semibold text-ink-900">
        {mode === 'reset' ? t('setNewPassword') : t('recoveryTitle')}
      </h1>
      <p className="mt-2 text-sm text-ink-500">{t('recoveryHint')}</p>

      {error && (
        <p className="mt-4 rounded-xl border border-coral-400/40 bg-coral-400/10 px-3 py-2 text-xs text-coral-400">
          {error}
        </p>
      )}
      {notice && !error && (
        <p className="mt-4 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs break-all text-emerald-400">
          {notice}
        </p>
      )}

      {mode === 'forgot' && (
        <div className="mt-4 flex gap-2">
          <button
            onClick={() => setChannel('email')}
            className={`chip ${channel === 'email' ? 'chip-active' : ''}`}
          >
            {t('recoveryByEmail')}
          </button>
          <button
            onClick={() => setChannel('phone')}
            className={`chip ${channel === 'phone' ? 'chip-active' : ''}`}
          >
            {t('recoveryByPhone')}
          </button>
        </div>
      )}

      <form
        className="card mt-4 space-y-3 p-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (mode === 'reset') return void finish();
          if (channel === 'email') return void sendLink();
          return otpStage === 'request' ? void sendOtp() : void finish();
        }}
      >
        {mode === 'forgot' && channel === 'email' && (
          <>
            <label className="block">
              <span className="label">{t('email')}</span>
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                className="field"
                placeholder="you@example.com"
                required
              />
            </label>
            <button type="submit" disabled={busy} className="btn-primary w-full">
              {busy ? t('loading') : t('sendResetLink')}
            </button>
          </>
        )}

        {mode === 'forgot' && channel === 'phone' && (
          <>
            <label className="block">
              <span className="label">{t('mobileNumber')}</span>
              <input
                value={phone}
                onChange={(event) => setPhone(event.target.value.replace(/\D/g, '').slice(0, 10))}
                inputMode="numeric"
                className="field"
                placeholder="98765 43210"
                required
                readOnly={otpStage === 'reset'}
              />
            </label>
            {otpStage === 'reset' && (
              <>
                <label className="block">
                  <span className="label">{t('otpLabel')}</span>
                  <input
                    value={code}
                    onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    className="field tracking-[0.4em]"
                    placeholder="______"
                    required
                  />
                </label>
                <label className="block">
                  <span className="label">{t('newPasswordHint')}</span>
                  <input
                    type="password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    className="field"
                    minLength={8}
                    required
                  />
                </label>
                {devCode && (
                  <p className="text-[11px] text-ink-400">
                    {t('demoCode')}: <span className="font-semibold">{devCode}</span> ·{' '}
                    {t('demoCodeHint')}
                  </p>
                )}
              </>
            )}
            <button type="submit" disabled={busy} className="btn-primary w-full">
              {busy ? t('loading') : otpStage === 'request' ? t('sendOtp') : t('savePassword')}
            </button>
            {otpStage === 'reset' && (
              <button
                type="button"
                onClick={() => {
                  setOtpStage('request');
                  setCode('');
                  setPassword('');
                  setNotice('');
                }}
                className="btn-quiet w-full"
              >
                {t('changeNumber')}
              </button>
            )}
          </>
        )}

        {mode === 'reset' && (
          <>
            <label className="block">
              <span className="label">{t('newPasswordHint')}</span>
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="field"
                minLength={8}
                required
                autoFocus
              />
            </label>
            <button type="submit" disabled={busy || !token} className="btn-primary w-full">
              {busy ? t('loading') : t('savePassword')}
            </button>
            {!token && <p className="text-[11px] text-coral-400">{t('resetLinkInvalid')}</p>}
          </>
        )}
      </form>
    </div>
  );
}

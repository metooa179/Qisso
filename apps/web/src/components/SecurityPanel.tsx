import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { usePrefs } from '../lib/prefs';

/**
 * PRD §43 "Admin MFA available". The server can demand a second factor; without a
 * place to enrol, that demand is a lockout. Enrolment is two steps on purpose —
 * the secret is shown once, and nothing is switched on until a code proves the
 * authenticator app really has it.
 */
export function SecurityPanel({ required }: { required: boolean }) {
  const { t } = usePrefs();
  const [status, setStatus] = useState<{ enabled: boolean; setupStarted: boolean; required: boolean } | null>(
    null,
  );
  const [secret, setSecret] = useState<string | null>(null);
  const [otpauthUrl, setOtpauthUrl] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const next = await api.twoFactorStatus().catch(() => null);
    if (next) setStatus(next);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const started = await api.twoFactorSetup();
      setSecret(started.secret);
      setOtpauthUrl(started.otpauthUrl);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const enable = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.twoFactorEnable(code.trim());
      setSecret(null);
      setOtpauthUrl(null);
      setCode('');
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const disable = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.twoFactorDisable({ password, code: code.trim() });
      setPassword('');
      setCode('');
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const enabled = status?.enabled ?? false;
  const mustEnrol = required || status?.required === true;

  return (
    <section id="security" className="card mt-4 scroll-mt-32 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-ink-900">{t('twoFactorTitle')}</h2>
          <p className="text-[11px] text-ink-500">{t('twoFactorHint')}</p>
        </div>
        <span
          className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
            enabled ? 'bg-emerald-500/15 text-emerald-600' : 'bg-amber-500/15 text-amber-600'
          }`}
        >
          {enabled ? t('twoFactorOn') : t('twoFactorOff')}
        </span>
      </div>

      {mustEnrol && !enabled && (
        <p className="mt-3 rounded-xl bg-amber-500/10 px-3 py-2 text-[11px] text-amber-700">
          {t('twoFactorRequired')}
        </p>
      )}

      {error && (
        <p role="alert" className="mt-3 rounded-xl bg-rose-500/10 px-3 py-2 text-[11px] text-rose-600">
          {error}
        </p>
      )}

      {!enabled && !secret && (
        <button onClick={start} disabled={busy} className="btn-primary mt-3 w-full text-sm">
          {t('twoFactorStart')}
        </button>
      )}

      {!enabled && secret && (
        <div className="mt-3 space-y-2">
          <p className="text-[11px] text-ink-500">{t('twoFactorScanHint')}</p>
          <code className="block break-all rounded-xl bg-ink-200/60 px-3 py-2 text-xs text-ink-900">
            {secret}
          </code>
          {otpauthUrl && (
            <a
              href={otpauthUrl}
              className="block break-all text-[11px] text-accent-600 underline"
            >
              {t('twoFactorOpenApp')}
            </a>
          )}
          <input
            value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="123456"
            className="input text-center text-lg tracking-[0.4em]"
            aria-label={t('twoFactorCode')}
          />
          <button
            onClick={enable}
            disabled={busy || code.length !== 6}
            className="btn-primary w-full text-sm"
          >
            {t('twoFactorConfirm')}
          </button>
        </div>
      )}

      {enabled && (
        <div className="mt-3 space-y-2">
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder={t('password')}
            className="input"
            aria-label={t('password')}
          />
          <input
            value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder={t('twoFactorCode')}
            className="input text-center tracking-[0.3em]"
            aria-label={t('twoFactorCode')}
          />
          <button
            onClick={disable}
            disabled={busy || code.length !== 6 || password.length === 0}
            className="btn-quiet w-full text-xs text-rose-600"
          >
            {t('twoFactorDisable')}
          </button>
        </div>
      )}
    </section>
  );
}

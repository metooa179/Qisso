import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from 'react';
import { usePrefs } from '../lib/prefs';

export function Spinner({ label }: { label?: string }) {
  const { t } = usePrefs();
  return (
    <div className="flex items-center justify-center gap-3 py-16 text-sm text-ink-400">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-ink-300 border-t-saffron-500" />
      {label ?? t('loading')}
    </div>
  );
}

export function EmptyState({
  title,
  hint,
  action,
}: {
  title: string;
  hint?: string;
  action?: ReactNode;
}) {
  return (
    <div className="card flex flex-col items-center gap-3 px-6 py-14 text-center">
      <span className="font-display text-3xl text-ink-300">Q</span>
      <h3 className="text-lg font-semibold text-ink-800">{title}</h3>
      {hint && <p className="max-w-sm text-sm text-ink-500">{hint}</p>}
      {action}
    </div>
  );
}

export function Field({
  label,
  hint,
  error,
  className,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; error?: string }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      <input
        className={`field ${error ? 'border-coral-500/70' : ''} ${className ?? ''}`}
        aria-invalid={error ? true : undefined}
        {...props}
      />
      {error ? (
        <span className="mt-1 block text-xs text-coral-400">{error}</span>
      ) : (
        hint && <span className="mt-1 block text-xs text-ink-400">{hint}</span>
      )}
    </label>
  );
}

export function TextArea({
  label,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      <textarea className="field min-h-24 resize-y" {...props} />
    </label>
  );
}

export function Alert({ tone = 'error', children }: { tone?: 'error' | 'info'; children: ReactNode }) {
  const styles =
    tone === 'error'
      ? 'border-coral-500/40 bg-coral-500/10 text-coral-400'
      : 'border-saffron-500/40 bg-saffron-500/10 text-saffron-600';
  return (
    <div className={`rounded-xl border px-3.5 py-2.5 text-sm ${styles}`} role="alert">
      {children}
    </div>
  );
}

export function CoinPill({ coins, className = '' }: { coins: number; className?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border border-gold-500/40 bg-gold-500/10 px-2.5 py-1 text-xs font-semibold text-gold-400 ${className}`}
    >
      <span className="grid h-4 w-4 place-items-center rounded-full bg-gold-500 text-[9px] text-night-950">
        ₹
      </span>
      {coins.toLocaleString('en-IN')}
    </span>
  );
}

export function Avatar({ name, size = 36, src }: { name: string; size?: number; src?: string | null }) {
  if (src) {
    return (
      <img
        src={src}
        alt={name}
        className="shrink-0 rounded-full object-cover"
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <span
      className="grid shrink-0 place-items-center rounded-full bg-gradient-to-br from-saffron-500 to-coral-500 font-display text-night-950"
      style={{ width: size, height: size, fontSize: size * 0.4 }}
    >
      {name.trim().slice(0, 1)}
    </span>
  );
}

export function Modal({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = usePrefs();
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-ink-950/50 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md animate-fade-up rounded-2xl border border-ink-300 bg-ink-100 p-6 shadow-lift">
        <div className="mb-4 flex items-start justify-between gap-4">
          <h3 className="text-lg font-semibold text-ink-900">{title}</h3>
          <button className="btn-quiet -mr-2 -mt-1 px-2" onClick={onClose} aria-label={t('close')}>
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="rounded-xl border border-ink-200 bg-ink-200/50 px-4 py-3">
      <div className="text-xs uppercase tracking-wider text-ink-400">{label}</div>
      <div className="mt-1 font-display text-xl text-ink-900">{value}</div>
    </div>
  );
}

export function Button({
  variant = 'primary',
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'accent' | 'ghost' | 'quiet';
}) {
  const map = {
    primary: 'btn-primary',
    accent: 'btn-accent',
    ghost: 'btn-ghost',
    quiet: 'btn-quiet',
  } as const;
  return <button className={`${map[variant]} ${className}`} {...props} />;
}

import type { StringKey, TickTier } from '@qisso/shared';
import { usePrefs } from '../lib/prefs';

/**
 * Blue tick, three tiers. Silver, gold and diamond keep the same tick shape so the
 * badge still reads as "verified" at 12px, and differ only in colour.
 */
const TIER_STYLE: Record<TickTier, { from: string; to: string; stroke: string }> = {
  SILVER: { from: '#e8eef5', to: '#9fb0c4', stroke: '#5b6b7d' },
  GOLD: { from: '#ffe08a', to: '#d9a017', stroke: '#8a6100' },
  DIAMOND: { from: '#9ff2ff', to: '#2aa8e0', stroke: '#0d5f86' },
};

const TIER_LABEL: Record<TickTier, StringKey> = {
  SILVER: 'verifiedSilver',
  GOLD: 'verifiedGold',
  DIAMOND: 'verifiedDiamond',
};

const TIER_NAME: Record<TickTier, StringKey> = {
  SILVER: 'tickSilver',
  GOLD: 'tickGold',
  DIAMOND: 'tickDiamond',
};

export function VerifiedBadge({
  size = 14,
  tier = 'SILVER',
  className = '',
  title,
}: {
  size?: number;
  tier?: TickTier;
  className?: string;
  title?: string;
}) {
  const { t } = usePrefs();
  const style = TIER_STYLE[tier] ?? TIER_STYLE.SILVER;
  const label = title ?? t(TIER_LABEL[tier] ?? TIER_LABEL.SILVER);
  const gradientId = `tick-${tier}-${size}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className={`inline-block shrink-0 ${className}`}
      role="img"
      aria-label={label}
    >
      <title>{label}</title>
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={style.from} />
          <stop offset="100%" stopColor={style.to} />
        </linearGradient>
      </defs>
      <path
        d="M12 2.2l2.4 1.9 3-.3 1 2.9 2.6 1.6-1 2.9 1 2.9-2.6 1.6-1 2.9-3-.3L12 21.8l-2.4-1.9-3 .3-1-2.9L3 15.7l1-2.9-1-2.9 2.6-1.6 1-2.9 3 .3L12 2.2z"
        fill={`url(#${gradientId})`}
        stroke={style.stroke}
        strokeWidth="0.8"
      />
      <path
        d="m8.4 12.2 2.4 2.4 4.8-4.9"
        fill="none"
        stroke="#1b1611"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Name + optional tick, used everywhere a member is credited. */
export function VerifiedName({
  name,
  verified,
  tier = 'SILVER',
  className = '',
  size = 14,
}: {
  name: string;
  verified?: boolean;
  tier?: TickTier | null;
  className?: string;
  size?: number;
}) {
  const { t } = usePrefs();
  return (
    <span className={`inline-flex min-w-0 items-center gap-1 ${className}`}>
      <span className="truncate">{name}</span>
      {verified && (
        <VerifiedBadge
          size={size}
          tier={tier ?? 'SILVER'}
          title={t('verifiedName', { name })}
        />
      )}
    </span>
  );
}

/** Three-up legend used on the membership page. */
export function TickTierLegend() {
  const { t } = usePrefs();
  return (
    <div className="grid grid-cols-3 gap-2">
      {(['SILVER', 'GOLD', 'DIAMOND'] as TickTier[]).map((tier) => (
        <div
          key={tier}
          className="flex items-center justify-center gap-1.5 rounded-xl border border-ink-200 bg-ink-200/40 px-2 py-2 text-[11px] text-ink-600"
        >
          <VerifiedBadge tier={tier} size={15} />
          {t(TIER_NAME[tier])}
        </div>
      ))}
    </div>
  );
}

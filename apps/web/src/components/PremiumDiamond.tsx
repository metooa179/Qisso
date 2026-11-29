import { useId } from 'react';
import { usePrefs } from '../lib/prefs';

/**
 * Red gem marking a story published under Qisso Premium (one with paid chapters).
 * `StorySummary.isPremium` derives it, so nobody tags a story by hand.
 * Artwork source: scripts/assets/premium-diamond.svg.
 */
export function PremiumDiamond({
  className = 'h-4 w-auto',
}: {
  className?: string;
}) {
  const { t } = usePrefs();
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  return (
    <svg
      viewBox="0 0 128 118"
      role="img"
      aria-label={t('premiumBadge')}
      className={`drop-shadow-[0_1px_3px_rgba(0,0,0,0.6)] ${className}`}
    >
      <title>{t('premiumBadge')}</title>
      <defs>
        <linearGradient id={`t${uid}`} x1="31" y1="20" x2="97" y2="40" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#ff7d85" />
          <stop offset=".35" stopColor="#ff2d3a" />
          <stop offset=".75" stopColor="#c60e1b" />
          <stop offset="1" stopColor="#8e0711" />
        </linearGradient>
        <linearGradient id={`cl${uid}`} x1="8" y1="46" x2="49" y2="12" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#6d030a" />
          <stop offset=".5" stopColor="#d8111e" />
          <stop offset="1" stopColor="#ff6b73" />
        </linearGradient>
        <linearGradient id={`cr${uid}`} x1="120" y1="46" x2="79" y2="12" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#5f0209" />
          <stop offset=".5" stopColor="#b60c18" />
          <stop offset="1" stopColor="#ff4450" />
        </linearGradient>
        <linearGradient id={`tp${uid}`} x1="40" y1="12" x2="88" y2="20" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#ff6872" />
          <stop offset=".5" stopColor="#cf0f1c" />
          <stop offset="1" stopColor="#7d050e" />
        </linearGradient>
        <linearGradient id={`pc${uid}`} x1="64" y1="48" x2="64" y2="110" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#ff4a55" />
          <stop offset=".5" stopColor="#ff2836" />
          <stop offset="1" stopColor="#7a0509" />
        </linearGradient>
        <linearGradient id={`pm${uid}`} x1="0" y1="48" x2="0" y2="110" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#f01a28" />
          <stop offset=".5" stopColor="#c00e1b" />
          <stop offset="1" stopColor="#5b0308" />
        </linearGradient>
        <linearGradient id={`po${uid}`} x1="0" y1="46" x2="0" y2="110" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#b60c18" />
          <stop offset=".5" stopColor="#83060e" />
          <stop offset="1" stopColor="#3d0105" />
        </linearGradient>
        <linearGradient id={`ha${uid}`} x1="0" y1="0" x2=".85" y2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity=".95" />
          <stop offset=".5" stopColor="#ffe2e4" stopOpacity=".4" />
          <stop offset="1" stopColor="#ff9aa1" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`hb${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity=".7" />
          <stop offset=".6" stopColor="#ffc6cb" stopOpacity=".22" />
          <stop offset="1" stopColor="#ff9aa1" stopOpacity="0" />
        </linearGradient>
      </defs>

      <g stroke="#ffd6da" strokeOpacity=".3" strokeWidth=".5" strokeLinejoin="round">
        <polygon points="40,12 88,12 79,20 49,20" fill={`url(#tp${uid})`} />
        <polygon points="49,20 79,20 97,40 31,40" fill={`url(#t${uid})`} />
        <polygon points="40,12 49,20 31,40" fill={`url(#cl${uid})`} />
        <polygon points="88,12 79,20 97,40" fill={`url(#cr${uid})`} />
        <polygon points="40,12 31,40 8,46" fill={`url(#cl${uid})`} />
        <polygon points="88,12 97,40 120,46" fill={`url(#cr${uid})`} />
        <polygon points="31,40 32,47 8,46" fill="#8a0610" />
        <polygon points="31,40 48,48 32,47" fill="#c00d19" />
        <polygon points="31,40 64,48 48,48" fill="#ff4c57" />
        <polygon points="31,40 97,40 64,48" fill="#a30b16" />
        <polygon points="97,40 80,48 64,48" fill="#ff3b47" />
        <polygon points="97,40 96,47 80,48" fill="#c50e1a" />
        <polygon points="97,40 120,46 96,47" fill="#84060e" />
        <polygon points="8,46 32,47 64,110" fill={`url(#po${uid})`} />
        <polygon points="32,47 48,48 64,110" fill={`url(#pm${uid})`} />
        <polygon points="48,48 64,48 64,110" fill={`url(#pc${uid})`} />
        <polygon points="64,48 80,48 64,110" fill={`url(#pc${uid})`} />
        <polygon points="80,48 96,47 64,110" fill={`url(#pm${uid})`} />
        <polygon points="96,47 120,46 64,110" fill={`url(#po${uid})`} />
      </g>

      <g>
        <polygon points="49,20 68,20 58,33 42,33" fill={`url(#ha${uid})`} />
        <polygon points="79,20 90,26 92,34 70,32" fill="#ffffff" opacity=".16" />
        <polygon points="40,12 49,20 42,31" fill={`url(#ha${uid})`} opacity=".85" />
        <polygon points="88,12 80,18 93,23" fill="#ffffff" opacity=".28" />
        <polygon points="63,48 72,51 65,100" fill={`url(#hb${uid})`} opacity=".55" />
        <polygon points="61,48 54,52 62,88" fill={`url(#hb${uid})`} opacity=".25" />
        <polygon points="33,48 45,49 61,92" fill={`url(#hb${uid})`} opacity=".16" />
        <polygon points="95,48 84,49 68,92" fill={`url(#hb${uid})`} opacity=".12" />
        <polygon points="33,41 52,41 61,46 35,45" fill="#ffffff" opacity=".2" />
        <polygon points="10,46 24,47 58,90" fill="#ffd7da" opacity=".12" />
      </g>

      <g fill="none" stroke="#fff1f2" strokeOpacity=".7" strokeWidth=".9" strokeLinejoin="round">
        <polygon points="40,12 88,12 120,46 64,110 8,46" />
        <polygon points="49,20 79,20 97,40 31,40" />
      </g>
      <g fill="none" stroke="#ffa9b0" strokeOpacity=".38" strokeWidth=".45">
        <path d="M40 12 49 20 31 40M88 12 79 20 97 40M49 20 97 40M79 20 31 40M8 46 31 40M120 46 97 40" />
        <path d="M8 46 32 47 48 48 64 48 80 48 96 47 120 46" />
        <path d="M32 47 64 110M48 48 64 110M64 48 64 110M80 48 64 110M96 47 64 110" />
      </g>
    </svg>
  );
}

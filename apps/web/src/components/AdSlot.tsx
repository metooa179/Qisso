import { useEffect, useRef, useState } from 'react';
import type { AdPlacement } from '@qisso/shared';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { usePrefs } from '../lib/prefs';

const ADSENSE_CLIENT = import.meta.env.VITE_ADSENSE_CLIENT as string | undefined;

/* Reader pages paint their own paper, so the ad shell must tint from the text
   colour it inherits instead of the app palette. */
const NEUTRAL_SURFACE = {
  borderColor: 'color-mix(in srgb, currentColor 22%, transparent)',
  background: 'color-mix(in srgb, currentColor 5%, transparent)',
} as const;

const PLACEMENT_COPY: Record<AdPlacement, { slot: string; height: string }> = {
  'list-banner': { slot: 'qisso-list', height: 'h-20' },
  'story-sidebar': { slot: 'qisso-sidebar', height: 'h-40' },
  'chapter-end': { slot: 'qisso-chapter-end', height: 'h-24' },
  interstitial: { slot: 'qisso-interstitial', height: 'h-40' },
  'feed-inline': { slot: 'qisso-feed', height: 'h-24' },
  'bot-inline': { slot: 'qisso-bot', height: 'h-20' },
  rewarded: { slot: 'qisso-rewarded', height: 'h-44' },
};

declare global {
  interface Window {
    adsbygoogle?: unknown[];
  }
}

/**
 * Ad unit. With `VITE_ADSENSE_CLIENT` set it mounts a real AdSense slot; without
 * it the same box renders a house creative so layout and tracking stay testable.
 * Every render reports one impression to `/ads/impression`, unless the reader
 * holds an active ad-free membership — those readers see no unit at all.
 */
export function AdSlot({
  placement,
  storyId,
  className = '',
}: {
  placement: AdPlacement;
  storyId?: string;
  className?: string;
}) {
  const { t } = usePrefs();
  const { user } = useAuth();
  const adFree = Boolean(user?.adFree);
  const reported = useRef(false);
  const [dismissed, setDismissed] = useState(false);
  const copy = PLACEMENT_COPY[placement];

  useEffect(() => {
    if (reported.current || adFree) return;
    reported.current = true;
    void api
      .recordAdImpression({
        placement,
        storyId,
        network: ADSENSE_CLIENT ? 'adsense' : 'house',
      })
      .catch(() => undefined);
    if (ADSENSE_CLIENT) {
      try {
        (window.adsbygoogle = window.adsbygoogle ?? []).push({});
      } catch {
        /* the script may not be loaded yet; AdSense retries on its own */
      }
    }
  }, [placement, storyId, adFree]);

  if (dismissed || adFree) return null;

  return (
    <aside
      className={`relative overflow-hidden rounded-xl border border-dashed px-3 py-3 ${className}`}
      style={NEUTRAL_SURFACE}
      data-ad-placement={placement}
      aria-label={t('ad')}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <span
          className="rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider"
          style={{ background: 'color-mix(in srgb, currentColor 15%, transparent)' }}
        >
          {t('ad')}
        </span>
        <button
          onClick={() => setDismissed(true)}
          className="text-[10px] opacity-50 hover:opacity-90"
          aria-label={t('removeAds')}
        >
          ✕
        </button>
      </div>

      {ADSENSE_CLIENT ? (
        <ins
          className="adsbygoogle block"
          style={{ display: 'block' }}
          data-ad-client={ADSENSE_CLIENT}
          data-ad-slot={copy.slot}
          data-ad-format="auto"
          data-full-width-responsive="true"
        />
      ) : (
        <div
          className={`grid ${copy.height} place-items-center rounded-lg text-center text-xs opacity-80`}
          style={{ background: 'color-mix(in srgb, currentColor 7%, transparent)' }}
        >
          <div>
            <p className="font-semibold">{t('premiumShelf')}</p>
            <p className="mt-0.5 text-[11px] opacity-80">{t('adSlotHint')}</p>
          </div>
        </div>
      )}
    </aside>
  );
}

/** Full-screen ad shown between chapters, capped by the PRD frequency rules. */
export function InterstitialAd({ onClose }: { onClose: () => void }) {
  const { t } = usePrefs();
  const { user } = useAuth();
  useEffect(() => {
    void api.recordAdImpression({ placement: 'interstitial' }).catch(() => undefined);
  }, []);

  if (user?.adFree) return null;

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4 backdrop-blur">
      <div className="w-full max-w-sm rounded-2xl border border-ink-300 bg-ink-100 p-5 text-center shadow-lift">
        <div className="mb-3 flex items-center justify-between">
          <span className="text-[10px] font-semibold uppercase tracking-[0.2em] text-ink-400">
            {t('ad')}
          </span>
          <button onClick={onClose} className="text-xs text-ink-400" aria-label={t('close')}>
            ✕
          </button>
        </div>
        {ADSENSE_CLIENT ? (
          <ins
            className="adsbygoogle block"
            data-ad-client={ADSENSE_CLIENT}
            data-ad-slot={PLACEMENT_COPY.interstitial.slot}
            data-ad-format="auto"
            data-full-width-responsive="true"
          />
        ) : (
          <div className="grid h-44 place-items-center rounded-xl bg-gradient-to-br from-saffron-500/20 to-ink-200 text-sm text-ink-500">
            {t('adPlaceholder')}
          </div>
        )}
        <p className="mt-3 text-[11px] text-ink-400">
          {t('chapters')} · {t('adFrequencyNote')}
        </p>
        <button className="btn-primary mt-4 w-full" onClick={onClose}>
          {t('backToStory')}
        </button>
      </div>
    </div>
  );
}

const REWARDED_SECONDS = 5;

/**
 * Rewarded ad: the reader trades a few seconds of attention for one chapter.
 * There is no ad-network callback to wait on, so the countdown is the whole
 * contract — the server records the impression and caps unlocks per day.
 */
export function RewardedAdModal({
  onReward,
  onCancel,
}: {
  onReward: () => void;
  onCancel: () => void;
}) {
  const { t } = usePrefs();
  const [seconds, setSeconds] = useState(REWARDED_SECONDS);
  const rewarded = useRef(false);

  useEffect(() => {
    const timer = window.setInterval(() => setSeconds((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (seconds > 0 || rewarded.current) return;
    rewarded.current = true;
    onReward();
  }, [seconds, onReward]);

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4 backdrop-blur">
      <div className="w-full max-w-sm rounded-2xl border border-ink-300 bg-ink-100 p-5 text-center shadow-lift">
        <div className="mb-3 flex items-center justify-between">
          <span className="text-[10px] font-semibold uppercase tracking-[0.2em] text-ink-400">
            {t('ad')}
          </span>
          <button onClick={onCancel} className="text-xs text-ink-400" aria-label={t('close')}>
            ✕
          </button>
        </div>
        <div className="grid h-44 place-items-center rounded-xl bg-gradient-to-br from-saffron-500/20 to-ink-200 text-sm text-ink-500">
          {t('adPlaying')}
        </div>
        <p className="mt-3 text-[11px] text-ink-400">
          {seconds > 0 ? t('adOpensIn', { seconds }) : t('adPlaying')}
        </p>
        <div className="mt-3 h-1 overflow-hidden rounded-full bg-ink-200">
          <div
            className="h-full bg-saffron-500 transition-[width] duration-1000 ease-linear"
            style={{ width: `${((REWARDED_SECONDS - seconds) / REWARDED_SECONDS) * 100}%` }}
          />
        </div>
      </div>
    </div>
  );
}

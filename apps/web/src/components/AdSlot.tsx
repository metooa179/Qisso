import { useEffect, useRef, useState } from 'react';
import type { AdPlacement } from '@katha/shared';
import { api } from '../lib/api';
import { usePrefs } from '../lib/prefs';

const ADSENSE_CLIENT = import.meta.env.VITE_ADSENSE_CLIENT as string | undefined;

const PLACEMENT_COPY: Record<AdPlacement, { slot: string; height: string }> = {
  'list-banner': { slot: 'katha-list', height: 'h-20' },
  'story-sidebar': { slot: 'katha-sidebar', height: 'h-40' },
  'chapter-end': { slot: 'katha-chapter-end', height: 'h-24' },
  interstitial: { slot: 'katha-interstitial', height: 'h-40' },
  'feed-inline': { slot: 'katha-feed', height: 'h-24' },
  'bot-inline': { slot: 'katha-bot', height: 'h-20' },
};

declare global {
  interface Window {
    adsbygoogle?: unknown[];
  }
}

/**
 * Ad unit. With `VITE_ADSENSE_CLIENT` set it mounts a real AdSense slot; without
 * it the same box renders a house creative so layout and tracking stay testable.
 * Every render reports one impression to `/ads/impression`.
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
  const reported = useRef(false);
  const [dismissed, setDismissed] = useState(false);
  const copy = PLACEMENT_COPY[placement];

  useEffect(() => {
    if (reported.current) return;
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
  }, [placement, storyId]);

  if (dismissed) return null;

  return (
    <aside
      className={`relative overflow-hidden rounded-xl border border-dashed border-ink-300 bg-ink-200/40 px-3 py-3 ${className}`}
      data-ad-placement={placement}
      aria-label={t('ad')}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="rounded bg-ink-300 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-ink-600">
          {t('ad')}
        </span>
        <button
          onClick={() => setDismissed(true)}
          className="text-[10px] text-ink-400 hover:text-ink-600"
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
          className={`grid ${copy.height} place-items-center rounded-lg bg-gradient-to-br from-saffron-500/15 via-ink-200 to-coral-500/10 text-center text-xs text-ink-500`}
        >
          <div>
            <p className="font-semibold text-ink-600">{t('premiumShelf')}</p>
            <p className="mt-0.5 text-[11px]">{t('adSlotHint')}</p>
          </div>
        </div>
      )}
    </aside>
  );
}

/** Full-screen ad shown between chapters, capped by the PRD frequency rules. */
export function InterstitialAd({ onClose }: { onClose: () => void }) {
  const { t } = usePrefs();
  useEffect(() => {
    void api.recordAdImpression({ placement: 'interstitial' }).catch(() => undefined);
  }, []);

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

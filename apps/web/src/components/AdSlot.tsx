import { ADS } from '@katha/shared';

/**
 * Ad placeholder. Real AdMob/AdSense units replace the inner block; the
 * placement rules themselves come from the shared PRD constants.
 */
export function AdSlot({ placement, className = '' }: { placement: 'list' | 'chapter-end'; className?: string }) {
  return (
    <div
      className={`flex items-center justify-between gap-3 rounded-xl border border-dashed border-ink-300 bg-ink-200/40 px-4 py-3 text-xs text-ink-400 ${className}`}
      data-ad-placement={placement}
      aria-label="विज्ञापन"
    >
      <span className="rounded bg-ink-300 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-ink-600">
        विज्ञापन
      </span>
      <span>
        {placement === 'list'
          ? `हर ${ADS.bannerEveryNStoriesInList} कहानियों के बाद`
          : 'अध्याय के अंत में बैनर'}
      </span>
    </div>
  );
}

export function InterstitialAd({ onClose }: { onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-ink-950/70 p-4 backdrop-blur">
      <div className="w-full max-w-sm rounded-2xl border border-ink-300 bg-ink-100 p-6 text-center shadow-lift">
        <div className="mb-3 text-[10px] font-semibold uppercase tracking-[0.2em] text-ink-400">
          विज्ञापन
        </div>
        <div className="grid h-40 place-items-center rounded-xl bg-gradient-to-br from-saffron-500/20 to-ink-200 text-sm text-ink-500">
          फ़ुल-स्क्रीन विज्ञापन यहाँ दिखेगा
        </div>
        <p className="mt-3 text-xs text-ink-400">
          हर {ADS.interstitialEveryNChapters} अध्याय पर, दो विज्ञापनों के बीच कम से कम 3 मिनट
        </p>
        <button className="btn-primary mt-4 w-full" onClick={onClose}>
          कहानी पर लौटें
        </button>
      </div>
    </div>
  );
}

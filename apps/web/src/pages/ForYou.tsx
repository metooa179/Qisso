import { useCallback, useEffect, useState } from 'react';
import type {
  RecommendationFeedView,
  RecommendationRailId,
  RecommendationReason,
  StringKey,
} from '@qisso/shared';
import { Icon } from '../components/Icon';
import { StoryCard } from '../components/StoryCard';
import { EmptyState, Spinner } from '../components/UI';
import { api, errorMessage } from '../lib/api';
import { usePrefs } from '../lib/prefs';

const RAIL_TITLES = {
  forYou: 'forYouRailForYou',
  fromHistory: 'forYouRailHistory',
  favoriteCategories: 'forYouRailCategories',
  preferredLanguages: 'forYouRailLanguages',
  trending: 'forYouRailTrending',
  newWriters: 'forYouRailNewWriters',
} as const satisfies Record<RecommendationRailId, StringKey>;

const REASON_LABELS = {
  HISTORY: 'forYouReasonHistory',
  CATEGORY: 'forYouReasonCategory',
  LANGUAGE: 'forYouReasonLanguage',
  TRENDING: 'forYouReasonTrending',
  NEW_WRITER: 'forYouReasonNewWriter',
  POPULAR: 'forYouReasonPopular',
} as const satisfies Record<RecommendationReason, StringKey>;

/**
 * PRD §29. Every rail comes from one call so the reasons stay consistent: the
 * server decides why a story is here, and this screen only draws it.
 */
export function ForYou() {
  const { t } = usePrefs();
  const [view, setView] = useState<RecommendationFeedView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setView(await api.recommendations());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold text-ink-900">{t('forYou')}</h1>
          <p className="mt-1 max-w-xl text-sm text-ink-500">{t('forYouHint')}</p>
        </div>
        <button onClick={() => void load()} disabled={loading} className="chip">
          <Icon name="spark" size={13} />
          {t('forYouRefresh')}
        </button>
      </header>

      {error && <EmptyState title={error} />}
      {loading && !view && <Spinner />}

      {view && view.rails.length === 0 && (
        <EmptyState title={t('forYouEmpty')} hint={t('forYouEmptyHint')} />
      )}

      {view?.rails.map((rail) => (
        <section key={rail.id} className="space-y-3">
          <h2 className="font-display text-lg font-semibold text-ink-900">
            {t(RAIL_TITLES[rail.id])}
          </h2>
          <div className="no-scrollbar -mx-3 flex gap-3 overflow-x-auto px-3 pb-1 sm:mx-0 sm:px-0">
            {rail.items.map((item) => (
              <div key={item.story.id} className="w-[136px] shrink-0">
                <StoryCard story={item.story} />
                <div className="mt-1 flex flex-wrap items-center gap-1">
                  <span className="rounded-full bg-saffron-500/10 px-1.5 py-0.5 text-[9px] font-semibold text-saffron-600">
                    {t(REASON_LABELS[item.reason])}
                  </span>
                  {item.newWriter && (
                    <span className="rounded-full border border-mint-500/40 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-mint-400">
                      {t('forYouNewBadge')}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      ))}

      {view && view.disabledRails.length > 0 && (
        <p className="text-[11px] text-ink-500">{t('forYouDisabled')}</p>
      )}
    </div>
  );
}

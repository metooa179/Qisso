import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { AuthorAnalytics } from '@qisso/shared';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { usePrefs } from '../lib/prefs';
import { Icon } from '../components/Icon';
import { Alert, EmptyState, Spinner } from '../components/UI';
import { VerifiedBadge } from '../components/VerifiedBadge';
import { PLACEMENT_LABEL } from '../lib/format';

function Kpi({
  label,
  value,
  hint,
  tone = 'default',
  icon,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: 'default' | 'gold' | 'coral' | 'aqua';
  icon: 'eye' | 'share' | 'star' | 'comments' | 'coin' | 'chart';
}) {
  const valueTone =
    tone === 'gold'
      ? 'text-gold-400'
      : tone === 'coral'
        ? 'text-coral-400'
        : tone === 'aqua'
          ? 'text-saffron-600'
          : 'text-ink-900';
  return (
    <div className="stat-tile">
      <div className="flex items-center justify-between">
        <p className="text-[10px] uppercase tracking-[0.16em] text-ink-400">{label}</p>
        <Icon name={icon} size={14} className="text-ink-400" />
      </div>
      <p className={`mt-1.5 font-display text-2xl font-semibold ${valueTone}`}>{value}</p>
      {hint && <p className="mt-1 text-[11px] text-ink-500">{hint}</p>}
    </div>
  );
}

/** Grouped bar chart: shares and comments per day for the last two weeks. */
function DailyChart({ rows }: { rows: AuthorAnalytics['daily'] }) {
  const { t } = usePrefs();
  const max = Math.max(1, ...rows.map((row) => Math.max(row.shares, row.comments)));
  return (
    <div>
      <div className="flex h-32 items-end gap-1.5">
        {rows.map((row) => (
          <div key={row.day} className="group flex flex-1 flex-col items-center gap-1">
            <div className="flex h-28 w-full items-end justify-center gap-0.5">
              <div
                className="w-1/2 rounded-t bg-saffron-500/70"
                style={{ height: `${(row.shares / max) * 100}%`, minHeight: row.shares ? 3 : 0 }}
                title={t('chartTooltipShares', { day: row.day, count: row.shares })}
              />
              <div
                className="w-1/2 rounded-t bg-coral-500/70"
                style={{ height: `${(row.comments / max) * 100}%`, minHeight: row.comments ? 3 : 0 }}
                title={t('chartTooltipComments', { day: row.day, count: row.comments })}
              />
            </div>
            <span className="text-[9px] text-ink-400">{row.day.slice(8)}</span>
          </div>
        ))}
      </div>
      <div className="mt-2 flex items-center gap-4 text-[11px] text-ink-500">
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-saffron-500" /> {t('shares')}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-coral-500" /> {t('comments')}
        </span>
      </div>
    </div>
  );
}

export function Dashboard() {
  const { user, loading } = useAuth();
  const { t } = usePrefs();
  const [data, setData] = useState<AuthorAnalytics | null>(null);
  const [error, setError] = useState('');
  const [sort, setSort] = useState<'views' | 'shares' | 'comments'>('views');

  const load = useCallback(async () => {
    const analytics = await api.analytics();
    setData(analytics);
  }, []);

  useEffect(() => {
    if (!user) return;
    void load().catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }, [user, load]);

  const stories = useMemo(() => {
    if (!data) return [];
    return [...data.stories].sort((a, b) => b[sort] - a[sort]);
  }, [data, sort]);

  if (loading) return <Spinner />;
  if (!user) {
    return (
      <EmptyState
        title={t('dashboardSignIn')}
        hint={t('dashboardSignInHint')}
        action={
          <Link to="/login" className="btn-primary mt-2">
            {t('signIn')}
          </Link>
        }
      />
    );
  }

  if (error) return <Alert>{error}</Alert>;
  if (!data) return <Spinner />;

  const { totals } = data;

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow">{t('dashboard')}</p>
          <h1 className="mt-1 flex items-center gap-1.5 text-2xl font-semibold text-ink-900">
            {user.displayName}
            {user.verified && <VerifiedBadge size={18} tier={user.verifiedTier ?? 'SILVER'} />}
          </h1>
          <p className="mt-1 text-sm text-ink-500">
            {t('dashboardTagline')}
          </p>
        </div>
        <div className="flex gap-2">
          <Link to="/write" className="btn-ghost text-xs">
            <Icon name="pen" size={14} /> {t('write')}
          </Link>
          <Link to="/wallet" className="btn-accent text-xs">
            <Icon name="coin" size={14} /> ₹{totals.revenueCoins}
          </Link>
        </div>
      </header>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
        <Kpi
          label={t('views')}
          value={totals.views.toLocaleString('en-IN')}
          hint={t('acrossStoriesHint', { count: totals.stories })}
          icon="eye"
          tone="aqua"
        />
        <Kpi
          label={t('comments')}
          value={totals.comments.toLocaleString('en-IN')}
          hint={t('totalCommentsHint')}
          icon="comments"
          tone="coral"
        />
        <Kpi
          label={t('shares')}
          value={totals.shares.toLocaleString('en-IN')}
          hint={t('timesSharedHint')}
          icon="share"
          tone="gold"
        />
        <Kpi
          label={t('likes')}
          value={totals.likes.toLocaleString('en-IN')}
          hint={t('followersHintCount', { count: totals.followers })}
          icon="star"
        />
        <Kpi
          label={t('rating')}
          value={totals.ratingAverage ? `${totals.ratingAverage} ★` : '—'}
          hint={t('ratingHint')}
          icon="star"
          tone="gold"
        />
        <Kpi
          label={t('adImpressions')}
          value={totals.adImpressions.toLocaleString('en-IN')}
          hint={t('onYourStories')}
          icon="chart"
        />
        <Kpi
          label={t('earnings')}
          value={`₹${totals.revenueCoins}`}
          hint={t('writerShareCoins')}
          icon="coin"
          tone="coral"
        />
      </div>

      <div className="grid gap-3 lg:grid-cols-3">
        <section className="card p-4 lg:col-span-2">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-ink-900">{t('last14Days')}</h2>
            <span className="text-[11px] text-ink-400">{t('sharesCommentsLegend')}</span>
          </div>
          <DailyChart rows={data.daily} />
        </section>

        <section className="card p-4">
          <h2 className="mb-3 text-sm font-semibold text-ink-900">{t('adPlacements')}</h2>
          {data.adPlacements.length === 0 ? (
            <p className="text-xs text-ink-500">{t('noAdImpressionsYet')}</p>
          ) : (
            <ul className="space-y-2">
              {data.adPlacements.map((row) => {
                const max = Math.max(...data.adPlacements.map((item) => item.impressions));
                return (
                  <li key={row.placement}>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-ink-600">
                        {PLACEMENT_LABEL[row.placement] ? t(PLACEMENT_LABEL[row.placement]!) : row.placement}
                      </span>
                      <span className="font-semibold text-ink-900">{row.impressions}</span>
                    </div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-ink-200">
                      <div
                        className="h-full rounded-full bg-saffron-500"
                        style={{ width: `${(row.impressions / max) * 100}%` }}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      <section className="card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-200 px-4 py-3">
          <h2 className="text-sm font-semibold text-ink-900">{t('storyWiseStats')}</h2>
          <div className="flex gap-1">
            {(
              [
                ['views', t('views')],
                ['shares', t('shares')],
                ['comments', t('comments')],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setSort(key)}
                className={`chip ${sort === key ? 'chip-active' : ''}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {stories.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-ink-500">
            {t('noPublishedStoryYet')}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="bg-ink-200/50 text-[11px] uppercase tracking-wider text-ink-400">
                <tr>
                  <th className="px-4 py-2 font-semibold">{t('storyColumn')}</th>
                  <th className="px-3 py-2 text-right font-semibold">{t('views')}</th>
                  <th className="px-3 py-2 text-right font-semibold">{t('comments')}</th>
                  <th className="px-3 py-2 text-right font-semibold">{t('shares')}</th>
                  <th className="px-3 py-2 text-right font-semibold">{t('likes')}</th>
                  <th className="px-4 py-2 text-right font-semibold">{t('rating')}</th>
                </tr>
              </thead>
              <tbody>
                {stories.map((story) => (
                  <tr key={story.storyId} className="border-t border-ink-200">
                    <td className="max-w-[220px] truncate px-4 py-2.5">
                      <Link to={`/story/${story.slug}`} className="text-ink-800 hover:text-saffron-600">
                        {story.title}
                      </Link>
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-ink-700">
                      {story.views.toLocaleString('en-IN')}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-ink-700">
                      {story.comments.toLocaleString('en-IN')}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-ink-700">
                      {story.shares.toLocaleString('en-IN')}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-ink-700">
                      {story.likes.toLocaleString('en-IN')}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-ink-700">
                      {story.ratingAverage ? `${story.ratingAverage} ★` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

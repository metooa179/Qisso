import { useCallback, useEffect, useState } from 'react';
import type { AdminAnalyticsView, AnalyticsDayPoint, AnalyticsPopularRow, StringKey } from '@qisso/shared';
import { Alert, Spinner } from './UI';
import { api, errorMessage } from '../lib/api';
import { categoryLabel, compactNumber, languageLabel, rupees } from '../lib/format';
import { usePrefs } from '../lib/prefs';

const RANGE_LABEL = {
  7: 'anRange7',
  30: 'anRange30',
  90: 'anRange90',
  365: 'anRange365',
} as const satisfies Record<number, StringKey>;

/** 90 → "1m 30s", 3725 → "1h 2m". Reading time is never shown as raw seconds. */
function readTime(seconds: number): string {
  if (seconds <= 0) return '0s';
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function Metric({
  label,
  value,
  hint,
  tone = 'default',
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: 'default' | 'gold' | 'aqua' | 'coral';
}) {
  const valueTone =
    tone === 'gold'
      ? 'text-gold-400'
      : tone === 'aqua'
        ? 'text-saffron-600'
        : tone === 'coral'
          ? 'text-coral-400'
          : 'text-ink-900';
  return (
    <div className="stat-tile">
      <p className="text-[10px] uppercase tracking-wide text-ink-500">{label}</p>
      <p className={`mt-1 font-display text-lg font-semibold ${valueTone}`}>{value}</p>
      {hint && <p className="mt-0.5 text-[10px] text-ink-500">{hint}</p>}
    </div>
  );
}

const METRICS = [
  { id: 'reads', key: 'anDailyReads' },
  { id: 'activeUsers', key: 'anDailyUsers' },
  { id: 'coinSalesPaise', key: 'anDailyRevenue' },
  { id: 'messages', key: 'anDailyMessages' },
] as const;

type MetricId = (typeof METRICS)[number]['id'];

function TrendChart({ points, metric }: { points: AnalyticsDayPoint[]; metric: MetricId }) {
  const max = Math.max(...points.map((point) => point[metric]), 1);
  const money = metric === 'coinSalesPaise';
  return (
    <div className="mt-3 flex h-28 items-end gap-0.5">
      {points.map((point) => (
        <div key={point.day} className="flex flex-1 flex-col items-center gap-1">
          <div
            className="w-full rounded-t bg-gradient-to-t from-gold-500/25 to-gold-500"
            style={{ height: `${Math.max(2, (point[metric] / max) * 92)}px` }}
            title={`${point.day}: ${money ? rupees(point[metric]) : compactNumber(point[metric])}`}
          />
          {points.length <= 40 && (
            <span className="text-[7px] text-ink-500">{point.day.slice(8)}</span>
          )}
        </div>
      ))}
    </div>
  );
}

function PopularTable({
  title,
  rows,
  empty,
  label,
  storiesLabel,
  shareLabel,
}: {
  title: string;
  rows: AnalyticsPopularRow[];
  empty: string;
  label: (key: string) => string;
  storiesLabel: string;
  shareLabel: string;
}) {
  return (
    <div className="card p-4">
      <h3 className="font-display text-sm font-semibold text-ink-900">{title}</h3>
      {rows.length === 0 ? (
        <p className="mt-3 text-xs text-ink-500">{empty}</p>
      ) : (
        <table className="mt-3 w-full text-left text-xs">
          <thead className="text-[10px] uppercase tracking-wide text-ink-500">
            <tr>
              <th className="pb-1 font-medium">{title}</th>
              <th className="pb-1 text-right font-medium">{storiesLabel}</th>
              <th className="pb-1 text-right font-medium">{shareLabel}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key} className="border-t border-ink-200/60">
                <td className="py-1.5 text-ink-900">{label(row.key)}</td>
                <td className="py-1.5 text-right text-ink-700">{compactNumber(row.stories)}</td>
                <td className="py-1.5 text-right text-ink-500">
                  {row.share}% · {compactNumber(row.reads)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/**
 * §36: the platform board. Every card is counted over one window, so the range
 * picker sits at the top and the whole page reloads when it changes.
 */
export function AnalyticsPanel() {
  const { t } = usePrefs();
  const [days, setDays] = useState(30);
  const [custom, setCustom] = useState<{ from: string; to: string } | null>(null);
  const [draft, setDraft] = useState({ from: '', to: '' });
  const [metric, setMetric] = useState<MetricId>('reads');
  const [data, setData] = useState<AdminAnalyticsView | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);

  const load = useCallback(async (params: { days?: number; from?: string; to?: string }) => {
    setBusy(true);
    setError('');
    try {
      setData(await api.adminAnalytics(params));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void load(custom ?? { days });
  }, [load, days, custom]);

  function applyCustom() {
    if (!draft.from || !draft.to) return;
    setCustom({ from: draft.from, to: draft.to });
  }

  if (!data) return error ? <Alert>{error}</Alert> : <Spinner />;

  const { users, content, reading, engagement, revenue, payouts, ai, calls, messages } = data;
  const counted = (
    [
      ['anPayoutRequested', payouts.requested],
      ['anPayoutProcessing', payouts.processing],
      ['anPayoutPaid', payouts.paid],
      ['anPayoutRejected', payouts.rejected],
    ] as const
  ).map(([key, value]) => ({ key, value }));
  const engagementRows = (
    [
      ['anComments', engagement.comments],
      ['anLikes', engagement.likes],
      ['anShares', engagement.shares],
      ['anSaves', engagement.saves],
      ['anBookmarks', engagement.bookmarks],
      ['anFeedback', engagement.feedback],
      ['anGifts', engagement.gifts],
      ['anUnlocks', engagement.unlocks],
    ] as const
  ).map(([key, value]) => ({ key, value }));

  return (
    <section className="space-y-3">
      <div className="card p-4">
        <h2 className="font-display text-base font-semibold text-ink-900">{t('tabAnalytics')}</h2>
        <p className="mt-0.5 text-[11px] text-ink-500">{t('anHint')}</p>

        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {([7, 30, 90, 365] as const).map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => {
                setCustom(null);
                setDays(preset);
              }}
              className={`rounded-full px-3 py-1 text-[11px] font-medium transition ${
                !custom && days === preset
                  ? 'bg-saffron-600 text-white'
                  : 'bg-ink-100 text-ink-700 hover:bg-ink-200'
              }`}
            >
              {t(RANGE_LABEL[preset])}
            </button>
          ))}
          <span className="ml-1 text-[10px] text-ink-500">
            {t('anDays', { count: data.range.days })}
          </span>
        </div>

        <div className="mt-2 flex flex-wrap items-end gap-2">
          <label className="text-[10px] text-ink-500">
            {t('anFrom')}
            <input
              type="date"
              value={draft.from}
              max={draft.to || undefined}
              onChange={(event) => setDraft({ ...draft, from: event.target.value })}
              className="input mt-0.5 block py-1 text-xs"
            />
          </label>
          <label className="text-[10px] text-ink-500">
            {t('anTo')}
            <input
              type="date"
              value={draft.to}
              min={draft.from || undefined}
              onChange={(event) => setDraft({ ...draft, to: event.target.value })}
              className="input mt-0.5 block py-1 text-xs"
            />
          </label>
          <button
            type="button"
            onClick={applyCustom}
            disabled={!draft.from || !draft.to || busy}
            className="btn-secondary py-1 text-xs"
          >
            {t('anApply')}
          </button>
          {custom && (
            <button
              type="button"
              onClick={() => setCustom(null)}
              className="text-[11px] text-ink-500 underline"
            >
              {t('anRangeCustom')}
            </button>
          )}
        </div>
        {error && <div className="mt-3"><Alert>{error}</Alert></div>}
      </div>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
        <Metric
          label={t('anUsers')}
          value={compactNumber(users.total)}
          hint={t('anNewInRange', { count: compactNumber(users.newInRange) })}
        />
        <Metric label={t('anDau')} value={compactNumber(users.dau)} tone="aqua" />
        <Metric
          label={t('anMau')}
          value={compactNumber(users.mau)}
          hint={`${t('anStickiness')} ${users.stickiness}%`}
          tone="aqua"
        />
        <Metric label={t('anNewUsers')} value={compactNumber(users.newInRange)} tone="gold" />
        <Metric
          label={t('anStories')}
          value={compactNumber(content.stories)}
          hint={t('anPublished', { count: compactNumber(content.publishedStories) })}
        />
        <Metric
          label={t('anChapters')}
          value={compactNumber(content.chapters)}
          hint={t('anPublished', { count: compactNumber(content.publishedChapters) })}
        />
        <Metric
          label={t('anReads')}
          value={compactNumber(reading.reads)}
          hint={t('anLifetimeReads', { count: compactNumber(reading.lifetimeReads) })}
          tone="gold"
        />
        <Metric
          label={t('anAvgTime')}
          value={readTime(reading.averageSeconds)}
          hint={t('anAvgTimeHint')}
        />
        <Metric
          label={t('anCompletion')}
          value={`${reading.completionRate}%`}
          hint={t('anCompletionHint')}
          tone="coral"
        />
        <Metric
          label={t('anWritersTotal')}
          value={compactNumber(users.writers)}
          hint={t('anNewInRange', { count: compactNumber(data.writers.newInRange) })}
        />
        <Metric
          label={t('anActiveWriters')}
          value={compactNumber(data.writers.active)}
          hint={`${t('anDebuts')} ${data.writers.debuts}`}
        />
        <Metric
          label={t('anPerReader')}
          value={String(engagement.perReader)}
          hint={t('anEngagement')}
        />
      </div>

      <div className="card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-display text-sm font-semibold text-ink-900">{t('anDaily')}</h3>
          <div className="flex flex-wrap gap-1">
            {METRICS.map((option) => (
              <button
                key={option.id}
                type="button"
                onClick={() => setMetric(option.id)}
                className={`rounded-full px-2.5 py-0.5 text-[10px] font-medium transition ${
                  metric === option.id
                    ? 'bg-gold-500/20 text-gold-400 ring-1 ring-gold-500/50'
                    : 'bg-ink-100 text-ink-700 hover:bg-ink-200'
                }`}
              >
                {t(option.key)}
              </button>
            ))}
          </div>
        </div>
        <TrendChart points={data.series} metric={metric} />
        <p className="mt-2 text-[10px] text-ink-500">
          {t('anGenerated', { when: new Date(data.generatedAt).toLocaleString() })}
        </p>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <PopularTable
          title={t('anCategories')}
          rows={data.categories}
          empty={t('anEmpty')}
          label={(key) => categoryLabel(key)}
          storiesLabel={t('anStoriesCol')}
          shareLabel={t('anShare')}
        />
        <PopularTable
          title={t('anLanguages')}
          rows={data.languages}
          empty={t('anEmpty')}
          label={(key) => languageLabel(key)}
          storiesLabel={t('anStoriesCol')}
          shareLabel={t('anShare')}
        />
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <div className="card p-4">
          <h3 className="font-display text-sm font-semibold text-ink-900">{t('anRevenue')}</h3>
          <dl className="mt-3 space-y-1.5 text-xs">
            <div className="flex justify-between">
              <dt className="text-ink-500">{t('anCoinSales')}</dt>
              <dd className="text-ink-900">
                {rupees(revenue.coinSales.paise)} ·{' '}
                {t('anOrders', { count: revenue.coinSales.orders })}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-ink-500">{t('anPremium')}</dt>
              <dd className="text-ink-900">
                {compactNumber(revenue.premium.coins)} · {revenue.premium.unlocks}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-ink-500">{t('anSubscription')}</dt>
              <dd className="text-ink-900">
                {rupees(revenue.subscription.paise)} · {revenue.subscription.count}
              </dd>
            </div>
            {revenue.subscription.byTier.map((tier) => (
              <div key={tier.tier} className="flex justify-between pl-3 text-[11px]">
                <dt className="text-ink-500">{tier.tier}</dt>
                <dd className="text-ink-700">
                  {rupees(tier.paise)} · {tier.count}
                </dd>
              </div>
            ))}
            <div className="flex justify-between">
              <dt className="text-ink-500">{t('anAds')}</dt>
              <dd className="text-ink-900">
                {rupees(revenue.advertising.paise)} ·{' '}
                {compactNumber(revenue.advertising.impressions)}
              </dd>
            </div>
            <div className="flex justify-between border-t border-ink-200 pt-1.5 font-semibold">
              <dt className="text-ink-700">{t('anTotalRevenue')}</dt>
              <dd className="text-gold-400">{rupees(revenue.totalPaise)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-ink-500">{t('anAuthorShare')}</dt>
              <dd className="text-ink-700">{compactNumber(revenue.authorCoins)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-ink-500">{t('anPlatformShare')}</dt>
              <dd className="text-ink-700">{compactNumber(revenue.platformCoins)}</dd>
            </div>
            {revenue.refundedPaise > 0 && (
              <div className="flex justify-between">
                <dt className="text-ink-500">{t('anRefunds')}</dt>
                <dd className="text-coral-400">−{rupees(revenue.refundedPaise)}</dd>
              </div>
            )}
          </dl>
        </div>

        <div className="card p-4">
          <h3 className="font-display text-sm font-semibold text-ink-900">{t('anPayouts')}</h3>
          <dl className="mt-3 space-y-1.5 text-xs">
            {counted.map((row) => (
              <div key={row.key} className="flex justify-between">
                <dt className="text-ink-500">{t(row.key)}</dt>
                <dd className="text-ink-900">{row.value}</dd>
              </div>
            ))}
            <div className="flex justify-between border-t border-ink-200 pt-1.5">
              <dt className="text-ink-500">{t('anPayoutPaidCoins')}</dt>
              <dd className="text-ink-900">{compactNumber(payouts.paidInRangeCoins)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-ink-500">{t('anTds')}</dt>
              <dd className="text-ink-900">{compactNumber(payouts.tdsCoins)}</dd>
            </div>
            <div className="flex justify-between font-semibold">
              <dt className="text-ink-700">{t('anPayoutPending')}</dt>
              <dd className="text-coral-400">{compactNumber(payouts.pendingCoins)}</dd>
            </div>
          </dl>
        </div>
      </div>

      <div className="grid gap-3 lg:grid-cols-3">
        <div className="card p-4">
          <h3 className="font-display text-sm font-semibold text-ink-900">{t('anAi')}</h3>
          <p className="mt-0.5 text-[10px] text-ink-500">{t('anAiHint')}</p>
          <dl className="mt-3 space-y-1.5 text-xs">
            <div className="flex justify-between">
              <dt className="text-ink-500">{t('anTranslations')}</dt>
              <dd className="text-ink-900">{ai.translations}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-ink-500">{t('anSuccessRate')}</dt>
              <dd className="text-ink-900">
                {ai.successRate}% · {t('anFailed', { count: ai.failed })}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-ink-500">{t('anProviders')}</dt>
              <dd className="text-ink-700">
                {ai.byProvider.map((row) => `${row.provider} ${row.count}`).join(' · ') || '—'}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-ink-500">{t('anLocales')}</dt>
              <dd className="text-ink-700">
                {ai.byLocale.map((row) => `${row.locale} ${row.count}`).join(' · ') || '—'}
              </dd>
            </div>
          </dl>
        </div>

        <div className="card p-4">
          <h3 className="font-display text-sm font-semibold text-ink-900">{t('anCalls')}</h3>
          <dl className="mt-3 space-y-1.5 text-xs">
            <div className="flex justify-between">
              <dt className="text-ink-500">{t('anAudio')}</dt>
              <dd className="text-ink-900">{calls.audio}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-ink-500">{t('anVideo')}</dt>
              <dd className="text-ink-900">{calls.video}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-ink-500">{t('anAnswerRate')}</dt>
              <dd className="text-ink-900">{calls.answerRate}%</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-ink-500">{t('anAvgCall')}</dt>
              <dd className="text-ink-900">{readTime(calls.averageSeconds)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-ink-500">{t('anMinutes')}</dt>
              <dd className="text-ink-700">{compactNumber(calls.minutes)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-ink-500">{t('anMissed')}</dt>
              <dd className="text-coral-400">{calls.missed + calls.declined}</dd>
            </div>
          </dl>
        </div>

        <div className="card p-4">
          <h3 className="font-display text-sm font-semibold text-ink-900">{t('anMessages')}</h3>
          <dl className="mt-3 space-y-1.5 text-xs">
            <div className="flex justify-between">
              <dt className="text-ink-500">{t('anMessages')}</dt>
              <dd className="text-ink-900">{compactNumber(messages.total)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-ink-500">{t('anActiveRooms')}</dt>
              <dd className="text-ink-900">{messages.activeRooms}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-ink-500">{t('anDirect')}</dt>
              <dd className="text-ink-700">{compactNumber(messages.direct)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-ink-500">{t('anGroups')}</dt>
              <dd className="text-ink-700">{compactNumber(messages.group)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-ink-500">{t('anPerRoom')}</dt>
              <dd className="text-ink-700">{messages.perRoom}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-ink-500">{t('anRemoved')}</dt>
              <dd className="text-coral-400">{messages.removed}</dd>
            </div>
          </dl>
        </div>
      </div>

      <div className="card p-4">
        <h3 className="font-display text-sm font-semibold text-ink-900">{t('anEngagement')}</h3>
        <div className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
          {engagementRows.map((row) => (
            <div key={row.key} className="rounded-lg bg-ink-50 px-2 py-1.5">
              <p className="text-[10px] text-ink-500">{t(row.key)}</p>
              <p className="font-display text-sm font-semibold text-ink-900">
                {compactNumber(row.value)}
              </p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

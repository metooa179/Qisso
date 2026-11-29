import { useCallback, useEffect, useState } from 'react';
import {
  AD_FORMATS,
  AD_NETWORKS,
  AD_PLACEMENTS,
  type AdFormat,
  type AdPlacementView,
  type AdSettingsView,
  type AdStats,
  type AdUnitView,
  type StringKey,
} from '@qisso/shared';
import { api, errorMessage } from '../lib/api';
import { compactNumber, rupees } from '../lib/format';
import { usePrefs } from '../lib/prefs';

const PLACEMENT_KEY: Record<string, StringKey> = {
  'home-feed': 'placementHomeFeed',
  explore: 'placementExplore',
  category: 'placementCategory',
  'story-details': 'placementStoryDetails',
  'chapter-end': 'placementChapterEnd',
  rewarded: 'placementRewarded',
  'app-open': 'placementAppOpen',
};

const FORMAT_KEY: Record<string, StringKey> = {
  banner: 'adFormatBanner',
  native: 'adFormatNative',
  interstitial: 'adFormatInterstitial',
  rewarded: 'adFormatRewarded',
  app_open: 'adFormatAppOpen',
  sponsored: 'adFormatSponsored',
};

const WINDOWS = [7, 14, 30, 90] as const;

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="stat-tile">
      <p className="text-[10px] uppercase tracking-[0.16em] text-ink-400">{label}</p>
      <p className="mt-1.5 font-display text-xl font-semibold text-ink-900">{value}</p>
      {hint && <p className="mt-1 text-[11px] text-ink-500">{hint}</p>}
    </div>
  );
}

function Toggle({
  on,
  label,
  onChange,
}: {
  on: boolean;
  label: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <label className="flex items-center justify-between gap-3 py-1.5 text-xs text-ink-700">
      <span>{label}</span>
      <button
        type="button"
        onClick={() => onChange(!on)}
        aria-pressed={on}
        className={`h-5 w-9 shrink-0 rounded-full border transition ${
          on ? 'border-saffron-500 bg-saffron-500/30' : 'border-ink-300 bg-ink-100'
        }`}
      >
        <span
          className={`block h-3.5 w-3.5 rounded-full bg-ink-900 transition ${
            on ? 'translate-x-4.5' : 'translate-x-0.5'
          }`}
        />
      </button>
    </label>
  );
}

/**
 * Qisso Ad Manager. Everything the PRD asks an admin to control lives here:
 * networks, placements, units, reward rules, revenue share and the report.
 */
export function AdManagerPanel() {
  const { t } = usePrefs();
  const [days, setDays] = useState<number>(14);
  const [report, setReport] = useState<AdStats | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [revenue, setRevenue] = useState({
    network: 'admob',
    day: new Date().toISOString().slice(0, 10),
    country: 'ALL',
    impressions: '',
    clicks: '',
    rupees: '',
    fillRate: '',
  });
  const [unit, setUnit] = useState({
    network: 'admob',
    placement: 'home-feed',
    format: 'banner' as AdFormat,
    unitId: '',
  });

  const load = useCallback(async () => {
    setError('');
    try {
      setReport(await api.adminAds(days));
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [days]);

  useEffect(() => {
    void load();
  }, [load]);

  const run = useCallback(
    async (action: () => Promise<unknown>, message: string) => {
      setBusy(true);
      setError('');
      setNote('');
      try {
        await action();
        setNote(message);
        await load();
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setBusy(false);
      }
    },
    [load],
  );

  if (!report) {
    return (
      <section className="card p-4 text-sm text-ink-500">
        {error ? error : t('loading')}
      </section>
    );
  }

  const totals = report.totals;

  return (
    <section className="space-y-3">
      <header className="card flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <h2 className="font-display text-lg font-semibold text-ink-900">{t('adManager')}</h2>
          <p className="mt-0.5 text-[11px] text-ink-500">{t('adManagerHint')}</p>
        </div>
        <div className="flex items-center gap-1.5">
          {WINDOWS.map((value) => (
            <button
              key={value}
              onClick={() => setDays(value)}
              className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                days === value ? 'bg-saffron-500 text-night-950' : 'bg-ink-100 text-ink-600'
              }`}
            >
              {value} {t('adDays')}
            </button>
          ))}
        </div>
      </header>

      {(note || error) && (
        <p className={`text-xs ${error ? 'text-coral-500' : 'text-saffron-600'}`}>
          {error || note}
        </p>
      )}

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Kpi label={t('adImpressionCount')} value={compactNumber(totals.impressions)} />
        <Kpi label={t('adClicks')} value={compactNumber(totals.clicks)} />
        <Kpi label={t('adCtr')} value={`${(totals.ctrBp / 100).toFixed(2)}%`} />
        <Kpi
          label={t('adProviderRevenue')}
          value={rupees(totals.providerRevenuePaise)}
          hint={
            report.revenueImportedThrough
              ? `${t('adRevenueThrough')} ${report.revenueImportedThrough}`
              : t('adNotImported')
          }
        />
        <Kpi
          label={t('adEstRevenue')}
          value={rupees(totals.estimatedRevenuePaise)}
          hint={t('adEstimateNote')}
        />
        <Kpi label={t('adFillRate')} value={`${(totals.fillRateBp / 100).toFixed(1)}%`} />
        <Kpi label={t('adEcpm')} value={rupees(totals.ecpmPaise)} />
        <Kpi label={t('adReach')} value={compactNumber(report.reach)} />
        <Kpi label={t('adPlatformRevenue')} value={rupees(totals.platformRevenuePaise)} />
        <Kpi label={t('adWriterRevenue')} value={rupees(totals.writerRevenuePaise)} />
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <section className="card p-4">
          <h3 className="text-sm font-semibold text-ink-900">{t('adNetworks')}</h3>
          <p className="mt-1 text-[11px] text-ink-500">{t('adBlockedNote')}</p>
          <ul className="mt-2 divide-y divide-ink-200">
            {report.networks.map((network) => (
              <li key={network.key} className="py-2">
                <Toggle
                  on={network.enabled}
                  label={network.label}
                  onChange={(next) =>
                    void run(
                      () => api.adminAdNetwork({ key: network.key, enabled: next }),
                      `${network.label} ${next ? t('adEnabled') : t('adDisabled')}`,
                    )
                  }
                />
                <div className="flex items-center gap-2">
                  <input
                    className="field h-8 flex-1 text-[11px]"
                    defaultValue={network.appId ?? ''}
                    placeholder="App ID / Client ID"
                    onBlur={(event) => {
                      if (event.target.value === (network.appId ?? '')) return;
                      void run(
                        () => api.adminAdNetwork({ key: network.key, appId: event.target.value }),
                        `${network.label} ID ${t('adSave')}`,
                      );
                    }}
                  />
                  <Toggle
                    on={network.mediation}
                    label="Mediation"
                    onChange={(next) =>
                      void run(
                        () => api.adminAdNetwork({ key: network.key, mediation: next }),
                        `${network.label} mediation ${next ? t('adEnabled') : t('adDisabled')}`,
                      )
                    }
                  />
                </div>
                {network.note && <p className="mt-1 text-[10px] text-ink-400">{network.note}</p>}
              </li>
            ))}
          </ul>
        </section>

        <section className="card p-4">
          <h3 className="text-sm font-semibold text-ink-900">{t('adPlacementRules')}</h3>
          <ul className="mt-2 divide-y divide-ink-200">
            {report.placements.map((placement) => (
              <PlacementRow
                key={placement.key}
                placement={placement}
                busy={busy}
                onToggle={(next) =>
                  void run(
                    () => api.adminAdPlacement({ key: placement.key, enabled: next }),
                    `${placement.key} ${next ? t('adEnabled') : t('adDisabled')}`,
                  )
                }
                onFormats={(formats) =>
                  void run(
                    () => api.adminAdPlacement({ key: placement.key, formats }),
                    `${placement.key} formats ${t('adSave')}`,
                  )
                }
                onEveryN={(everyN) =>
                  void run(
                    () => api.adminAdPlacement({ key: placement.key, everyN }),
                    `${placement.key} ${t('adEveryN')} ${everyN ?? '-'}`,
                  )
                }
              />
            ))}
          </ul>
        </section>
      </div>

      <section className="card p-4">
        <h3 className="text-sm font-semibold text-ink-900">{t('adRules')}</h3>
        <SettingsForm
          settings={report.settings}
          busy={busy}
          onSave={(input) =>
            void run(() => api.adminAdSettings(input), `${t('adRules')} ${t('adSave')}`)
          }
        />
      </section>

      <div className="grid gap-3 lg:grid-cols-2">
        <section className="card p-4">
          <h3 className="text-sm font-semibold text-ink-900">{t('adUnits')}</h3>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <select
              className="field h-8 text-[11px]"
              value={unit.network}
              onChange={(event) => setUnit({ ...unit, network: event.target.value })}
            >
              {AD_NETWORKS.map((key) => (
                <option key={key} value={key}>
                  {key}
                </option>
              ))}
            </select>
            <select
              className="field h-8 text-[11px]"
              value={unit.placement}
              onChange={(event) => setUnit({ ...unit, placement: event.target.value })}
            >
              {AD_PLACEMENTS.map((key) => (
                <option key={key} value={key}>
                  {PLACEMENT_KEY[key] ? t(PLACEMENT_KEY[key]!) : key}
                </option>
              ))}
            </select>
            <select
              className="field h-8 text-[11px]"
              value={unit.format}
              onChange={(event) => setUnit({ ...unit, format: event.target.value as AdFormat })}
            >
              {AD_FORMATS.map((key) => (
                <option key={key} value={key}>
                  {FORMAT_KEY[key] ? t(FORMAT_KEY[key]!) : key}
                </option>
              ))}
            </select>
            <input
              className="field h-8 text-[11px]"
              placeholder={t('adUnitId')}
              value={unit.unitId}
              onChange={(event) => setUnit({ ...unit, unitId: event.target.value })}
            />
          </div>
          <button
            className="btn-primary mt-2 w-full py-1.5 text-[11px]"
            disabled={busy}
            onClick={() =>
              void run(
                () => api.adminSaveAdUnit({ ...unit, unitId: unit.unitId || null }),
                `${t('adAddUnit')} ✓`,
              )
            }
          >
            {t('adAddUnit')}
          </button>
          <ul className="mt-3 space-y-1.5">
            {report.units.length === 0 && (
              <li className="text-[11px] text-ink-400">{t('adNotImported')}</li>
            )}
            {report.units.map((row) => (
              <UnitRow
                key={row.id}
                unit={row}
                busy={busy}
                onToggle={(next) =>
                  void run(
                    () =>
                      api.adminSaveAdUnit({
                        network: row.network,
                        placement: row.placement,
                        format: row.format,
                        unitId: row.unitId,
                        enabled: next,
                      }),
                    `${row.network} ${next ? t('adEnabled') : t('adDisabled')}`,
                  )
                }
                onDelete={() =>
                  void run(() => api.adminDeleteAdUnit(row.id), `${t('adDelete')} ✓`)
                }
              />
            ))}
          </ul>
        </section>

        <section className="card p-4">
          <h3 className="text-sm font-semibold text-ink-900">{t('adImportRevenue')}</h3>
          <p className="mt-1 text-[11px] text-ink-500">{t('adEstimateNote')}</p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <select
              className="field h-8 text-[11px]"
              value={revenue.network}
              onChange={(event) => setRevenue({ ...revenue, network: event.target.value })}
            >
              {AD_NETWORKS.map((key) => (
                <option key={key} value={key}>
                  {key}
                </option>
              ))}
            </select>
            <input
              className="field h-8 text-[11px]"
              type="date"
              value={revenue.day}
              onChange={(event) => setRevenue({ ...revenue, day: event.target.value })}
            />
            <input
              className="field h-8 text-[11px]"
              placeholder="Country (ALL)"
              value={revenue.country}
              onChange={(event) => setRevenue({ ...revenue, country: event.target.value })}
            />
            <input
              className="field h-8 text-[11px]"
              placeholder={t('adImpressionCount')}
              value={revenue.impressions}
              onChange={(event) => setRevenue({ ...revenue, impressions: event.target.value })}
            />
            <input
              className="field h-8 text-[11px]"
              placeholder={t('adClicks')}
              value={revenue.clicks}
              onChange={(event) => setRevenue({ ...revenue, clicks: event.target.value })}
            />
            <input
              className="field h-8 text-[11px]"
              placeholder={`${t('adProviderRevenue')} (₹)`}
              value={revenue.rupees}
              onChange={(event) => setRevenue({ ...revenue, rupees: event.target.value })}
            />
            <input
              className="field h-8 text-[11px]"
              placeholder={`${t('adFillRate')} %`}
              value={revenue.fillRate}
              onChange={(event) => setRevenue({ ...revenue, fillRate: event.target.value })}
            />
          </div>
          <button
            className="btn-ghost mt-2 w-full py-1.5 text-[11px]"
            disabled={busy}
            onClick={() =>
              void run(
                () =>
                  api.adminImportAdRevenue({
                    network: revenue.network,
                    day: revenue.day,
                    country: revenue.country || 'ALL',
                    impressions: Number(revenue.impressions) || 0,
                    clicks: Number(revenue.clicks) || 0,
                    revenuePaise: Math.round((Number(revenue.rupees) || 0) * 100),
                    fillRateBp: Math.round((Number(revenue.fillRate) || 0) * 100),
                  }),
                `${t('adImportRevenue')} ✓`,
              )
            }
          >
            {t('adImportRevenue')}
          </button>
        </section>
      </div>

      <section className="card overflow-hidden">
        <h3 className="px-4 pt-4 text-sm font-semibold text-ink-900">{t('adRevenueReport')}</h3>
        <div className="mt-2 grid gap-4 p-4 lg:grid-cols-2">
          <ReportTable
            title={t('adNetworks')}
            rows={report.byNetwork.map((row) => ({
              key: row.network,
              cells: [
                row.network,
                compactNumber(row.impressions),
                compactNumber(row.clicks),
                `${(row.ctrBp / 100).toFixed(2)}%`,
                rupees(row.providerRevenuePaise),
              ],
            }))}
            headers={[t('adNetworks'), t('adImpressionCount'), t('adClicks'), t('adCtr'), t('adProviderRevenue')]}
          />
          <ReportTable
            title={t('adPlacementRules')}
            rows={report.byPlacement.map((row) => ({
              key: row.placement,
              cells: [
                PLACEMENT_KEY[row.placement]
                  ? t(PLACEMENT_KEY[row.placement]!)
                  : row.placement,
                compactNumber(row.impressions),
                compactNumber(row.clicks),
                `${(row.ctrBp / 100).toFixed(2)}%`,
                rupees(row.estimatedRevenuePaise),
              ],
            }))}
            headers={[t('adPlacementRules'), t('adImpressionCount'), t('adClicks'), t('adCtr'), t('adEstRevenue')]}
          />
          <ReportTable
            title={t('adDays')}
            rows={report.byDay.slice(-14).map((row) => ({
              key: row.day,
              cells: [
                row.day,
                compactNumber(row.impressions),
                compactNumber(row.clicks),
                rupees(row.providerRevenuePaise),
              ],
            }))}
            headers={[t('adDays'), t('adImpressionCount'), t('adClicks'), t('adProviderRevenue')]}
          />
          <ReportTable
            title={t('adReach')}
            rows={report.byCountry.map((row) => ({
              key: row.country,
              cells: [
                row.country,
                compactNumber(row.impressions),
                compactNumber(row.clicks),
                rupees(row.providerRevenuePaise),
              ],
            }))}
            headers={[t('adReach'), t('adImpressionCount'), t('adClicks'), t('adProviderRevenue')]}
          />
        </div>
      </section>
    </section>
  );
}

function PlacementRow({
  placement,
  busy,
  onToggle,
  onFormats,
  onEveryN,
}: {
  placement: AdPlacementView;
  busy: boolean;
  onToggle: (next: boolean) => void;
  onFormats: (formats: string[]) => void;
  onEveryN: (everyN: number | null) => void;
}) {
  const { t } = usePrefs();
  return (
    <li className="py-2">
      <Toggle
        on={placement.enabled}
        label={PLACEMENT_KEY[placement.key] ? t(PLACEMENT_KEY[placement.key]!) : placement.key}
        onChange={onToggle}
      />
      <div className="mt-1 flex flex-wrap items-center gap-1">
        {AD_FORMATS.map((format) => {
          const on = placement.formats.includes(format);
          return (
            <button
              key={format}
              disabled={busy}
              onClick={() =>
                onFormats(
                  on
                    ? placement.formats.filter((item) => item !== format)
                    : [...placement.formats, format],
                )
              }
              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                on ? 'bg-saffron-500/20 text-saffron-600' : 'bg-ink-100 text-ink-400'
              }`}
            >
              {FORMAT_KEY[format] ? t(FORMAT_KEY[format]!) : format}
            </button>
          );
        })}
        <label className="ml-auto flex items-center gap-1 text-[10px] text-ink-500">
          {t('adEveryN')}
          <input
            className="field h-6 w-12 px-1 text-[10px]"
            defaultValue={placement.everyN ?? ''}
            onBlur={(event) => {
              const raw = event.target.value.trim();
              const next = raw === '' ? null : Number(raw);
              if (next === placement.everyN) return;
              onEveryN(Number.isFinite(next as number) ? next : null);
            }}
          />
        </label>
      </div>
    </li>
  );
}

function UnitRow({
  unit,
  busy,
  onToggle,
  onDelete,
}: {
  unit: AdUnitView;
  busy: boolean;
  onToggle: (next: boolean) => void;
  onDelete: () => void;
}) {
  const { t } = usePrefs();
  return (
    <li className="flex items-center gap-2 text-[11px]">
      <span className="flex-1 truncate text-ink-700">
        {unit.network} · {unit.placement} · {unit.format}
        {unit.unitId ? ` · ${unit.unitId}` : ''}
      </span>
      <button
        disabled={busy}
        onClick={() => onToggle(!unit.enabled)}
        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
          unit.enabled ? 'bg-saffron-500/20 text-saffron-600' : 'bg-ink-100 text-ink-400'
        }`}
      >
        {unit.enabled ? t('adEnabled') : t('adDisabled')}
      </button>
      <button
        disabled={busy}
        onClick={onDelete}
        className="text-[10px] text-coral-500"
        aria-label={t('adDelete')}
      >
        ✕
      </button>
    </li>
  );
}

function SettingsForm({
  settings,
  busy,
  onSave,
}: {
  settings: AdSettingsView;
  busy: boolean;
  onSave: (input: Partial<AdSettingsView>) => void;
}) {
  const { t } = usePrefs();
  const [draft, setDraft] = useState(settings);

  useEffect(() => setDraft(settings), [settings]);

  return (
    <div className="mt-2 grid gap-3 sm:grid-cols-2">
      <label className="text-[11px] text-ink-500">
        {t('adRevShare')}
        <input
          className="field mt-1 h-8 text-xs"
          type="number"
          min={0}
          max={100}
          value={draft.revSharePercent}
          onChange={(event) => setDraft({ ...draft, revSharePercent: Number(event.target.value) })}
        />
      </label>
      <label className="text-[11px] text-ink-500">
        {t('adRewardedPerDay')}
        <input
          className="field mt-1 h-8 text-xs"
          type="number"
          min={0}
          max={100}
          value={draft.rewardedPerDay}
          onChange={(event) => setDraft({ ...draft, rewardedPerDay: Number(event.target.value) })}
        />
      </label>
      <label className="text-[11px] text-ink-500">
        {t('adInterstitialEveryN')}
        <input
          className="field mt-1 h-8 text-xs"
          type="number"
          min={1}
          max={50}
          value={draft.interstitialEveryNChapters}
          onChange={(event) =>
            setDraft({ ...draft, interstitialEveryNChapters: Number(event.target.value) })
          }
        />
      </label>
      <div>
        <Toggle
          on={draft.premiumExcluded}
          label={t('adPremiumExcluded')}
          onChange={(next) => setDraft({ ...draft, premiumExcluded: next })}
        />
        <Toggle
          on={draft.writerEligibility}
          label={t('adWriterEligibility')}
          onChange={(next) => setDraft({ ...draft, writerEligibility: next })}
        />
        <Toggle
          on={draft.consentRequired}
          label={t('adConsentRequired')}
          onChange={(next) => setDraft({ ...draft, consentRequired: next })}
        />
      </div>
      <button
        className="btn-primary py-1.5 text-[11px] sm:col-span-2"
        disabled={busy}
        onClick={() => onSave(draft)}
      >
        {t('adSave')}
      </button>
    </div>
  );
}

function ReportTable({
  title,
  headers,
  rows,
}: {
  title: string;
  headers: string[];
  rows: Array<{ key: string; cells: string[] }>;
}) {
  const { t } = usePrefs();
  return (
    <div>
      <h4 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-400">{title}</h4>
      <table className="mt-1.5 w-full text-[11px]">
        <thead>
          <tr className="text-left text-ink-400">
            {headers.map((header) => (
              <th key={header} className="pb-1 font-medium">
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={headers.length} className="py-2 text-ink-400">
                {t('adNotImported')}
              </td>
            </tr>
          )}
          {rows.map((row) => (
            <tr key={row.key} className="border-t border-ink-200">
              {row.cells.map((cell, index) => (
                <td key={`${row.key}-${index}`} className="py-1 text-ink-700">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

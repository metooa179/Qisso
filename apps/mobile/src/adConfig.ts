import { useEffect, useState } from 'react';
import { AD_PLACEMENT_META, type AdConfig, type AdFormat, type AdPlacement } from '@qisso/shared';
import { api } from './api';

let cached: AdConfig | null = null;
let inflight: Promise<AdConfig> | null = null;

/** The Ad Manager config is fetched once per app launch and shared by every slot. */
export async function loadAdConfig(): Promise<AdConfig> {
  if (cached) return cached;
  if (!inflight) {
    inflight = api
      .adConfig()
      .then((config) => {
        cached = config;
        return config;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

export function useAdConfig(): AdConfig | null {
  const [config, setConfig] = useState<AdConfig | null>(cached);

  useEffect(() => {
    if (config) return;
    let alive = true;
    void loadAdConfig()
      .then((next) => {
        if (alive) setConfig(next);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [config]);

  return config;
}

export function useAdRules(placement: AdPlacement): {
  enabled: boolean;
  everyN: number;
  formats: string[];
} {
  const config = useAdConfig();
  const rule = config?.placements.find((row) => row.key === placement);
  const networkLive = Boolean(config?.networks.some((row) => row.enabled));
  return {
    enabled: Boolean(config && rule?.enabled && networkLive),
    everyN: rule?.everyN ?? AD_PLACEMENT_META[placement].everyN ?? 6,
    formats: rule?.formats ?? AD_PLACEMENT_META[placement].formats,
  };
}

/** The unit ID an admin entered for this network/placement/format, if any. */
export function adUnitFor(
  config: AdConfig | null,
  network: string,
  placement: AdPlacement,
  format: AdFormat,
): string | null {
  return (
    config?.units.find(
      (row) => row.enabled && row.network === network && row.placement === placement && row.format === format,
    )?.unitId ?? null
  );
}

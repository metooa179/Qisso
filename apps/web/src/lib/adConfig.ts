import { useEffect, useState } from 'react';
import { AD_PLACEMENT_META, type AdConfig, type AdPlacement } from '@qisso/shared';
import { api } from './api';

let cached: AdConfig | null = null;
let inflight: Promise<AdConfig> | null = null;

/** One fetch per page load; the Ad Manager is the source of truth for every slot. */
async function loadConfig(): Promise<AdConfig> {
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
    void loadConfig()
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

/**
 * A placement renders only when the admin switched it on and a network that can
 * serve it is live. Until the config arrives nothing renders, so no half-built
 * slot flashes on screen.
 */
export function usePlacement(placement: AdPlacement): {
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

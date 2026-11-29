import { useCallback, useEffect, useState } from 'react';

export type ReaderTheme = 'light' | 'sepia' | 'dark';

export interface ReaderSettings {
  theme: ReaderTheme;
  fontSize: number;
}

const KEY = 'qisso.reader';
const DEFAULTS: ReaderSettings = { theme: 'light', fontSize: 19 };

function read(): ReaderSettings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULTS;
    const parsed = JSON.parse(raw) as Partial<ReaderSettings>;
    return {
      theme: parsed.theme === 'sepia' || parsed.theme === 'dark' ? parsed.theme : 'light',
      fontSize:
        typeof parsed.fontSize === 'number'
          ? Math.min(30, Math.max(15, parsed.fontSize))
          : DEFAULTS.fontSize,
    };
  } catch {
    return DEFAULTS;
  }
}

export function useReaderSettings() {
  const [settings, setSettings] = useState<ReaderSettings>(read);

  useEffect(() => {
    localStorage.setItem(KEY, JSON.stringify(settings));
  }, [settings]);

  const setTheme = useCallback((theme: ReaderTheme) => {
    setSettings((current) => ({ ...current, theme }));
  }, []);

  const setFontSize = useCallback((fontSize: number) => {
    setSettings((current) => ({ ...current, fontSize }));
  }, []);

  return { settings, setTheme, setFontSize };
}

/**
 * Interstitial cadence from the PRD: every third chapter, with at least three
 * minutes between two ads. Tracked in memory so a reload does not over-serve.
 */
let lastInterstitialAt = 0;

export function shouldShowInterstitial(chaptersRead: number, everyN = 3): boolean {
  const cadence = Math.max(1, everyN);
  if (chaptersRead === 0 || chaptersRead % cadence !== 0) return false;
  return Date.now() - lastInterstitialAt > 3 * 60 * 1000;
}

export function markInterstitialShown(): void {
  lastInterstitialAt = Date.now();
}

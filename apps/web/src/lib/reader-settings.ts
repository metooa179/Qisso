import { READER, type ReaderAlign, type ReaderBackground, type ReaderLineHeight } from '@qisso/shared';
import { useCallback, useEffect, useState } from 'react';

/** The reader's own light/dark switch; the app theme is a separate setting. */
export type ReaderTheme = 'light' | 'dark';

export interface ReaderSettings {
  theme: ReaderTheme;
  background: ReaderBackground;
  fontSize: number;
  lineHeight: ReaderLineHeight;
  align: ReaderAlign;
}

const KEY = 'qisso.reader';
const DEFAULTS: ReaderSettings = {
  theme: 'light',
  background: 'paper',
  fontSize: 19,
  lineHeight: 1.85,
  align: 'left',
};

const BACKGROUNDS: readonly string[] = READER.backgrounds;
const LINE_HEIGHTS: readonly number[] = READER.lineHeights;

/**
 * Reads the saved settings, and folds the pre-§12 shape (`{theme: 'sepia'}`)
 * into the new one so a returning reader keeps their paper.
 */
function read(): ReaderSettings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULTS;
    const parsed = JSON.parse(raw) as Omit<Partial<ReaderSettings>, 'theme'> & { theme?: string };

    const legacy: ReaderBackground | null =
      parsed.theme === 'sepia' ? 'sepia' : parsed.theme === 'dark' ? 'night' : null;
    const background = BACKGROUNDS.includes(parsed.background ?? '')
      ? (parsed.background as ReaderBackground)
      : (legacy ?? DEFAULTS.background);
    // Night paper and dark mode are one choice, so they can never disagree.
    const theme: ReaderTheme = background === 'night' ? 'dark' : 'light';

    return {
      theme,
      background,
      fontSize:
        typeof parsed.fontSize === 'number'
          ? Math.min(READER.fontMax, Math.max(READER.fontMin, parsed.fontSize))
          : DEFAULTS.fontSize,
      lineHeight: LINE_HEIGHTS.includes(parsed.lineHeight ?? 0)
        ? (parsed.lineHeight as ReaderLineHeight)
        : DEFAULTS.lineHeight,
      align: parsed.align === 'justify' ? 'justify' : DEFAULTS.align,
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
    setSettings((current) => ({
      ...current,
      theme,
      background:
        theme === 'dark' ? 'night' : current.background === 'night' ? 'paper' : current.background,
    }));
  }, []);

  const setFontSize = useCallback((fontSize: number) => {
    setSettings((current) => ({
      ...current,
      fontSize: Math.min(READER.fontMax, Math.max(READER.fontMin, fontSize)),
    }));
  }, []);

  const setBackground = useCallback((background: ReaderBackground) => {
    setSettings((current) => ({
      ...current,
      background,
      theme: background === 'night' ? 'dark' : 'light',
    }));
  }, []);

  const setLineHeight = useCallback((lineHeight: ReaderLineHeight) => {
    setSettings((current) => ({ ...current, lineHeight }));
  }, []);

  const setAlign = useCallback((align: ReaderAlign) => {
    setSettings((current) => ({ ...current, align }));
  }, []);

  return { settings, setTheme, setFontSize, setBackground, setLineHeight, setAlign };
}

/** The swatch colours the settings sheet shows, matching `styles.css`. */
export const BACKGROUND_SWATCHES: Record<ReaderBackground, { bg: string; fg: string }> = {
  paper: { bg: '#fdfbf7', fg: '#241c14' },
  cream: { bg: '#f7efe2', fg: '#33261a' },
  sepia: { bg: '#f3e7d0', fg: '#46331d' },
  grey: { bg: '#eef0f2', fg: '#23272b' },
  night: { bg: '#0a0b0d', fg: '#e6e9ee' },
};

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

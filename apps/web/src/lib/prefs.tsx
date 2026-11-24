import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { isLocale, t as translate, type Locale, type StringKey } from '@katha/shared';
import { api } from './api';
import { useAuth } from './auth';
import { setLabelLocale } from './format';

export type AppTheme = 'dark' | 'light' | 'sepia' | 'ocean' | 'forest' | 'rose';

export const THEMES: Array<{
  id: AppTheme;
  label: StringKey;
  /** Background, surface and accent preview colours for the picker swatch. */
  swatch: [string, string, string];
}> = [
  { id: 'dark', label: 'dark', swatch: ['#0a0b0d', '#1b1d22', '#14b8d0'] },
  { id: 'light', label: 'light', swatch: ['#f6f6f9', '#ffffff', '#0ea5b7'] },
  { id: 'sepia', label: 'sepia', swatch: ['#f3e9d7', '#fbf5e9', '#a67024'] },
  { id: 'ocean', label: 'ocean', swatch: ['#070c14', '#131e2e', '#3894e0'] },
  { id: 'forest', label: 'forest', swatch: ['#080e0b', '#15211b', '#34d399'] },
  { id: 'rose', label: 'rose', swatch: ['#0f090e', '#251721', '#ec4899'] },
];

const THEME_KEY = 'katha.theme';
const LOCALE_KEY = 'katha.locale';
const LOCALE_CHOSEN_KEY = 'katha.localeChosen';
const RTL_LOCALES: Locale[] = ['ur'];

interface PrefsValue {
  theme: AppTheme;
  setTheme: (theme: AppTheme) => void;
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: (key: StringKey) => string;
  rtl: boolean;
}

const PrefsContext = createContext<PrefsValue | null>(null);

function readTheme(): AppTheme {
  const stored = localStorage.getItem(THEME_KEY);
  return THEMES.some((theme) => theme.id === stored) ? (stored as AppTheme) : 'dark';
}

function readLocale(): Locale {
  const stored = localStorage.getItem(LOCALE_KEY);
  return isLocale(stored) ? stored : 'hi';
}

export function PrefsProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const [theme, setThemeState] = useState<AppTheme>(readTheme);
  const [locale, setLocaleState] = useState<Locale>(readLocale);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem(THEME_KEY, theme);
  }, [theme]);

  // The account locale is only a default; a language the person picked by hand
  // must survive sign-in, so it is never overwritten once `localeChosen` is set.
  useEffect(() => {
    if (localStorage.getItem(LOCALE_CHOSEN_KEY)) return;
    if (isLocale(user?.locale)) setLocaleState(user.locale);
  }, [user?.locale]);

  useEffect(() => {
    setLabelLocale(locale);
    document.documentElement.lang = locale;
    document.documentElement.dir = RTL_LOCALES.includes(locale) ? 'rtl' : 'ltr';
    localStorage.setItem(LOCALE_KEY, locale);
  }, [locale]);

  const setTheme = useCallback((next: AppTheme) => setThemeState(next), []);

  const setLocale = useCallback(
    (next: Locale) => {
      localStorage.setItem(LOCALE_CHOSEN_KEY, '1');
      setLocaleState(next);
      if (user) void api.updateProfile({ locale: next }).catch(() => undefined);
    },
    [user],
  );

  const t = useCallback((key: StringKey) => translate(locale, key), [locale]);

  const value = useMemo<PrefsValue>(
    () => ({ theme, setTheme, locale, setLocale, t, rtl: RTL_LOCALES.includes(locale) }),
    [theme, setTheme, locale, setLocale, t],
  );

  return <PrefsContext.Provider value={value}>{children}</PrefsContext.Provider>;
}

export function usePrefs(): PrefsValue {
  const value = useContext(PrefsContext);
  if (!value) throw new Error('usePrefs must be used inside PrefsProvider');
  return value;
}

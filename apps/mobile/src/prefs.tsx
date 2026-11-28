import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_LOCALE,
  isContentLocale,
  isLocale,
  t as translate,
  type ContentLocale,
  type Locale,
  type StringKey,
  type StringVars,
} from '@qisso/shared';
import { api } from './api';
import { useAuth } from './auth';
import { setLabelLocale } from './format';

const LOCALE_KEY = 'qisso.locale';
const LOCALE_CHOSEN_KEY = 'qisso.localeChosen';
const CONTENT_LOCALE_KEY = 'qisso.contentLocale';
const CONTENT_LOCALE_CHOSEN_KEY = 'qisso.contentLocaleChosen';

interface PrefsValue {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  /** Rachana language: what the reader writes and reads stories in. */
  contentLocale: ContentLocale;
  setContentLocale: (locale: ContentLocale) => void;
  t: (key: StringKey, vars?: StringVars) => string;
}

const PrefsContext = createContext<PrefsValue | null>(null);

export function PrefsProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const accountLocale = user?.locale;
  const accountContent = user?.contentLocale;
  const [locale, setLocaleState] = useState<Locale>(DEFAULT_LOCALE);
  const [contentLocale, setContentLocaleState] = useState<ContentLocale>(DEFAULT_LOCALE);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    void (async () => {
      const stored = await AsyncStorage.multiGet([
        LOCALE_KEY,
        CONTENT_LOCALE_KEY,
        LOCALE_CHOSEN_KEY,
        CONTENT_LOCALE_CHOSEN_KEY,
      ]);
      const [storedLocale, storedContent, localeChosen, contentChosen] = stored.map(
        ([, value]) => value,
      );
      if (isLocale(storedLocale) && (localeChosen || !isLocale(accountLocale))) {
        setLocaleState(storedLocale);
      }
      if (isContentLocale(storedContent) && (contentChosen || !isContentLocale(accountContent))) {
        setContentLocaleState(storedContent);
      }
      setLoaded(true);
    })();
    // The stored choice is read once; after that the account only seeds defaults.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The account locale is only a default; a language the person picked by hand
  // must survive sign-in, so it is never overwritten once the chosen flag is set.
  useEffect(() => {
    if (!loaded || !accountLocale) return;
    void (async () => {
      const stored = await AsyncStorage.multiGet([
        LOCALE_KEY,
        LOCALE_CHOSEN_KEY,
        CONTENT_LOCALE_CHOSEN_KEY,
      ]);
      const [localeChoice, localeChosen, contentChosen] = stored.map(([, value]) => value);
      if (!localeChosen && isLocale(accountLocale) && accountLocale !== localeChoice) {
        setLocaleState(accountLocale);
        await AsyncStorage.setItem(LOCALE_KEY, accountLocale);
      }
      if (!contentChosen && isContentLocale(accountContent)) {
        setContentLocaleState(accountContent);
        await AsyncStorage.setItem(CONTENT_LOCALE_KEY, accountContent);
      }
    })();
  }, [loaded, accountLocale, accountContent]);

  useEffect(() => {
    setLabelLocale(locale);
    void AsyncStorage.setItem(LOCALE_KEY, locale);
  }, [locale]);

  const setLocale = useCallback(
    (next: Locale) => {
      void AsyncStorage.setItem(LOCALE_CHOSEN_KEY, '1');
      setLocaleState(next);
      if (user) void api.updateProfile({ locale: next }).catch(() => undefined);
    },
    [user],
  );

  const setContentLocale = useCallback(
    (next: ContentLocale) => {
      void AsyncStorage.setItem(CONTENT_LOCALE_CHOSEN_KEY, '1');
      void AsyncStorage.setItem(CONTENT_LOCALE_KEY, next);
      setContentLocaleState(next);
      if (user) void api.updateProfile({ contentLocale: next }).catch(() => undefined);
    },
    [user],
  );

  const t = useCallback(
    (key: StringKey, vars?: StringVars) => translate(locale, key, vars),
    [locale],
  );

  const value = useMemo<PrefsValue>(
    () => ({ locale, setLocale, contentLocale, setContentLocale, t }),
    [locale, setLocale, contentLocale, setContentLocale, t],
  );

  return <PrefsContext.Provider value={value}>{children}</PrefsContext.Provider>;
}

export function usePrefs(): PrefsValue {
  const value = useContext(PrefsContext);
  if (!value) throw new Error('usePrefs must be used inside PrefsProvider');
  return value;
}

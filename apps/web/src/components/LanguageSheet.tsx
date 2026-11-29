import { useEffect } from 'react';
import { SYSTEM_LANGUAGES } from '@qisso/shared';
import { Icon } from './Icon';
import { useContentLanguages } from '../lib/languages';
import { usePrefs } from '../lib/prefs';

const OPEN_EVENT = 'qisso:language-open';

/** Any screen can summon the sheet; Layout owns the single instance. */
export function openLanguageSheet() {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

export function useLanguageSheetShortcut(onOpen: () => void) {
  useEffect(() => {
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_EVENT, onOpen);
  }, [onOpen]);
}

/**
 * Two picks in one sheet: the interface speaks only Hindi and English, while
 * stories travel across every language the server offers. They are styled apart
 * on purpose — pills for the app, oval cards for the writing — so nobody
 * mistakes one choice for the other.
 */
export function LanguageSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { locale, setLocale, contentLocale, setContentLocale, t } = usePrefs();
  const contentLanguages = useContentLanguages();

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-night-950/75 p-3 backdrop-blur-sm sm:items-center"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('appLanguage')}
        onClick={(event) => event.stopPropagation()}
        className="relative max-h-[88vh] w-full max-w-md animate-fade-up overflow-y-auto rounded-3xl border border-ink-300 bg-ink-100 px-5 pb-5 pt-6 shadow-lift"
      >
        <button
          onClick={onClose}
          aria-label={t('close')}
          className="absolute right-3 top-3 grid h-8 w-8 place-items-center rounded-full text-ink-500 hover:bg-ink-200"
        >
          <Icon name="plus" size={16} className="rotate-45" />
        </button>

        <h2 className="text-center font-display text-lg font-semibold text-ink-900">
          {t('appLanguage')}
        </h2>

        <div className="mt-5 grid grid-cols-2 gap-3">
          {SYSTEM_LANGUAGES.map((language) => {
            const active = locale === language.code;
            return (
              <button
                key={language.code}
                onClick={() => setLocale(language.code)}
                aria-pressed={active}
                className={`h-14 rounded-full border-2 text-sm font-semibold transition ${
                  active
                    ? 'border-saffron-500 bg-saffron-500/25 text-ink-900'
                    : 'border-ink-300 text-ink-600 hover:border-saffron-400'
                }`}
              >
                {language.label}
              </button>
            );
          })}
        </div>

        <p className="mt-6 text-center text-sm text-ink-700">{t('chooseContentLanguage')}</p>

        <div className="mt-3 grid grid-cols-2 gap-3">
          {contentLanguages.map((language) => {
            const active = contentLocale === language.code;
            return (
              <button
                key={language.code}
                onClick={() => setContentLocale(language.code)}
                aria-pressed={active}
                className={`flex flex-col items-center gap-0.5 rounded-[999px] border-2 px-2 py-3 text-center transition ${
                  active
                    ? 'border-saffron-500 bg-saffron-500/25'
                    : 'border-ink-300 hover:border-saffron-400'
                }`}
              >
                <span
                  className={`truncate text-sm font-semibold ${
                    active ? 'text-ink-900' : 'text-ink-800'
                  }`}
                >
                  {language.label}
                </span>
                <span className={`text-[10px] ${active ? 'text-ink-700' : 'text-ink-500'}`}>
                  {language.english}
                </span>
              </button>
            );
          })}
        </div>

        <button onClick={onClose} className="btn-primary mt-5 w-full">
          {t('done')}
        </button>
      </div>
    </div>
  );
}

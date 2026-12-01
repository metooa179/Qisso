import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { BOT_LANGUAGES, type BotLocale, type SupportAction, type SupportReply } from '@qisso/shared';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { usePrefs } from '../lib/prefs';
import { Icon } from './Icon';

interface ChatMessage {
  id: number;
  from: 'bot' | 'me';
  text: string;
  actions?: SupportAction[];
  suggestions?: string[];
}

const BOT_LOCALE_KEY = 'qisso.botLocale';

const opening = (text: string): ChatMessage => ({ id: 0, from: 'bot', text });

/** Meera's portrait: a small hand-drawn girl so the helper has a face, no asset fetch. */
export function MeeraAvatar({ size = 36 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      className="shrink-0"
      role="img"
      aria-label="Meera"
    >
      <defs>
        <linearGradient id="meera-bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#14b8d0" />
          <stop offset="100%" stopColor="#0d7f95" />
        </linearGradient>
        <linearGradient id="meera-hair" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#2b1d1a" />
          <stop offset="100%" stopColor="#1a1210" />
        </linearGradient>
      </defs>
      <circle cx="24" cy="24" r="24" fill="url(#meera-bg)" />
      {/* hair */}
      <path d="M13 24c0-8 5-13 11-13s11 5 11 13v9c0 3-2 5-5 5H18c-3 0-5-2-5-5v-9Z" fill="url(#meera-hair)" />
      {/* face */}
      <path d="M17.5 22.5c0-4.4 2.9-7.5 6.5-7.5s6.5 3.1 6.5 7.5v4c0 4-2.9 7-6.5 7s-6.5-3-6.5-7v-4Z" fill="#f3c9a6" />
      {/* fringe */}
      <path d="M16.6 21.5c.6-5 3.6-8 7.4-8s6.8 3 7.4 8c-2.3-1.4-4.4-2.2-7.4-2.2s-5.1.8-7.4 2.2Z" fill="url(#meera-hair)" />
      {/* eyes */}
      <circle cx="21.4" cy="23.2" r="1.15" fill="#2b1d1a" />
      <circle cx="26.6" cy="23.2" r="1.15" fill="#2b1d1a" />
      {/* smile */}
      <path d="M21.8 27c.7.9 1.4 1.3 2.2 1.3s1.5-.4 2.2-1.3" fill="none" stroke="#b4664f" strokeWidth="1.1" strokeLinecap="round" />
      {/* bindi + earrings */}
      <circle cx="24" cy="20.2" r="0.85" fill="#e0533f" />
      <circle cx="17.2" cy="25.4" r="1.15" fill="#ffd166" />
      <circle cx="30.8" cy="25.4" r="1.15" fill="#ffd166" />
      {/* shoulders */}
      <path d="M13.5 48c.6-5.6 5.2-9 10.5-9s9.9 3.4 10.5 9H13.5Z" fill="#ff5f63" />
    </svg>
  );
}

function readBotLocale(fallback: string): BotLocale {
  const stored = localStorage.getItem(BOT_LOCALE_KEY);
  const candidate = stored ?? fallback;
  return BOT_LANGUAGES.some((language) => language.code === candidate)
    ? (candidate as BotLocale)
    : 'en';
}

export function SupportBot() {
  const { contentLocale, t } = usePrefs();
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>(() => [opening(t('botOpening'))]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [langMenu, setLangMenu] = useState(false);
  // Meera opens in the reader's writing language until they pick one for her.
  const [botLocale, setBotLocale] = useState<BotLocale>(() => readBotLocale(contentLocale));
  const nextId = useRef(1);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const [hasSaved, setHasSaved] = useState(false);

  /**
   * Reopening Meera shows the saved thread first, so a reader who asked about a
   * refund yesterday does not have to explain it again. The exchange is saved
   * server-side; signing out takes the transcript with it.
   */
  const greet = useCallback(
    async (locale: BotLocale) => {
      if (user) {
        try {
          const { turns } = await api.supportHistory(30);
          if (turns.length > 0) {
            let restored = 1;
            setHasSaved(true);
            setMessages([
              opening(t('botOpening')),
              ...turns.flatMap((turn): ChatMessage[] => [
                { id: restored++, from: 'me', text: turn.question },
                { id: restored++, from: 'bot', text: turn.answer },
              ]),
            ]);
            nextId.current = restored;
            return;
          }
        } catch {
          // A history read must never stop the chat from opening.
        }
      }
      setHasSaved(false);
      try {
        const reply = await api.supportChat('hello', locale);
        setMessages([
          { id: 0, from: 'bot', text: reply.reply, suggestions: reply.suggestions },
        ]);
      } catch {
        setMessages([opening(t('botOpening'))]);
      }
    },
    [t, user],
  );

  async function clearHistory() {
    try {
      await api.clearSupportHistory();
    } catch {
      // Nothing to do: the greeting below is the same either way.
    }
    setHasSaved(false);
    setMessages([opening(t('botCleared'))]);
  }

  // Until the reader picks a language for Meera herself, she follows the writing language.
  useEffect(() => {
    if (localStorage.getItem(BOT_LOCALE_KEY)) return;
    setBotLocale(readBotLocale(contentLocale));
  }, [contentLocale]);

  useEffect(() => {
    if (!open) return;
    void greet(botLocale);
  }, [open, botLocale, greet]);

  function pickBotLocale(locale: BotLocale) {
    localStorage.setItem(BOT_LOCALE_KEY, locale);
    setBotLocale(locale);
    setLangMenu(false);
  }

  useEffect(() => {
    if (!open) return;
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, open, busy]);

  useEffect(() => {
    const openBot = () => setOpen(true);
    window.addEventListener('qisso:support-open', openBot);
    return () => window.removeEventListener('qisso:support-open', openBot);
  }, []);

  async function send(text: string) {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    setDraft('');
    setMessages((current) => [...current, { id: nextId.current++, from: 'me', text: trimmed }]);
    setBusy(true);
    try {
      const reply: SupportReply = await api.supportChat(trimmed, botLocale);
      setMessages((current) => [
        ...current,
        {
          id: nextId.current++,
          from: 'bot',
          text: reply.reply,
          actions: reply.actions,
          suggestions: reply.suggestions,
        },
      ]);
    } catch (err) {
      setMessages((current) => [
        ...current,
        { id: nextId.current++, from: 'bot', text: errorMessage(err) },
      ]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {!open && (
        <button
          onClick={() => setOpen(true)}
          className="fixed bottom-20 right-4 z-40 flex items-center gap-2 rounded-full bg-saffron-500 px-3 py-2.5 pr-4 text-sm font-semibold text-night-950 shadow-lift transition hover:bg-saffron-400"
          aria-label={t('botOpen')}
        >
          <MeeraAvatar size={26} />
          {t('botName')}
        </button>
      )}

      {open && (
        <div
          role="dialog"
          aria-modal="false"
          aria-label={t('botName')}
          className="fixed inset-x-0 bottom-16 z-40 mx-auto flex max-h-[calc(100dvh-5.5rem)] w-[min(420px,calc(100%-1.5rem))] animate-fade-up flex-col overflow-hidden rounded-3xl border border-ink-300 bg-ink-100 shadow-lift"
        >
          <div className="flex shrink-0 items-center gap-2 border-b border-ink-200 bg-ink-200/70 px-4 py-3">
            <MeeraAvatar size={34} />
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1.5 text-sm font-semibold text-ink-900">
                {t('botName')}
                <span className="rounded-full bg-leaf-400/20 px-1.5 py-0.5 text-[9px] font-medium text-leaf-600">
                  {t('botOnline')}
                </span>
              </p>
              <p className="truncate text-[11px] text-ink-500">{t('botTagline')}</p>
            </div>
            <button
              onClick={() => setLangMenu((value) => !value)}
              className="flex h-7 items-center gap-1 rounded-full bg-ink-300/60 px-2 text-[11px] font-semibold text-ink-700"
              aria-label={t('botLanguage')}
              aria-expanded={langMenu}
            >
              <Icon name="globe" size={12} />
              {BOT_LANGUAGES.find((language) => language.code === botLocale)?.label ?? botLocale}
            </button>
            {hasSaved && (
              <button
                onClick={() => void clearHistory()}
                className="rounded-full px-2 py-1 text-[11px] font-semibold text-ink-500 hover:bg-ink-300/60"
                aria-label={t('botClear')}
              >
                {t('botClear')}
              </button>
            )}
            <button
              onClick={() => setOpen(false)}
              className="rounded-full px-2 py-1 text-ink-500 hover:bg-ink-300/60"
              aria-label={t('close')}
            >
              ✕
            </button>
          </div>

          {langMenu && (
            <div className="shrink-0 border-b border-ink-200 bg-ink-100 px-3 py-2">
              <p className="pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-ink-400">
                {t('botLanguageHint')}
              </p>
              <div className="grid max-h-40 grid-cols-2 gap-1.5 overflow-y-auto">
                {BOT_LANGUAGES.map((language) => {
                  const active = language.code === botLocale;
                  return (
                    <button
                      key={language.code}
                      onClick={() => pickBotLocale(language.code)}
                      aria-pressed={active}
                      className={`flex items-center justify-between gap-1 rounded-full border px-2.5 py-1 text-[11px] ${
                        active
                          ? 'border-saffron-500 bg-saffron-500/20 text-ink-900'
                          : 'border-ink-300 text-ink-600 hover:border-saffron-400'
                      }`}
                    >
                      <span className="truncate">{language.label}</span>
                      <span className="text-[9px] text-ink-500">{language.code.toUpperCase()}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div ref={scrollRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3">
            {messages.map((message) => (
              <div key={message.id} className="space-y-3">
                <div className={`flex ${message.from === 'me' ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed ${
                      message.from === 'me'
                        ? 'bg-saffron-500 text-night-950'
                        : 'bg-ink-200 text-ink-800'
                    }`}
                  >
                    <p className="whitespace-pre-line">{message.text}</p>
                    {message.actions && message.actions.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {message.actions.map((action) =>
                          action.href.startsWith('/') ? (
                            <Link
                              key={action.href}
                              to={action.href}
                              onClick={() => setOpen(false)}
                              className="rounded-full bg-ink-100 px-2.5 py-1 text-[11px] font-semibold text-saffron-600"
                            >
                              {action.label}
                            </Link>
                          ) : (
                            <a
                              key={action.href}
                              href={action.href}
                              className="rounded-full bg-ink-100 px-2.5 py-1 text-[11px] font-semibold text-saffron-600"
                            >
                              {action.label}
                            </a>
                          ),
                        )}
                      </div>
                    )}
                    {message.suggestions && message.suggestions.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {message.suggestions.map((suggestion) => (
                          <button
                            key={suggestion}
                            onClick={() => void send(suggestion)}
                            className="rounded-full border border-ink-300 px-2.5 py-1 text-[11px] text-ink-600 hover:border-saffron-400"
                          >
                            {suggestion}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
                {/* A sponsored card after every third reply keeps the helper free to run. */}
              </div>
            ))}
            {busy && (
              <div className="flex items-center gap-2">
                <MeeraAvatar size={22} />
                <div className="rounded-2xl bg-ink-200 px-3.5 py-2.5 text-[13px] text-ink-500">
                  {t('botTyping')}
                </div>
              </div>
            )}
          </div>

          <form
            onSubmit={(event) => {
              event.preventDefault();
              void send(draft);
            }}
            className="flex shrink-0 items-center gap-2 border-t border-ink-200 px-3 py-2.5"
          >
            <input
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder={langMenu ? '' : t('botPlaceholder')}
              className="field min-w-0 flex-1 !rounded-full !py-2 text-[13px]"
              aria-label={t('botMessageLabel')}
            />
            <button
              type="submit"
              disabled={busy || draft.trim().length === 0}
              className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-coral-500 text-white disabled:opacity-40"
              aria-label={t('botSend')}
            >
              <Icon name="send" size={16} />
            </button>
          </form>
        </div>
      )}
    </>
  );
}

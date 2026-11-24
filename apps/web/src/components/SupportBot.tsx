import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { SupportAction, SupportReply } from '@katha/shared';
import { api, errorMessage } from '../lib/api';
import { Icon } from './Icon';

interface ChatMessage {
  id: number;
  from: 'bot' | 'me';
  text: string;
  actions?: SupportAction[];
  suggestions?: string[];
}

const OPENING: ChatMessage = {
  id: 0,
  from: 'bot',
  text: 'नमस्ते! मैं कथा सहायक हूँ। कॉइन, प्रीमियम अध्याय, कमाई, KYC या अकाउंट — कुछ भी पूछिए।',
  suggestions: ['कॉइन कैसे खरीदें?', 'प्रीमियम अध्याय कैसे खुलेगा?', 'लेखक की कमाई कब निकलेगी?'],
};

export function SupportBot() {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([OPENING]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const nextId = useRef(1);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, open, busy]);

  useEffect(() => {
    const openBot = () => setOpen(true);
    window.addEventListener('katha:support-open', openBot);
    return () => window.removeEventListener('katha:support-open', openBot);
  }, []);

  async function send(text: string) {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    setDraft('');
    setMessages((current) => [...current, { id: nextId.current++, from: 'me', text: trimmed }]);
    setBusy(true);
    try {
      const reply: SupportReply = await api.supportChat(trimmed);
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
          className="fixed bottom-20 right-4 z-40 flex items-center gap-2 rounded-full bg-saffron-500 px-4 py-3 text-sm font-semibold text-night-950 shadow-lift transition hover:bg-saffron-400"
          aria-label="सहायक खोलें"
        >
          <Icon name="spark" size={18} />
          सहायक
        </button>
      )}

      {open && (
        <div className="fixed inset-x-0 bottom-16 z-40 mx-auto w-[min(420px,calc(100%-1.5rem))] animate-fade-up overflow-hidden rounded-3xl border border-ink-300 bg-ink-100 shadow-lift">
          <div className="flex items-center gap-2 border-b border-ink-200 bg-ink-200/70 px-4 py-3">
            <span className="grid h-8 w-8 place-items-center rounded-full bg-saffron-500 text-night-950">
              <Icon name="spark" size={16} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-ink-900">कथा सहायक</p>
              <p className="text-[11px] text-ink-500">तुरंत जवाब · 24×7</p>
            </div>
            <button
              onClick={() => setOpen(false)}
              className="rounded-full px-2 py-1 text-ink-500 hover:bg-ink-300/60"
              aria-label="बंद करें"
            >
              ✕
            </button>
          </div>

          <div ref={scrollRef} className="max-h-[52vh] space-y-3 overflow-y-auto px-3 py-3">
            {messages.map((message) => (
              <div
                key={message.id}
                className={`flex ${message.from === 'me' ? 'justify-end' : 'justify-start'}`}
              >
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
            ))}
            {busy && (
              <div className="flex justify-start">
                <div className="rounded-2xl bg-ink-200 px-3.5 py-2.5 text-[13px] text-ink-500">
                  सोच रहा हूँ…
                </div>
              </div>
            )}
          </div>

          <form
            onSubmit={(event) => {
              event.preventDefault();
              void send(draft);
            }}
            className="flex items-center gap-2 border-t border-ink-200 px-3 py-2.5"
          >
            <input
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="अपना सवाल लिखें…"
              className="field !rounded-full !py-2 text-[13px]"
              aria-label="सहायक को संदेश"
            />
            <button
              type="submit"
              disabled={busy || draft.trim().length === 0}
              className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-coral-500 text-white disabled:opacity-40"
              aria-label="भेजें"
            >
              <Icon name="send" size={16} />
            </button>
          </form>
        </div>
      )}
    </>
  );
}

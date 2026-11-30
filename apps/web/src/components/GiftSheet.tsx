import { useCallback, useEffect, useState } from 'react';
import {
  ECONOMY,
  GIFT_STICKERS,
  type GiftStickerId,
  type StoryGifterView,
  type WalletSnapshot,
} from '@qisso/shared';
import { Icon, type IconName } from './Icon';
import { Spinner } from './UI';
import { api, errorMessage } from '../lib/api';
import { usePrefs } from '../lib/prefs';
import { stickerLabel } from '../lib/format';

/** One id per gift attempt: a retry after a timeout sends one gift, not two. */
function newGiftKey(): string {
  return `gift-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Support stickers ("प्रोत्साहन"): the reader pays the sticker price in coins and
 * the author keeps their share. ₹1000 is the ceiling for one sticker.
 */
export function GiftSheet({
  storyId,
  storyTitle,
  open,
  onClose,
  onSent,
}: {
  storyId: string;
  storyTitle: string;
  open: boolean;
  onClose: () => void;
  onSent: (wallet: WalletSnapshot) => void;
}) {
  const { t } = usePrefs();
  const [selected, setSelected] = useState<GiftStickerId>('shabash');
  const [balance, setBalance] = useState<number | null>(null);
  const [gifters, setGifters] = useState<StoryGifterView[] | null>(null);
  const [showGifters, setShowGifters] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [giftKey, setGiftKey] = useState(newGiftKey);

  const loadBalance = useCallback(async () => {
    try {
      const wallet = await api.wallet();
      setBalance(wallet.coinBalance);
    } catch {
      setBalance(null);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setError('');
    setDone(false);
    setGiftKey(newGiftKey());
    void loadBalance();
  }, [open, loadBalance]);

  useEffect(() => {
    if (!open || !showGifters) return;
    void api
      .storyGifters(storyId)
      .then(setGifters)
      .catch(() => setGifters([]));
  }, [open, showGifters, storyId]);

  if (!open) return null;

  const sticker = GIFT_STICKERS.find((option) => option.id === selected) ?? GIFT_STICKERS[0];
  const affordable = balance === null || balance >= sticker.coins;

  async function send() {
    setBusy(true);
    setError('');
    try {
      const result = await api.gift(storyId, { giftId: sticker.id, idempotencyKey: giftKey });
      setBalance(result.wallet.coinBalance);
      setGifters(null);
      setDone(true);
      setGiftKey(newGiftKey());
      onSent(result.wallet);
      window.dispatchEvent(new CustomEvent('qisso:wallet-changed', { detail: result.wallet }));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 sm:items-center sm:p-4">
      <button className="absolute inset-0 cursor-default" onClick={onClose} aria-label={t('back')} />
      <div className="relative flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-3xl border border-ink-300 bg-ink-100 shadow-lift sm:max-w-md sm:rounded-3xl">
        <header className="flex items-start gap-3 border-b border-ink-200 px-4 py-4">
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-[15px] font-semibold leading-snug text-ink-900">
              {t('supportTitle')}
            </h2>
            <p className="mt-1 truncate text-[11px] text-ink-500">{storyTitle}</p>
          </div>
          <button
            onClick={onClose}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-ink-500 hover:bg-ink-200"
            aria-label={t('back')}
          >
            ✕
          </button>
        </header>

        <div className="flex items-center justify-between px-4 py-3 text-sm">
          <span className="text-ink-600">{t('coinBalance')}</span>
          <span className="flex items-center gap-1.5 font-semibold text-ink-900">
            {balance ?? '—'}
            <Icon name="coin" size={16} className="text-gold-400" />
          </span>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-3">
          {showGifters ? (
            <section>
              <h3 className="font-display text-base font-semibold text-ink-900">
                {t('viewSupporters')}
              </h3>
              {gifters === null ? (
                <Spinner />
              ) : gifters.length === 0 ? (
                <p className="mt-3 text-sm text-ink-500">{t('noSupporters')}</p>
              ) : (
                <ul className="mt-2 divide-y divide-ink-200">
                  {gifters.map((gift) => (
                    <li key={gift.id} className="flex items-center gap-3 py-2.5">
                      <span className="grid h-9 w-9 place-items-center rounded-full bg-ink-200">
                        <Icon name={(gift.art ?? 'gift') as IconName} size={18} className="text-gold-400" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm text-ink-800">
                          {gift.supporter.displayName}
                        </span>
                        <span className="block truncate text-[11px] text-ink-500">
                          {stickerLabel(gift.giftId, gift.label)} {gift.message ? `· ${gift.message}` : ''}
                        </span>
                      </span>
                      <span className="flex items-center gap-1 text-xs text-ink-600">
                        {gift.coins}
                        <Icon name="coin" size={13} className="text-gold-400" />
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : (
            <section>
              <h3 className="font-display text-base font-semibold text-ink-900">
                {t('chooseSticker')}
              </h3>
              <div className="mt-3 grid grid-cols-3 gap-2.5">
                {GIFT_STICKERS.map((option) => {
                  const active = option.id === selected;
                  return (
                    <button
                      key={option.id}
                      onClick={() => setSelected(option.id)}
                      className={`relative flex flex-col items-center ${active ? '' : 'opacity-95'}`}
                    >
                      <span
                        className={`relative grid aspect-square w-full place-items-center rounded-xl border-2 transition ${
                          active
                            ? 'border-saffron-500 ring-2 ring-saffron-500/30'
                            : 'border-ink-300 hover:border-ink-400'
                        }`}
                        style={{
                          background: `linear-gradient(160deg, ${option.tone}2e, #ffffff14)`,
                        }}
                      >
                        <Icon
                          name={option.art as IconName}
                          size={30}
                          className="mb-3"
                          style={{ color: option.tone }}
                        />
                        <span className="absolute inset-x-1 bottom-1 truncate text-center text-[9px] font-medium text-ink-700">
                          {stickerLabel(option.id)}
                        </span>
                        {active && (
                          <span className="absolute -right-1.5 -top-1.5 grid h-5 w-5 place-items-center rounded-full bg-saffron-500 text-[11px] font-bold text-night-950">
                            ✓
                          </span>
                        )}
                      </span>
                      <span className="mt-1 flex items-center gap-1 text-xs font-semibold text-ink-800">
                        {option.coins}
                        <Icon name="coin" size={13} className="text-gold-400" />
                        <span className="text-[10px] font-normal text-ink-500">
                          ₹{Math.round((option.coins * ECONOMY.coinValueInPaise) / 100)}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
              <p className="mt-3 text-[11px] text-ink-500">{t('giftLimit')}</p>
            </section>
          )}

          {error && <p className="mt-3 text-xs text-coral-400">{error}</p>}
          {done && <p className="mt-3 text-xs font-medium text-emerald-400">{t('gifted')}</p>}
        </div>

        <footer className="border-t border-ink-200 px-4 pb-4 pt-3">
          {showGifters ? (
            <button
              onClick={() => setShowGifters(false)}
              className="btn-primary w-full py-3 text-sm"
            >
              {t('chooseSticker')}
            </button>
          ) : (
            <>
              <button
                onClick={() => void send()}
                disabled={busy || !affordable}
                className="btn-primary w-full py-3 text-sm"
              >
                {busy ? t('loading') : affordable ? t('sendSticker') : t('notEnoughCoins')}
              </button>
              <button
                onClick={() => setShowGifters(true)}
                className="mt-2 w-full py-2 text-xs font-semibold text-saffron-600"
              >
                {t('viewSupporters')}
              </button>
            </>
          )}
        </footer>
      </div>
    </div>
  );
}

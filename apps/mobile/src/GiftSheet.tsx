import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { ECONOMY, GIFT_STICKERS, type GiftStickerId } from '@qisso/shared';
import { api, errorMessage } from './api';
import { usePrefs } from './prefs';
import { colors, radius, space, type } from './theme';

/** One id per gift attempt: a retry after a timeout sends one gift, not two. */
function newGiftKey(): string {
  return `gift-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Stickers arrive from the API as icon names; phones draw them with emoji. */
const STICKER_EMOJI: Record<string, string> = {
  spark: '✨',
  check: '✅',
  heart: '💖',
  star: '⭐',
  users: '👏',
  crown: '👑',
  fire: '🔥',
  gift: '🍫',
  send: '🚀',
  shield: '🏔️',
  diamond: '💎',
};

export function GiftSheet({
  storyId,
  visible,
  onClose,
  onSent,
}: {
  storyId: string;
  visible: boolean;
  onClose: () => void;
  onSent: (coinBalance: number) => void;
}) {
  const { t } = usePrefs();
  const [selected, setSelected] = useState<GiftStickerId>('shabash');
  const [balance, setBalance] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [giftKey, setGiftKey] = useState(newGiftKey);

  const load = useCallback(async () => {
    try {
      const wallet = await api.wallet();
      setBalance(wallet.coinBalance);
    } catch {
      setBalance(null);
    }
  }, []);

  useEffect(() => {
    if (!visible) return;
    setError('');
    setDone(false);
    setGiftKey(newGiftKey());
    void load();
  }, [visible, load]);

  const sticker = GIFT_STICKERS.find((option) => option.id === selected) ?? GIFT_STICKERS[0]!;
  const affordable = balance === null || balance >= sticker.coins;

  async function send() {
    setBusy(true);
    setError('');
    try {
      const result = await api.gift(storyId, { giftId: sticker.id, idempotencyKey: giftKey });
      setBalance(result.wallet.coinBalance);
      setDone(true);
      setGiftKey(newGiftKey());
      onSent(result.wallet.coinBalance);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.title}>{t('supportAuthor')}</Text>
            <Pressable onPress={onClose} hitSlop={12}>
              <Text style={styles.close}>✕</Text>
            </Pressable>
          </View>

          <View style={styles.balanceRow}>
            <Text style={type.caption}>{t('coinBalance')}</Text>
            <Text style={styles.balance}>{balance ?? '—'} ●</Text>
          </View>

          <ScrollView contentContainerStyle={{ paddingBottom: space(3) }}>
            <Text style={styles.section}>{t('chooseSticker')}</Text>
            <View style={styles.grid}>
              {GIFT_STICKERS.map((option) => {
                const active = option.id === selected;
                return (
                  <Pressable
                    key={option.id}
                    onPress={() => setSelected(option.id)}
                    style={[styles.cell, active && styles.cellActive]}
                  >
                    <Text style={styles.emoji}>{STICKER_EMOJI[option.art] ?? '💛'}</Text>
                    <Text numberOfLines={1} style={styles.cellLabel}>
                      {option.label}
                    </Text>
                    <Text style={styles.price}>
                      {option.coins} ● ₹{Math.round((option.coins * ECONOMY.coinValueInPaise) / 100)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <Text style={type.caption}>
              {t('giftLimit', { max: ECONOMY.maxGiftCoins })}
            </Text>
            {error ? <Text style={styles.error}>{error}</Text> : null}
            {done ? <Text style={styles.done}>{t('gifted')}</Text> : null}
          </ScrollView>

          <Pressable
            onPress={() => void send()}
            disabled={busy || !affordable}
            style={[styles.cta, (busy || !affordable) && { opacity: 0.5 }]}
          >
            {busy ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.ctaText}>{affordable ? t('sendSticker') : t('notEnoughCoins')}</Text>
            )}
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.card,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    padding: space(4),
    maxHeight: '88%',
  },
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: space(2) },
  title: { ...type.title, flex: 1 },
  close: { color: colors.inkMuted, fontSize: 16 },
  balanceRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: space(3),
  },
  balance: { color: colors.ink, fontWeight: '700' },
  section: { ...type.title, marginTop: space(3), marginBottom: space(2) },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
  cell: {
    width: '31%',
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    padding: space(2),
    alignItems: 'center',
    gap: 2,
  },
  cellActive: { borderColor: colors.saffron, backgroundColor: 'rgba(240,160,42,0.12)' },
  emoji: { fontSize: 26 },
  cellLabel: { color: colors.ink, fontSize: 10 },
  price: { color: colors.inkMuted, fontSize: 10 },
  error: { color: colors.danger, marginTop: space(2) },
  done: { color: colors.leaf, marginTop: space(2) },
  cta: {
    marginTop: space(3),
    backgroundColor: colors.saffron,
    borderRadius: radius.md,
    paddingVertical: space(3),
    alignItems: 'center',
  },
  ctaText: { color: '#1b1200', fontWeight: '700' },
});

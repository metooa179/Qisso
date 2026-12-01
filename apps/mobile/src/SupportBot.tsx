import { useEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import type { SupportAction } from '@qisso/shared';
import { api, errorMessage } from './api';
import { useAuth } from './auth';
import { usePrefs } from './prefs';
import { MeeraFace } from './ui';
import { colors, radius, space } from './theme';

interface BotMessage {
  id: number;
  from: 'me' | 'bot';
  text: string;
  actions?: SupportAction[];
  suggestions?: string[];
}

/** Meera, the support helper: the same bot the web shows in the corner. */
export function SupportBot({ hidden = false }: { hidden?: boolean }) {
  const router = useRouter();
  const { t, contentLocale } = usePrefs();
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<BotMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const nextId = useRef(1);
  const scrollRef = useRef<ScrollView | null>(null);

  // The saved thread comes back first, exactly as web does it.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void (async () => {
      if (user) {
        try {
          const { turns } = await api.supportHistory(30);
          if (turns.length > 0 && !cancelled) {
            let restored = 1;
            setMessages([
              { id: 0, from: 'bot', text: t('botOpening') },
              ...turns.flatMap((turn): BotMessage[] => [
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
      try {
        const reply = await api.supportChat('hello', contentLocale);
        if (!cancelled) {
          setMessages([
            { id: 0, from: 'bot', text: reply.reply, suggestions: reply.suggestions },
          ]);
        }
      } catch {
        if (!cancelled) setMessages([{ id: 0, from: 'bot', text: t('botOpening') }]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, contentLocale, user, t]);

  async function send(text: string) {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    setDraft('');
    setMessages((current) => [...current, { id: nextId.current++, from: 'me', text: trimmed }]);
    setBusy(true);
    try {
      const reply = await api.supportChat(trimmed, contentLocale);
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

  if (hidden) return null;

  return (
    <>
      {!open ? (
        <Pressable style={styles.fab} onPress={() => setOpen(true)}>
          <MeeraFace size={24} />
          <Text style={styles.fabText}>{t('botName')}</Text>
        </Pressable>
      ) : null}

      <Modal visible={open} animationType="slide" transparent onRequestClose={() => setOpen(false)}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.backdrop}
        >
          <View style={styles.sheet}>
            <View style={styles.sheetHead}>
              <MeeraFace size={30} />
              <Text style={styles.sheetTitle}>{t('botName')}</Text>
              <Pressable onPress={() => setOpen(false)} hitSlop={10}>
                <Text style={styles.close}>✕</Text>
              </Pressable>
            </View>

            <ScrollView
              ref={scrollRef}
              contentContainerStyle={styles.messages}
              onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: true })}
            >
              {messages.map((message) => (
                <View
                  key={message.id}
                  style={[
                    styles.bubbleRow,
                    message.from === 'me' ? styles.bubbleRowMe : styles.bubbleRowBot,
                  ]}
                >
                  <View style={[styles.bubble, message.from === 'me' ? styles.bubbleMe : styles.bubbleBot]}>
                    <Text style={message.from === 'me' ? styles.bubbleMeText : styles.bubbleBotText}>
                      {message.text}
                    </Text>
                    {message.actions?.length ? (
                      <View style={styles.chips}>
                        {message.actions.map((action) => (
                          <Pressable
                            key={action.href}
                            style={styles.actionChip}
                            onPress={() => {
                              if (action.href.startsWith('/')) {
                                setOpen(false);
                                router.push(action.href as never);
                              }
                            }}
                          >
                            <Text style={styles.actionText}>{action.label}</Text>
                          </Pressable>
                        ))}
                      </View>
                    ) : null}
                    {message.suggestions?.length ? (
                      <View style={styles.chips}>
                        {message.suggestions.map((suggestion) => (
                          <Pressable
                            key={suggestion}
                            style={styles.suggestion}
                            onPress={() => void send(suggestion)}
                          >
                            <Text style={styles.suggestionText}>{suggestion}</Text>
                          </Pressable>
                        ))}
                      </View>
                    ) : null}
                  </View>
                </View>
              ))}
            </ScrollView>

            <View style={styles.composer}>
              <TextInput
                value={draft}
                onChangeText={setDraft}
                placeholder={t('botPlaceholder')}
                placeholderTextColor={colors.dim}
                style={styles.input}
                onSubmitEditing={() => void send(draft)}
                returnKeyType="send"
              />
              <Pressable
                onPress={() => void send(draft)}
                disabled={busy}
                style={[styles.send, busy && { opacity: 0.5 }]}
              >
                <Text style={styles.sendText}>{busy ? '…' : '➤'}</Text>
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  fab: {
    position: 'absolute',
    right: space(4),
    bottom: space(20),
    flexDirection: 'row',
    alignItems: 'center',
    gap: space(2),
    backgroundColor: colors.accent,
    paddingHorizontal: space(3),
    paddingVertical: space(2),
    borderRadius: 999,
  },
  fabText: { fontSize: 13, fontWeight: '700', color: colors.accentInk },
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.55)' },
  sheet: {
    maxHeight: '82%',
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.line,
  },
  sheetHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space(2),
    padding: space(3.5),
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  sheetTitle: { flex: 1, fontSize: 15, fontWeight: '700', color: colors.text },
  close: { fontSize: 16, color: colors.muted },
  messages: { padding: space(3.5), gap: space(2.5) },
  bubbleRow: { flexDirection: 'row' },
  bubbleRowMe: { justifyContent: 'flex-end' },
  bubbleRowBot: { justifyContent: 'flex-start' },
  bubble: { maxWidth: '86%', borderRadius: radius.md, paddingHorizontal: space(3), paddingVertical: space(2.5) },
  bubbleMe: { backgroundColor: colors.accent },
  bubbleBot: { backgroundColor: colors.surfaceAlt },
  bubbleMeText: { fontSize: 13, lineHeight: 20, color: colors.accentInk },
  bubbleBotText: { fontSize: 13, lineHeight: 20, color: colors.text },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space(1.5), marginTop: space(2) },
  actionChip: {
    backgroundColor: colors.surface,
    borderRadius: 999,
    paddingHorizontal: space(2.5),
    paddingVertical: space(1),
  },
  actionText: { fontSize: 11, fontWeight: '700', color: colors.accent },
  suggestion: {
    borderWidth: 1,
    borderColor: colors.lineStrong,
    borderRadius: 999,
    paddingHorizontal: space(2.5),
    paddingVertical: space(1),
  },
  suggestionText: { fontSize: 11, color: colors.textSoft },
  composer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space(2),
    padding: space(3),
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  input: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 999,
    paddingHorizontal: space(3.5),
    paddingVertical: space(2),
    color: colors.text,
  },
  send: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accent,
  },
  sendText: { fontSize: 15, color: colors.accentInk },
});

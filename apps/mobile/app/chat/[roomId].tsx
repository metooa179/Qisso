import { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import type { ChatMessageView, ChatRoomView } from '@qisso/shared';
import { api, errorMessage } from '../../src/api';
import { usePrefs } from '../../src/prefs';
import { Button, ErrorNote, Loading, Tick } from '../../src/ui';
import { colors, radius, space, type } from '../../src/theme';

export default function ChatScreen() {
  const { roomId = '' } = useLocalSearchParams<{ roomId: string }>();
  const { t } = usePrefs();
  const [room, setRoom] = useState<ChatRoomView | null>(null);
  const [messages, setMessages] = useState<ChatMessageView[]>([]);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const [nextRoom, nextMessages] = await Promise.all([
        api.chatRoom(roomId),
        api.chatMessages(roomId),
      ]);
      setRoom(nextRoom);
      setMessages(nextMessages);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [roomId]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 8000);
    return () => clearInterval(timer);
  }, [load]);

  async function send() {
    const body = draft.trim();
    if (!body) return;
    setDraft('');
    try {
      const message = await api.sendChatMessage(roomId, body);
      setMessages((current) => [...current, message]);
    } catch (err) {
      setError(errorMessage(err));
      setDraft(body);
    }
  }

  async function remove(messageId: string) {
    try {
      await api.deleteChatMessage(messageId);
      setMessages((current) =>
        current.map((message) =>
          message.id === messageId ? { ...message, deleted: true, body: '' } : message,
        ),
      );
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  if (loading) return <Loading />;
  if (!room) return <ErrorNote message={error || t('chatRoomNotFound')} />;

  return (
    <View style={styles.screen}>
      <View style={styles.head}>
        <Text style={styles.title}>{room.name}</Text>
        <Text style={type.caption}>
          {room.kind === 'SUPERFAN'
            ? t('superfanRoomNeedsMembership')
            : room.kind === 'DIRECT'
              ? t('directChat')
              : t('chatMembersCount', { count: room.memberCount })}
        </Text>
      </View>

      <FlatList
        data={messages}
        keyExtractor={(message) => message.id}
        contentContainerStyle={styles.list}
        ListEmptyComponent={<Text style={styles.empty}>{t('firstMessageHint')}</Text>}
        renderItem={({ item }) => (
          <View style={[styles.bubbleRow, item.mine && { justifyContent: 'flex-end' }]}>
            <View>
              {!item.mine ? (
                <View style={styles.authorRow}>
                  <Text style={type.caption}>{item.author.displayName}</Text>
                  {item.author.verifiedTier ? <Tick tier={item.author.verifiedTier} size={10} /> : null}
                </View>
              ) : null}
              <Pressable
                onLongPress={() => (item.mine && !item.deleted ? void remove(item.id) : undefined)}
                style={[
                  styles.bubble,
                  item.deleted ? styles.deleted : item.mine ? styles.mine : styles.theirs,
                ]}
              >
                <Text style={[styles.bubbleText, item.mine && !item.deleted && { color: '#04191d' }]}>
                  {item.deleted ? t('messageDeleted') : item.body}
                </Text>
              </Pressable>
            </View>
          </View>
        )}
      />

      {error ? <ErrorNote message={error} /> : null}

      <View style={styles.composer}>
        <TextInput
          value={draft}
          onChangeText={setDraft}
          placeholder={t('messageComposePlaceholder')}
          placeholderTextColor={colors.inkMuted}
          style={styles.input}
        />
        <Button label={t('send')} onPress={() => void send()} disabled={!draft.trim()} />
      </View>
      <Text style={[type.caption, styles.footnote]}>
        🔒 {t('chatFootnote')}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.paper, padding: space(4) },
  head: { gap: space(1), paddingBottom: space(3), borderBottomWidth: 1, borderBottomColor: colors.line },
  title: { fontSize: 17, fontWeight: '700', color: colors.ink },
  list: { gap: space(2), paddingVertical: space(3) },
  empty: { textAlign: 'center', color: colors.inkMuted, paddingVertical: space(10), fontSize: 13 },
  bubbleRow: { flexDirection: 'row' },
  authorRow: { flexDirection: 'row', alignItems: 'center', gap: space(1), marginBottom: 2 },
  bubble: { maxWidth: 280, borderRadius: radius.md, paddingHorizontal: space(3), paddingVertical: space(2) },
  mine: { backgroundColor: colors.saffron, borderBottomRightRadius: 4 },
  theirs: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line },
  deleted: { borderWidth: 1, borderColor: colors.line, borderStyle: 'dashed' },
  bubbleText: { color: colors.ink, fontSize: 14, lineHeight: 20 },
  composer: { flexDirection: 'row', alignItems: 'center', gap: space(2), paddingTop: space(2) },
  input: {
    flex: 1,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 999,
    paddingHorizontal: space(3),
    paddingVertical: space(2),
    color: colors.ink,
    fontSize: 14,
  },
  footnote: { textAlign: 'center', marginTop: space(2) },
});

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  FlatList,
  Image,
  Pressable,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { ResizeMode, Video } from 'expo-av';
import type { ChatMessageView, ChatRoomView } from '@qisso/shared';
import { api, errorMessage } from '../../src/api';
import { askReportReason } from '../../src/report';
import { useCall } from '../../src/call';
import { usePrefs } from '../../src/prefs';
import { useRealtime, type RealtimeEvent } from '../../src/realtime';
import { Button, ErrorNote, Loading, Tick } from '../../src/ui';
import { colors, radius, space, type } from '../../src/theme';
import { relativeDate } from '../../src/format';

export default function ChatScreen() {
  const { roomId = '' } = useLocalSearchParams<{ roomId: string }>();
  const { t } = usePrefs();
  const router = useRouter();
  const { on, status, presence, refreshPresence } = useRealtime();
  const { start: startCall, phase, supported: callsSupported } = useCall();
  const [room, setRoom] = useState<ChatRoomView | null>(null);
  const [messages, setMessages] = useState<ChatMessageView[]>([]);
  const [draft, setDraft] = useState('');
  /** userId → name of whoever is typing; each entry clears itself after a pause. */
  const [typingPeers, setTypingPeers] = useState<Record<string, string>>({});
  const [peerReadAt, setPeerReadAt] = useState<string | null>(null);
  const typingSentAt = useRef(0);
  const typingClear = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [showRules, setShowRules] = useState(false);

  const load = useCallback(async () => {
    try {
      const nextRoom = await api.chatRoom(roomId);
      setRoom(nextRoom);
      // A members-only room refuses its messages; the screen shows the door instead.
      setMessages(nextRoom.canRead ? await api.chatMessages(roomId) : []);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [roomId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Live messages over the socket; the timer only covers a dropped connection.
  useEffect(() => {
    const off = on('message.new', (event) => {
      const incoming = event.message as ChatMessageView | undefined;
      if (!incoming || event.roomId !== roomId || incoming.mine) return;
      setMessages((current) =>
        current.some((message) => message.id === incoming.id) ? current : [...current, incoming],
      );
    });
    return off;
  }, [on, roomId]);

  // PRD §41 typing indicator, read receipts and a refetch after a reconnect.
  useEffect(() => {
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    const clearPeer = (userId: string) => {
      setTypingPeers((current) => {
        if (!(userId in current)) return current;
        const next = { ...current };
        delete next[userId];
        return next;
      });
      const timer = timers.get(userId);
      if (timer) clearTimeout(timer);
      timers.delete(userId);
    };

    const offs = [
      on('chat.typing', (event) => {
        if (event.roomId !== roomId || typeof event.userId !== 'string') return;
        const userId = event.userId;
        if (event.typing === false) {
          clearPeer(userId);
          return;
        }
        setTypingPeers((current) => ({
          ...current,
          [userId]: typeof event.name === 'string' ? event.name : '',
        }));
        const existing = timers.get(userId);
        if (existing) clearTimeout(existing);
        timers.set(userId, setTimeout(() => clearPeer(userId), 6_000));
      }),
      on('chat.read', (event) => {
        if (event.roomId === roomId && typeof event.readAt === 'string') setPeerReadAt(event.readAt);
      }),
      on('ready', () => {
        setPeerReadAt(null);
        void load();
      }),
    ];
    return () => {
      offs.forEach((off) => off());
      timers.forEach((timer) => clearTimeout(timer));
    };
  }, [on, roomId, load]);

  // Opening the room, or a message landing while it is open, is what "read" means.
  useEffect(() => {
    if (!room?.isMember) return;
    void api.markRoomRead(roomId).catch(() => undefined);
  }, [room?.isMember, roomId, messages.length]);

  // Moderation and suspension arrive live so a muted member stops typing.
  useEffect(() => {
    const refresh = (event: RealtimeEvent) => {
      if (event.roomId === roomId) void load();
    };
    const offs = [
      on('group.muted', refresh),
      on('group.unmuted', refresh),
      on('group.removed', refresh),
      on('group.role', refresh),
      on('group.suspended', refresh),
      on('group.reinstated', refresh),
    ];
    return () => offs.forEach((off) => off());
  }, [on, roomId, load]);

  useEffect(() => {
    const timer = setInterval(
      () => {
        if (status !== 'online') void load();
      },
      status === 'online' ? 60_000 : 8_000,
    );
    return () => clearInterval(timer);
  }, [load, status]);

  const peerId = room?.peer?.id ?? null;
  useEffect(() => {
    if (peerId) refreshPresence([peerId]);
  }, [peerId, refreshPresence]);

  const isGroup = room?.kind === 'GROUP';
  const muted = Boolean(room?.mutedUntil);
  const suspended = room?.status === 'SUSPENDED';

  /** One frame every four seconds while typing; a pause clears the bubble. */
  function announceTyping(value: string) {
    setDraft(value);
    if (suspended || muted) return;
    const now = Date.now();
    if (value.trim() && now - typingSentAt.current > 4_000) {
      typingSentAt.current = now;
      void api.setTyping(roomId, true).catch(() => undefined);
    }
    if (typingClear.current) clearTimeout(typingClear.current);
    typingClear.current = setTimeout(() => {
      typingSentAt.current = 0;
      void api.setTyping(roomId, false).catch(() => undefined);
    }, 3_000);
  }

  async function send(media?: { url: string; type: 'IMAGE' | 'VIDEO' }) {
    const body = draft.trim();
    if (!body && !media) return;
    if (!media) setDraft('');
    try {
      const message = await api.sendChatMessage(roomId, body, media);
      setMessages((current) => [...current, message]);
    } catch (err) {
      setError(errorMessage(err));
      if (!media) setDraft(body);
    }
  }

  async function attach(kind: 'image' | 'video') {
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes:
        kind === 'image' ? ImagePicker.MediaTypeOptions.Images : ImagePicker.MediaTypeOptions.Videos,
      quality: 0.7,
      base64: true,
    });
    const asset = picked.canceled ? null : picked.assets[0];
    if (!asset?.base64) return;

    setUploading(true);
    setError('');
    try {
      const uploaded = await api.uploadMedia(
        `data:${asset.mimeType ?? (kind === 'image' ? 'image/jpeg' : 'video/mp4')};base64,${asset.base64}`,
      );
      await send({ url: uploaded.url, type: uploaded.kind === 'video' ? 'VIDEO' : 'IMAGE' });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setUploading(false);
    }
  }

  function reportMessage(messageId: string) {
    askReportReason('MESSAGE', t, (reason) => {
      void api
        .reportMessage(messageId, reason)
        .then(() => Alert.alert(t('reportSent')))
        .catch((err) => setError(errorMessage(err)));
    });
  }

  async function remove(messageId: string) {
    try {
      await api.deleteChatMessage(messageId);
      setMessages((current) =>
        current.map((message) =>
          message.id === messageId
            ? { ...message, deleted: true, body: '', mediaUrl: null, mediaType: null }
            : message,
        ),
      );
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function shareInvite() {
    try {
      const invite = await api.roomInvite(roomId);
      await Share.share({
        message: `${room?.name ?? ''} — ${invite.url}`,
      });
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function join() {
    try {
      const joined = await api.joinChatRoom(roomId);
      setRoom(joined);
      setMessages(await api.chatMessages(roomId));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  if (loading) return <Loading />;
  if (!room) return <ErrorNote message={error || t('chatRoomNotFound')} />;

  return (
    <View style={styles.screen}>
      <View style={styles.head}>
        <View style={styles.headRow}>
          {room.avatarUrl ? (
            <Image source={{ uri: room.avatarUrl }} style={styles.headAvatar} />
          ) : null}
          <View style={{ flex: 1 }}>
            <Text style={styles.title} numberOfLines={1}>
              {room.name}
            </Text>
            <Text style={type.caption}>
              {room.kind === 'SUPERFAN'
                ? t('superfanRoomNeedsMembership')
                : room.kind === 'DIRECT'
                  ? presence[peerId ?? '']
                    ? `● ${t('online')}`
                    : t('directChat')
                  : t('chatMembersCount', { count: room.memberCount })}
            </Text>
          </View>
          {isGroup && room.isMember ? (
            <Pressable
              onPress={() => router.push({ pathname: '/group/[roomId]', params: { roomId: room.id } })}
              style={styles.callButton}
              accessibilityLabel={t('groupOpenMembers')}
            >
              <Text style={styles.callIcon}>👥</Text>
            </Pressable>
          ) : null}
          {isGroup && room.isMember ? (
            <Pressable
              onPress={() => void shareInvite()}
              style={styles.callButton}
              accessibilityLabel={t('groupInviteLink')}
            >
              <Text style={styles.callIcon}>🔗</Text>
            </Pressable>
          ) : null}
          {room.kind === 'DIRECT' && peerId && callsSupported && phase === 'idle' ? (
            <View style={styles.callButtons}>
              <Pressable
                onPress={() => void startCall(peerId, 'AUDIO', room.id)}
                style={styles.callButton}
                accessibilityLabel={t('callAudio')}
              >
                <Text style={styles.callIcon}>📞</Text>
              </Pressable>
              <Pressable
                onPress={() => void startCall(peerId, 'VIDEO', room.id)}
                style={styles.callButton}
                accessibilityLabel={t('callVideo')}
              >
                <Text style={styles.callIcon}>🎥</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
        {status !== 'online' ? <Text style={styles.offline}>{t('realtimeOffline')}</Text> : null}
        {suspended ? <Text style={styles.banner}>{t('groupSuspendedBanner')}</Text> : null}
        {muted && !suspended ? (
          <Text style={styles.bannerWarm}>
            {t('groupMutedUntil', { when: relativeDate(room.mutedUntil) })}
          </Text>
        ) : null}
        {room.rules && room.canRead ? (
          <Pressable onPress={() => setShowRules((open) => !open)}>
            <Text style={styles.rulesToggle}>
              {showRules ? '▾ ' : '▸ '}
              {t('groupRules')}
            </Text>
            {showRules ? <Text style={styles.rulesBody}>{room.rules}</Text> : null}
          </Pressable>
        ) : null}
      </View>

      {!room.canRead && isGroup ? (
        <View style={styles.joinCard}>
          <Text style={styles.joinTitle}>{room.name}</Text>
          {room.description ? <Text style={type.caption}>{room.description}</Text> : null}
          <Text style={styles.rulesBody}>{room.rules ?? t('groupRulesEmpty')}</Text>
          <Text style={[type.caption, { marginTop: space(2) }]}>{t('groupRulesAgree')}</Text>
          <Text style={[type.caption, { marginTop: space(2) }]}>{t('groupInviteOnly')}</Text>
        </View>
      ) : !room.canRead ? (
        <View style={styles.joinCard}>
          <Text style={styles.joinTitle}>{t('superfanLockedTitle')}</Text>
          <Text style={type.caption}>{t('superfanLockedHint')}</Text>
        </View>
      ) : (
        <FlatList
          data={messages}
          keyExtractor={(message) => message.id}
          contentContainerStyle={styles.list}
          ListEmptyComponent={<Text style={styles.empty}>{t('firstMessageHint')}</Text>}
          renderItem={({ item }) => (
            <View style={[styles.bubbleRow, item.mine && { justifyContent: 'flex-end' }]}>
              <View style={{ maxWidth: '82%' }}>
                {!item.mine ? (
                  <View style={styles.authorRow}>
                    <Text style={type.caption}>{item.author.displayName}</Text>
                    {item.author.verifiedTier ? <Tick tier={item.author.verifiedTier} size={10} /> : null}
                  </View>
                ) : null}
                <Pressable
                  onLongPress={() => {
                    if (item.deleted) return;
                    if (item.mine || room.isAdmin) {
                      Alert.alert(t('messageActions'), item.body || t('messageMedia'), [
                        { text: t('cancel'), style: 'cancel' },
                        {
                          text: t('deleteMessageAria'),
                          style: 'destructive',
                          onPress: () => void remove(item.id),
                        },
                        ...(item.mine
                          ? []
                          : [{ text: t('reportTitle'), onPress: () => reportMessage(item.id) }]),
                      ]);
                      return;
                    }
                    reportMessage(item.id);
                  }}
                  style={[
                    styles.bubble,
                    item.deleted ? styles.deleted : item.mine ? styles.mine : styles.theirs,
                    item.mediaUrl && { padding: 3 },
                  ]}
                >
                  {item.deleted ? (
                    <Text style={styles.bubbleText}>{t('messageDeleted')}</Text>
                  ) : (
                    <>
                      {item.mediaUrl && item.mediaType === 'IMAGE' ? (
                        <Image source={{ uri: item.mediaUrl }} style={styles.media} resizeMode="cover" />
                      ) : null}
                      {item.mediaUrl && item.mediaType === 'VIDEO' ? (
                        <Video
                          source={{ uri: item.mediaUrl }}
                          style={styles.media}
                          useNativeControls
                          resizeMode={ResizeMode.COVER}
                        />
                      ) : null}
                      {item.body ? (
                        <Text style={[styles.bubbleText, item.mine && { color: '#04191d' }]}>
                          {item.body}
                        </Text>
                      ) : null}
                    </>
                  )}
                </Pressable>
                {item.mine && !item.deleted ? (
                  <Text style={styles.receipt}>
                    {peerReadAt && peerReadAt >= item.createdAt ? '✓✓' : '✓'}
                  </Text>
                ) : null}
              </View>
            </View>
          )}
        />
      )}

      {error ? <ErrorNote message={error} /> : null}

      {room.isMember ? (
        <View style={styles.composer}>
          {!suspended && !muted ? (
            <>
              <Pressable
                onPress={() => void attach('image')}
                disabled={uploading}
                style={styles.attach}
                accessibilityLabel={t('groupMediaAction')}
              >
                <Text style={styles.attachIcon}>{uploading ? '…' : '📷'}</Text>
              </Pressable>
              <Pressable
                onPress={() => void attach('video')}
                disabled={uploading}
                style={styles.attach}
                accessibilityLabel={t('groupMediaAction')}
              >
                <Text style={styles.attachIcon}>🎬</Text>
              </Pressable>
            </>
          ) : null}
          <TextInput
            value={draft}
            onChangeText={announceTyping}
            placeholder={
              suspended
                ? t('groupSuspended')
                : muted
                  ? t('groupMuted')
                  : t('messageComposePlaceholder')
            }
            placeholderTextColor={colors.inkMuted}
            editable={!suspended && !muted}
            style={styles.input}
          />
          <Button
            label={t('send')}
            onPress={() => void send()}
            disabled={!draft.trim() || suspended || muted}
          />
        </View>
      ) : isGroup ? (
        <Button label={t('groupJoin')} onPress={() => void join()} />
      ) : null}
      {Object.keys(typingPeers).length > 0 ? (
        <Text style={[type.caption, styles.footnote]}>{t('typingIndicator')}</Text>
      ) : null}
      <Text style={[type.caption, styles.footnote]}>🔒 {t('chatFootnote')}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  receipt: { fontSize: 10, textAlign: 'right', marginTop: 2, color: '#8a8f98' },
  screen: { flex: 1, backgroundColor: colors.paper, padding: space(4) },
  head: { gap: space(1), paddingBottom: space(3), borderBottomWidth: 1, borderBottomColor: colors.line },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: space(2) },
  headAvatar: { width: 36, height: 36, borderRadius: 18 },
  callButtons: { flexDirection: 'row', gap: space(2) },
  callButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
  },
  callIcon: { fontSize: 16 },
  offline: { color: colors.coral, fontSize: 11 },
  banner: { color: colors.coral, fontSize: 11, marginTop: space(1) },
  bannerWarm: { color: colors.ink, fontSize: 11, marginTop: space(1) },
  rulesToggle: { color: colors.accent, fontSize: 12, fontWeight: '600', marginTop: space(1) },
  rulesBody: { color: colors.ink, fontSize: 12, lineHeight: 18, marginTop: space(1) },
  title: { fontSize: 17, fontWeight: '700', color: colors.ink },
  list: { gap: space(2), paddingVertical: space(3) },
  empty: { textAlign: 'center', color: colors.inkMuted, paddingVertical: space(10), fontSize: 13 },
  bubbleRow: { flexDirection: 'row' },
  authorRow: { flexDirection: 'row', alignItems: 'center', gap: space(1), marginBottom: 2 },
  bubble: { borderRadius: radius.md, paddingHorizontal: space(3), paddingVertical: space(2) },
  mine: { backgroundColor: colors.saffron, borderBottomRightRadius: 4 },
  theirs: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line },
  deleted: { borderWidth: 1, borderColor: colors.line, borderStyle: 'dashed' },
  bubbleText: { color: colors.ink, fontSize: 14, lineHeight: 20 },
  media: { width: 220, height: 165, borderRadius: radius.sm },
  joinCard: {
    marginTop: space(4),
    padding: space(4),
    borderRadius: radius.md,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    gap: space(1),
  },
  joinTitle: { fontSize: 15, fontWeight: '700', color: colors.ink },
  composer: { flexDirection: 'row', alignItems: 'center', gap: space(2), paddingTop: space(2) },
  attach: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
  },
  attachIcon: { fontSize: 15 },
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

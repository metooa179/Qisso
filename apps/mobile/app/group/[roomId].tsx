import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Image,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import type { ChatContactView, ChatRoomMemberView, ChatRoomView } from '@qisso/shared';
import { api, errorMessage } from '../../src/api';
import { askReportReason } from '../../src/report';
import { useAuth } from '../../src/auth';
import { usePrefs } from '../../src/prefs';
import { Avatar, Button, ErrorNote, Loading } from '../../src/ui';
import { colors, radius, space, type } from '../../src/theme';

const MUTE_CHOICES = [
  { minutes: 60, key: 'groupMuteHour' as const },
  { minutes: 1_440, key: 'groupMuteDay' as const },
  { minutes: 10_080, key: 'groupMuteWeek' as const },
];

/** Everything the owner and admins do in one place: roster, invites, rules, report. */
export default function GroupScreen() {
  const { roomId = '' } = useLocalSearchParams<{ roomId: string }>();
  const { t } = usePrefs();
  const { user } = useAuth();
  const router = useRouter();
  const [room, setRoom] = useState<ChatRoomView | null>(null);
  const [members, setMembers] = useState<ChatRoomMemberView[]>([]);
  const [contacts, setContacts] = useState<ChatContactView[]>([]);
  const [query, setQuery] = useState('');
  const [invite, setInvite] = useState<{ code: string; url: string; enabled: boolean } | null>(null);
  const [rules, setRules] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const nextRoom = await api.chatRoom(roomId);
      setRoom(nextRoom);
      setRules(nextRoom.rules ?? '');
      if (nextRoom.isMember) {
        setMembers(await api.roomMembers(roomId));
      }
      if (nextRoom.isAdmin) {
        setInvite(await api.roomInvite(roomId));
        setContacts(await api.chatContacts('', roomId));
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [roomId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(work: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await work();
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function search(value: string) {
    setQuery(value);
    try {
      setContacts(await api.chatContacts(value, roomId));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function shareInvite() {
    if (!invite) return;
    await Share.share({ message: `${room?.name ?? ''} — ${invite.url}` });
  }

  async function saveRules() {
    await act(async () => {
      setRoom(await api.updateRoom(roomId, { rules: rules.trim() || null }));
      setNotice(t('save'));
    });
  }

  function confirmRemove(member: ChatRoomMemberView) {
    Alert.alert(t('groupRemoveMember'), member.displayName, [
      { text: t('cancel'), style: 'cancel' },
      {
        text: t('groupRemoveMember'),
        style: 'destructive',
        onPress: () => void act(() => api.removeRoomMember(roomId, member.id)),
      },
    ]);
  }

  function reportGroup() {
    askReportReason('GROUP', t, (reason) => {
      void act(async () => {
        await api.reportRoom(roomId, { reason });
        setNotice(t('groupReportSent'));
      });
    });
  }

  async function leaveGroup() {
    await act(async () => {
      await api.leaveChatRoom(roomId);
      router.back();
    });
  }

  if (loading) return <Loading />;
  if (!room) return <ErrorNote message={error || t('chatRoomNotFound')} />;

  const canModerate = room.isAdmin;

  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <View style={styles.head}>
        {room.avatarUrl ? (
          <Image source={{ uri: room.avatarUrl }} style={styles.avatar} />
        ) : (
          <Avatar name={room.name} size={52} />
        )}
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>{room.name}</Text>
          <Text style={type.caption}>{t('chatMembersCount', { count: room.memberCount })}</Text>
        </View>
      </View>

      {room.description ? <Text style={styles.body}>{room.description}</Text> : null}
      {room.status === 'SUSPENDED' ? (
        <Text style={styles.suspended}>
          {t('groupSuspendedBanner')}
          {room.suspendedReason ? ` · ${room.suspendedReason}` : ''}
        </Text>
      ) : null}
      {error ? <ErrorNote message={error} /> : null}
      {notice ? <Text style={styles.notice}>{notice}</Text> : null}

      {canModerate && invite ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t('groupInviteLink')}</Text>
          <Text selectable style={styles.code}>
            {invite.url}
          </Text>
          <View style={styles.row}>
            <Button label={t('groupInviteCopy')} onPress={() => void shareInvite()} />
            {room.isOwner ? (
              <Button
                label={t('groupInviteRotate')}
                variant="ghost"
                onPress={() => void act(async () => setInvite(await api.rotateRoomInvite(roomId)))}
              />
            ) : null}
          </View>
          {room.isOwner ? (
            <Button
              label={room.inviteEnabled ? t('groupInviteOff') : t('groupInviteOn')}
              variant="ghost"
              onPress={() =>
                void act(async () => {
                  setRoom(await api.updateRoom(roomId, { inviteEnabled: !room.inviteEnabled }));
                })
              }
            />
          ) : null}
          <Text style={[type.caption, { marginTop: space(2) }]}>{t('groupInviteHint')}</Text>
        </View>
      ) : null}

      <View style={styles.card}>
        <Text style={styles.cardTitle}>{t('groupMembers')}</Text>
        {members.map((member) => (
          <View key={member.id} style={styles.memberRow}>
            <Avatar name={member.displayName} size={30} />
            <View style={{ flex: 1 }}>
              <Text style={styles.memberName}>{member.displayName}</Text>
              <Text style={type.caption}>
                {member.role === 'OWNER'
                  ? t('groupRoleOwner')
                  : member.role === 'ADMIN'
                    ? t('groupRoleAdmin')
                    : t('groupRoleMember')}
                {member.mutedUntil ? ` · ${t('groupMuted')}` : ''}
              </Text>
            </View>
            {canModerate && member.role !== 'OWNER' && member.id !== user?.id ? (
              <View style={styles.memberActions}>
                {room.isOwner ? (
                  <Pressable
                    disabled={busy}
                    onPress={() =>
                      void act(() =>
                        api.setRoomMemberRole(
                          roomId,
                          member.id,
                          member.role === 'ADMIN' ? 'MEMBER' : 'ADMIN',
                        ),
                      )
                    }
                  >
                    <Text style={styles.action}>
                      {member.role === 'ADMIN' ? t('groupRemoveAdmin') : t('groupMakeAdmin')}
                    </Text>
                  </Pressable>
                ) : null}
                {member.mutedUntil ? (
                  <Pressable
                    disabled={busy}
                    onPress={() => void act(() => api.unmuteRoomMember(roomId, member.id))}
                  >
                    <Text style={styles.action}>{t('groupUnmute')}</Text>
                  </Pressable>
                ) : (
                  MUTE_CHOICES.map((choice) => (
                    <Pressable
                      key={choice.minutes}
                      disabled={busy || (member.role === 'ADMIN' && !room.isOwner)}
                      onPress={() =>
                        void act(() => api.muteRoomMember(roomId, member.id, choice.minutes))
                      }
                    >
                      <Text style={styles.action}>
                        {t('groupMute')} {t(choice.key)}
                      </Text>
                    </Pressable>
                  ))
                )}
                <Pressable
                  disabled={busy || (member.role === 'ADMIN' && !room.isOwner)}
                  onPress={() => confirmRemove(member)}
                >
                  <Text style={[styles.action, { color: colors.coral }]}>
                    {t('groupRemoveMember')}
                  </Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        ))}
      </View>

      {canModerate ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t('groupAddMember')}</Text>
          <TextInput
            value={query}
            onChangeText={(value) => void search(value)}
            placeholder={t('groupSearchPeople')}
            placeholderTextColor={colors.inkMuted}
            style={styles.input}
          />
          <Text style={[type.caption, { marginTop: space(1) }]}>{t('groupContactsHint')}</Text>
          {contacts.map((contact) => (
            <View key={contact.id} style={styles.memberRow}>
              <Avatar name={contact.displayName} size={26} />
              <Text style={[styles.memberName, { flex: 1 }]}>{contact.displayName}</Text>
              <Pressable
                disabled={busy}
                onPress={() => void act(() => api.addRoomMember(roomId, contact.id))}
              >
                <Text style={styles.action}>{t('groupAddAction')}</Text>
              </Pressable>
            </View>
          ))}
          {contacts.length === 0 ? (
            <Text style={type.caption}>{t('groupNoContacts')}</Text>
          ) : null}
        </View>
      ) : null}

      {canModerate ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t('groupRules')}</Text>
          <TextInput
            value={rules}
            onChangeText={setRules}
            placeholder={t('groupRulesPlaceholder')}
            placeholderTextColor={colors.inkMuted}
            multiline
            style={[styles.input, { minHeight: 90, textAlignVertical: 'top' }]}
          />
          <Button label={t('save')} onPress={() => void saveRules()} disabled={busy} />
        </View>
      ) : (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t('groupRules')}</Text>
          <Text style={styles.body}>{room.rules ?? t('groupRulesEmpty')}</Text>
        </View>
      )}

      {!room.isOwner ? (
        <View style={styles.row}>
          <Button label={t('groupLeave')} variant="ghost" onPress={() => void leaveGroup()} />
          <Button label={t('groupReport')} variant="ghost" onPress={() => void reportGroup()} />
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: space(4), gap: space(3), backgroundColor: colors.paper, flexGrow: 1 },
  head: { flexDirection: 'row', alignItems: 'center', gap: space(3) },
  avatar: { width: 52, height: 52, borderRadius: 26 },
  title: { fontSize: 18, fontWeight: '700', color: colors.ink },
  body: { fontSize: 13, lineHeight: 19, color: colors.ink },
  suspended: { fontSize: 12, color: colors.coral },
  notice: { fontSize: 12, color: colors.accent },
  card: {
    padding: space(3),
    gap: space(2),
    borderRadius: radius.md,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
  },
  cardTitle: { fontSize: 13, fontWeight: '700', color: colors.ink },
  code: { fontSize: 12, color: colors.inkMuted },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
  memberRow: { flexDirection: 'row', alignItems: 'center', gap: space(2) },
  memberName: { fontSize: 13, color: colors.ink, fontWeight: '600' },
  memberActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space(2),
    maxWidth: 190,
    justifyContent: 'flex-end',
  },
  action: { fontSize: 11, color: colors.accent, fontWeight: '600' },
  input: {
    backgroundColor: colors.paper,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.sm,
    paddingHorizontal: space(3),
    paddingVertical: space(2),
    color: colors.ink,
    fontSize: 13,
  },
});

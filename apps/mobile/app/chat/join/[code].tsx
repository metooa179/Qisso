import { useCallback, useEffect, useState } from 'react';
import { Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import type { ChatInviteView } from '@qisso/shared';
import { api, errorMessage } from '../../../src/api';
import { usePrefs } from '../../../src/prefs';
import { Avatar, Button, ErrorNote, Loading } from '../../../src/ui';
import { colors, radius, space, type } from '../../../src/theme';

/** What an invite link opens: the group, its rules, then the join button. */
export default function GroupJoinScreen() {
  const { code = '' } = useLocalSearchParams<{ code: string }>();
  const { t } = usePrefs();
  const router = useRouter();
  const [invite, setInvite] = useState<ChatInviteView | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setInvite(await api.chatInvite(code));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [code]);

  useEffect(() => {
    void load();
  }, [load]);

  async function join() {
    setBusy(true);
    try {
      const room = await api.joinChatInvite(code);
      router.replace({ pathname: '/chat/[roomId]', params: { roomId: room.id } });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <Loading />;
  if (!invite) {
    return (
      <View style={styles.screen}>
        <Text style={styles.title}>{t('groupJoinInvalid')}</Text>
        {error ? <ErrorNote message={error} /> : null}
      </View>
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <View style={styles.head}>
        {invite.avatarUrl ? (
          <Image source={{ uri: invite.avatarUrl }} style={styles.avatar} />
        ) : (
          <Avatar name={invite.name} size={52} />
        )}
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>{invite.name}</Text>
          <Text style={type.caption}>
            {t('chatMembersCount', { count: invite.memberCount })} · {t('groupRoleOwner')}:{' '}
            {invite.ownerName}
          </Text>
        </View>
      </View>

      {invite.description ? <Text style={styles.body}>{invite.description}</Text> : null}

      <View style={styles.card}>
        <Text style={styles.cardTitle}>{t('groupRules')}</Text>
        <Text style={styles.body}>{invite.rules ?? t('groupRulesEmpty')}</Text>
        <Text style={type.caption}>{t('groupRulesAgree')}</Text>
      </View>

      {invite.status === 'SUSPENDED' ? (
        <Text style={styles.suspended}>{t('groupSuspended')}</Text>
      ) : null}
      {error ? <ErrorNote message={error} /> : null}

      {invite.joined ? (
        <Button
          label={t('groupOpenMembers')}
          onPress={() =>
            router.replace({ pathname: '/chat/[roomId]', params: { roomId: invite.roomId } })
          }
        />
      ) : (
        <Button
          label={t('groupJoin')}
          onPress={() => void join()}
          disabled={busy || invite.status === 'SUSPENDED'}
        />
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: space(4), gap: space(3), backgroundColor: colors.paper, flexGrow: 1 },
  head: { flexDirection: 'row', alignItems: 'center', gap: space(3) },
  avatar: { width: 52, height: 52, borderRadius: 26 },
  title: { fontSize: 18, fontWeight: '700', color: colors.ink },
  body: { fontSize: 13, lineHeight: 19, color: colors.ink },
  card: {
    padding: space(3),
    gap: space(2),
    borderRadius: radius.md,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
  },
  cardTitle: { fontSize: 13, fontWeight: '700', color: colors.ink },
  suspended: { fontSize: 12, color: colors.coral },
});

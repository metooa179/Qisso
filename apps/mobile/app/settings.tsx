import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SYSTEM_LANGUAGES, type Locale, type BlockedUserView, type FollowRequestView } from '@qisso/shared';
import { api, errorMessage } from '../src/api';
import { useAuth } from '../src/auth';
import { useContentLanguages } from '../src/languages';
import { usePrefs } from '../src/prefs';
import { BackBar, Page, useUnreadCount } from '../src/shell';
import { Button, Chip, ErrorNote } from '../src/ui';
import { colors, radius, space, type } from '../src/theme';

/** Interface language and the rachana language live here; nothing else is per-account. */
export default function SettingsScreen() {
  const { t, locale, setLocale, contentLocale, setContentLocale } = usePrefs();
  const contentLanguages = useContentLanguages();
  const unread = useUnreadCount();
  const router = useRouter();
  const { user, refresh, signOutEverywhere, deactivate } = useAuth();
  const [password, setPassword] = useState('');
  const [askPassword, setAskPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [requests, setRequests] = useState<FollowRequestView[]>([]);
  const [blocked, setBlocked] = useState<BlockedUserView[]>([]);

  const loadSocial = useCallback(async () => {
    // Both lists belong to the signed-in owner only; a failure leaves them empty.
    const [asked, banned] = await Promise.all([
      api.followRequests().catch(() => ({ items: [] as FollowRequestView[] })),
      api.blockedUsers().catch(() => ({ items: [] as BlockedUserView[] })),
    ]);
    setRequests(asked.items);
    setBlocked(banned.items);
  }, []);

  useEffect(() => {
    if (user) void loadSocial();
  }, [user, loadSocial]);

  async function pauseAccount() {
    setBusy(true);
    setError('');
    try {
      await deactivate(password);
      router.replace('/login');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Page unread={unread} scroll={false}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <BackBar title={t('settings')} />
      <Pressable onPress={() => router.push('/notification-settings')} style={styles.row}>
        <Text style={{ color: colors.saffron, fontSize: 13, fontWeight: '600' }}>
          {t('notifPrefsTitle')}
        </Text>
      </Pressable>
      <Text style={type.title}>{t('language')}</Text>
      <View style={styles.row}>
        {SYSTEM_LANGUAGES.map((language) => (
          <Chip
            key={language.code}
            label={language.label}
            active={locale === language.code}
            onPress={() => setLocale(language.code as Locale)}
          />
        ))}
      </View>
      <Text style={type.caption}>{t('languageHint')}</Text>

      <Text style={[type.title, { marginTop: space(4) }]}>{t('contentLanguage')}</Text>
      <View style={styles.row}>
        {contentLanguages.map((language) => (
          <Chip
            key={language.code}
            label={language.label}
            active={contentLocale === language.code}
            onPress={() => setContentLocale(language.code)}
          />
        ))}
      </View>
      <Text style={type.caption}>{t('contentLanguageHint')}</Text>

      {user ? (
        <>
          <Text style={[type.title, { marginTop: space(4) }]}>{t('profileVisibility')}</Text>
          <View style={styles.row}>
            <Chip
              label={t('visibilityPublic')}
              active={(user.profileVisibility ?? 'PUBLIC') === 'PUBLIC'}
              onPress={async () => {
                await api.updateProfile({ profileVisibility: 'PUBLIC' }).catch(() => undefined);
                await refresh();
              }}
            />
            <Chip
              label={t('visibilityPrivate')}
              active={(user.profileVisibility ?? 'PUBLIC') === 'PRIVATE'}
              onPress={async () => {
                await api.updateProfile({ profileVisibility: 'PRIVATE' }).catch(() => undefined);
                await refresh();
              }}
            />
          </View>
          <Text style={type.caption}>
            {(user.profileVisibility ?? 'PUBLIC') === 'PRIVATE'
              ? t('visibilityPrivateHint')
              : t('visibilityPublicHint')}
          </Text>
          <Button label={t('editProfile')} variant="ghost" onPress={() => router.push('/edit-profile')} />

          {requests.length > 0 ? (
            <>
              <Text style={[type.title, { marginTop: space(4) }]}>{t('followRequests')}</Text>
              <Text style={type.caption}>{t('followRequestsHint')}</Text>
              {requests.map((person) => (
                <View key={person.id} style={styles.personRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={type.body}>{person.displayName}</Text>
                    {person.username ? (
                      <Text style={type.caption}>@{person.username}</Text>
                    ) : null}
                  </View>
                  <Chip
                    label={t('accept')}
                    onPress={() => {
                      void api
                        .respondFollowRequest(person.id, 'ACCEPT')
                        .then(loadSocial)
                        .catch((err) => setError(errorMessage(err)));
                    }}
                  />
                  <Chip
                    label={t('decline')}
                    onPress={() => {
                      void api
                        .respondFollowRequest(person.id, 'DECLINE')
                        .then(loadSocial)
                        .catch((err) => setError(errorMessage(err)));
                    }}
                  />
                </View>
              ))}
            </>
          ) : null}

          <Text style={[type.title, { marginTop: space(4) }]}>{t('blockedUsers')}</Text>
          <Text style={type.caption}>{t('blockedUsersHint')}</Text>
          {blocked.length === 0 ? <Text style={type.caption}>{t('noBlockedUsers')}</Text> : null}
          {blocked.map((person) => (
            <View key={person.id} style={styles.personRow}>
              <View style={{ flex: 1 }}>
                <Text style={type.body}>{person.displayName}</Text>
                {person.username ? <Text style={type.caption}>@{person.username}</Text> : null}
              </View>
              <Chip
                label={t('unblock')}
                onPress={() => {
                  void api
                    .unblockUser(person.id)
                    .then(loadSocial)
                    .catch((err) => setError(errorMessage(err)));
                }}
              />
            </View>
          ))}

          <Text style={[type.title, { marginTop: space(4) }]}>{t('devicesTitle')}</Text>
          <Text style={type.caption}>{t('devicesHint')}</Text>
          <Button
            label={t('signOutEverywhere')}
            variant="ghost"
            onPress={async () => {
              await signOutEverywhere();
              router.replace('/login');
            }}
          />

          <Text style={[type.title, { marginTop: space(4) }]}>{t('deactivateAccount')}</Text>
          <Text style={type.caption}>{t('deactivateHint')}</Text>
          {askPassword ? (
            <View style={{ gap: space(2) }}>
              <TextInput
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                placeholder={t('passwordRequired')}
                placeholderTextColor={colors.inkMuted}
                style={styles.input}
              />
              <ErrorNote message={error} />
              <Button
                label={t('deactivateConfirm')}
                variant="danger"
                busy={busy}
                disabled={password.length < 8}
                onPress={() => void pauseAccount()}
              />
              <Pressable onPress={() => setAskPassword(false)}>
                <Text style={styles.cancel}>{t('cancel')}</Text>
              </Pressable>
            </View>
          ) : (
            <Button label={t('deactivateAccount')} variant="quiet" onPress={() => setAskPassword(true)} />
          )}
        </>
      ) : null}
    </ScrollView>
    </Page>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.paper },
  content: { padding: space(4), gap: space(2), paddingBottom: space(10) },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
  input: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingHorizontal: space(3),
    paddingVertical: space(3),
    backgroundColor: colors.surface,
    color: colors.text,
  },
  cancel: { color: colors.muted, textAlign: 'center', fontSize: 13 },
  personRow: { flexDirection: 'row', alignItems: 'center', gap: space(2), paddingVertical: space(1.5) },
});

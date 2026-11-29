import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { PROFILE_COUNTRIES, USERNAME_PATTERN, countryLabel } from '@qisso/shared';
import { api, errorMessage } from '../src/api';
import { useAuth } from '../src/auth';
import { usePrefs } from '../src/prefs';
import { BackBar, Page, useUnreadCount } from '../src/shell';
import { Button, Chip, ErrorNote, Field } from '../src/ui';
import { colors, space, type } from '../src/theme';

const USERNAME_RE = new RegExp(`^${USERNAME_PATTERN}$`);

/** Everything the PRD asks a profile to carry, in one form. */
export default function EditProfileScreen() {
  const router = useRouter();
  const unread = useUnreadCount();
  const { user, refresh } = useAuth();
  const { t, locale } = usePrefs();

  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [username, setUsername] = useState(user?.username ?? '');
  const [bio, setBio] = useState(user?.bio ?? '');
  const [country, setCountry] = useState(user?.country ?? '');
  const [visibility, setVisibility] = useState<'PUBLIC' | 'PRIVATE'>(
    user?.profileVisibility ?? 'PUBLIC',
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handle = username.trim().toLowerCase();
  const handleInvalid = handle.length > 0 && !USERNAME_RE.test(handle);

  async function save() {
    if (busy) return;
    if (handleInvalid) {
      setError(t('usernameHint'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api.updateProfile({
        displayName: displayName.trim() || undefined,
        username: handle || null,
        bio: bio.trim() || null,
        country: country || null,
        profileVisibility: visibility,
      });
      await refresh();
      router.back();
    } catch (err) {
      // A taken handle comes back as its own code, so the message can be exact.
      setError(
        (err as { code?: string }).code === 'username_taken' ? t('usernameTaken') : errorMessage(err),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Page unread={unread} scroll={false}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <BackBar title={t('editProfile')} />

        <Field
          label={t('displayName')}
          value={displayName}
          maxLength={60}
          onChangeText={setDisplayName}
        />
        <Field
          label={t('username')}
          value={username}
          placeholder="meera.writes"
          autoCapitalize="none"
          maxLength={24}
          hint={t('usernameHint')}
          onChangeText={(next) => setUsername(next.toLowerCase())}
        />
        <Field
          label={t('bio')}
          value={bio}
          multiline
          maxLength={280}
          placeholder={t('bioHint')}
          onChangeText={setBio}
        />

        <Text style={type.title}>{t('country')}</Text>
        <View style={styles.row}>
          {PROFILE_COUNTRIES.map((option) => (
            <Chip
              key={option.code}
              label={countryLabel(option.code, locale)}
              active={country === option.code}
              onPress={() => setCountry(country === option.code ? '' : option.code)}
            />
          ))}
        </View>

        <Text style={type.title}>{t('profileVisibility')}</Text>
        <View style={styles.row}>
          <Chip
            label={t('visibilityPublic')}
            active={visibility === 'PUBLIC'}
            onPress={() => setVisibility('PUBLIC')}
          />
          <Chip
            label={t('visibilityPrivate')}
            active={visibility === 'PRIVATE'}
            onPress={() => setVisibility('PRIVATE')}
          />
        </View>
        <Text style={type.caption}>
          {visibility === 'PRIVATE' ? t('visibilityPrivateHint') : t('visibilityPublicHint')}
        </Text>

        <ErrorNote message={error} />
        <Button
          label={t('save')}
          busy={busy}
          disabled={handleInvalid}
          onPress={() => void save()}
        />
        <Pressable onPress={() => router.back()}>
          <Text style={styles.cancel}>{t('cancel')}</Text>
        </Pressable>
      </ScrollView>
    </Page>
  );
}

const styles = StyleSheet.create({
  content: { padding: space(4), gap: space(3), paddingBottom: space(10) },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
  cancel: { color: colors.muted, textAlign: 'center', fontSize: 13 },
});

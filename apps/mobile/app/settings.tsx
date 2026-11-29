import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SYSTEM_LANGUAGES, type Locale } from '@qisso/shared';
import { errorMessage } from '../src/api';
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
  const { user, signOutEverywhere, deactivate } = useAuth();
  const [password, setPassword] = useState('');
  const [askPassword, setAskPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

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
});

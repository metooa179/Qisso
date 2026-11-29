import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SYSTEM_LANGUAGES, type Locale } from '@qisso/shared';
import { useContentLanguages } from '../src/languages';
import { usePrefs } from '../src/prefs';
import { BackBar, Page, useUnreadCount } from '../src/shell';
import { Chip } from '../src/ui';
import { colors, space, type } from '../src/theme';

/** Interface language and the rachana language live here; nothing else is per-account. */
export default function SettingsScreen() {
  const { t, locale, setLocale, contentLocale, setContentLocale } = usePrefs();
  const contentLanguages = useContentLanguages();
  const unread = useUnreadCount();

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
    </ScrollView>
    </Page>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.paper },
  content: { padding: space(4), gap: space(2), paddingBottom: space(10) },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
});

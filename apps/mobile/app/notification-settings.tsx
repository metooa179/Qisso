import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import {
  NOTIFICATION_CATEGORIES,
  notificationCategoryLabel,
  type NotificationCategory,
  type NotificationPreferenceView,
} from '@qisso/shared';
import { api, errorMessage } from '../src/api';
import { usePrefs } from '../src/prefs';
import { BackBar, Page, useUnreadCount } from '../src/shell';
import { ErrorNote, Loading } from '../src/ui';
import { colors, radius, space, type } from '../src/theme';

export default function NotificationSettingsScreen() {
  const { t, locale } = usePrefs();
  const unread = useUnreadCount();
  const [prefs, setPrefs] = useState<NotificationPreferenceView | null>(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    void api
      .notificationPreferences()
      .then(setPrefs)
      .catch((err: unknown) => setError(errorMessage(err)));
  }, []);

  async function save(input: Parameters<typeof api.updateNotificationPreferences>[0]) {
    try {
      setPrefs(await api.updateNotificationPreferences(input));
      setSaved(true);
      setError('');
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  function toggle(category: NotificationCategory, channel: 'inApp' | 'push') {
    if (!prefs) return;
    const row = prefs.categories[category];
    void save({ categories: { [category]: { ...row, [channel]: !row[channel] } } });
  }

  if (!prefs) return <Loading />;

  return (
    <Page unread={unread} scroll={false}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <BackBar title={t('notifPrefsTitle')} />
        <Text style={type.caption}>{t('notifPrefsHint')}</Text>
        {error ? <ErrorNote message={error} /> : null}
        {saved ? <Text style={styles.saved}>{t('notifPrefsSaved')}</Text> : null}

        <View style={styles.card}>
          <Row
            title={t('notifPrefsPushMaster')}
            hint={t('notifPrefsPushMasterHint')}
            value={prefs.pushEnabled}
            onChange={(value) => void save({ pushEnabled: value })}
          />
          <Row
            title={t('notifPrefsEmail')}
            hint={t('notifPrefsEmailHint')}
            value={prefs.emailEnabled}
            onChange={(value) => void save({ emailEnabled: value })}
          />
        </View>

        <View style={styles.header}>
          <Text style={styles.headerCell} />
          <Text style={styles.headerCell}>{t('notifPrefsInApp')}</Text>
          <Text style={styles.headerCell}>{t('notifPrefsPush')}</Text>
        </View>

        <View style={styles.card}>
          {NOTIFICATION_CATEGORIES.map((category) => {
            const row = prefs.categories[category];
            return (
              <View key={category} style={styles.categoryRow}>
                <Text style={styles.categoryLabel}>{notificationCategoryLabel(locale, category)}</Text>
                <Switch
                  value={row.inApp}
                  onValueChange={() => toggle(category, 'inApp')}
                  trackColor={{ true: colors.saffron }}
                />
                <Switch
                  value={row.push}
                  disabled={!prefs.pushEnabled}
                  onValueChange={() => toggle(category, 'push')}
                  trackColor={{ true: colors.saffron }}
                />
              </View>
            );
          })}
        </View>
      </ScrollView>
    </Page>
  );
}

function Row({
  title,
  hint,
  value,
  onChange,
}: {
  title: string;
  hint: string;
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <View style={styles.masterRow}>
      <View style={{ flex: 1 }}>
        <Text style={styles.masterTitle}>{title}</Text>
        <Text style={type.caption}>{hint}</Text>
      </View>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: colors.saffron }} />
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: space(4), gap: space(2) },
  saved: { color: colors.leaf, fontSize: 12 },
  card: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.sm,
    overflow: 'hidden',
  },
  masterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space(3),
    padding: space(3),
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  masterTitle: { color: colors.ink, fontSize: 13, fontWeight: '600' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space(3),
    gap: space(2),
  },
  headerCell: { flex: 1, color: colors.inkSoft, fontSize: 11, textAlign: 'center' },
  categoryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space(2),
    paddingHorizontal: space(3),
    paddingVertical: space(2),
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  categoryLabel: { flex: 1, color: colors.ink, fontSize: 13 },
});

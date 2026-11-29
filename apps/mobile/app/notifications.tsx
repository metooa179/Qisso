import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { notificationBody, notificationTitle, type NotificationView } from '@qisso/shared';
import { api, errorMessage } from '../src/api';
import { BackBar, Page } from '../src/shell';
import { usePrefs } from '../src/prefs';
import { Empty, ErrorNote, Loading } from '../src/ui';
import { colors, radius, space, type } from '../src/theme';

const ICONS: Record<string, string> = {
  POST_LIKE: '❤️',
  POST_COMMENT: '💬',
  FOLLOW: '➕',
  MESSAGE: '✉️',
  MEMBERSHIP: '💎',
  SYSTEM: '🔔',
};

export default function NotificationsScreen() {
  const router = useRouter();
  const { t, locale } = usePrefs();
  const [items, setItems] = useState<NotificationView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    void api
      .notifications()
      .then(setItems)
      .catch((err: unknown) => setError(errorMessage(err)))
      .finally(() => setLoading(false));
  }, []);

  async function open(item: NotificationView) {
    if (!item.readAt) {
      await api.markNotificationRead(item.id).catch(() => undefined);
      setItems((current) =>
        current.map((row) => (row.id === item.id ? { ...row, readAt: new Date().toISOString() } : row)),
      );
    }
    if (item.href === '/membership') router.push('/membership');
    else if (item.href === '/feed') router.push('/feed');
  }

  if (loading) return <Loading />;

  const unread = items.filter((item) => !item.readAt).length;

  return (
    <Page unread={unread} scroll={false}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <BackBar title={t('notificationsTitle')} />
      {unread > 0 ? (
        <Pressable
          onPress={async () => {
            await api.markAllNotificationsRead().catch(() => undefined);
            setItems((current) =>
              current.map((item) => ({ ...item, readAt: item.readAt ?? new Date().toISOString() })),
            );
          }}
        >
          <Text style={styles.markAll}>
            {t('markAllRead')} ({unread})
          </Text>
        </Pressable>
      ) : null}

      {error ? <ErrorNote message={error} /> : null}

      {items.length === 0 ? (
        <Empty title={t('notificationsEmpty')} hint={t('notificationsEmptyHint')} />
      ) : (
        items.map((item) => (
          <Pressable key={item.id} onPress={() => void open(item)} style={styles.row}>
            <Text style={styles.icon}>{ICONS[item.type] ?? '🔔'}</Text>
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, !item.readAt && { color: colors.ink }]}>{notificationTitle(locale, item)}</Text>
              {notificationBody(locale, item) ? (
                <Text style={type.caption} numberOfLines={1}>
                  {notificationBody(locale, item)}
                </Text>
              ) : null}
            </View>
            {!item.readAt ? <View style={styles.dot} /> : null}
          </Pressable>
        ))
      )}
    </ScrollView>
    </Page>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.paper },
  content: { padding: space(4), gap: space(2) },
  markAll: { color: colors.saffron, fontSize: 13, fontWeight: '600', textAlign: 'right' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space(3),
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.sm,
    padding: space(3),
  },
  icon: { fontSize: 18 },
  title: { color: colors.inkSoft, fontSize: 13, fontWeight: '600' },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.danger },
});

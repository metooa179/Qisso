import { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { Link, useFocusEffect, useRouter } from 'expo-router';
import { api, errorMessage } from '../src/api';
import { useAuth } from '../src/auth';
import { usePrefs } from '../src/prefs';
import { relativeDate } from '../src/format';
import { Button, Empty, ErrorNote, Loading } from '../src/ui';
import { colors, radius, space, type } from '../src/theme';

type LibraryItem = Awaited<ReturnType<typeof api.library>>[number];

export default function LibraryScreen() {
  const { user, loading: authLoading } = useAuth();
  const { t } = usePrefs();
  const router = useRouter();
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!user) {
      setLoading(false);
      return;
    }
    try {
      setItems(await api.library());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [user]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  useEffect(() => {
    if (!authLoading && !user) setLoading(false);
  }, [authLoading, user]);

  if (loading || authLoading) return <Loading />;

  if (!user) {
    return (
      <View style={styles.center}>
        <Empty title={t('librarySignInTitle')} hint={t('librarySignInHint')} />
        <Button label={t('signIn')} onPress={() => router.push('/login')} />
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        ListHeaderComponent={error ? <ErrorNote message={error} /> : null}
        ListEmptyComponent={
          <Empty title={t('libraryEmptyTitle')} hint={t('libraryEmptyHint')} />
        }
        renderItem={({ item }) => (
          <Link
            href={{
              pathname: '/read/[storyId]/[index]',
              params: { storyId: item.id, index: String(item.lastChapter.index) },
            }}
            asChild
          >
            <Pressable style={styles.row}>
              <View style={{ flex: 1, gap: space(1) }}>
                <Text style={styles.title}>{item.title}</Text>
                <Text style={type.caption}>
                  {item.lastChapter.title} · {relativeDate(item.lastReadAt)}
                </Text>
              </View>
              <Text style={styles.resume}>{t('resumeCta')}</Text>
            </Pressable>
          </Link>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.paper },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.paper },
  list: { padding: space(4), gap: space(2) },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space(3),
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    padding: space(3),
  },
  title: { fontSize: 15, fontWeight: '600', color: colors.ink },
  resume: { fontSize: 12, color: colors.saffron, fontWeight: '600' },
});

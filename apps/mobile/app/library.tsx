import { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { Link, useFocusEffect, useRouter } from 'expo-router';
import { api, errorMessage } from '../src/api';
import { Page, useUnreadCount } from '../src/shell';
import { useAuth } from '../src/auth';
import { usePrefs } from '../src/prefs';
import { relativeDate } from '../src/format';
import { Button, Cover, Empty, ErrorNote, Loading } from '../src/ui';
import { AdBanner } from '../src/ads';
import { useAdRules } from '../src/adConfig';
import { colors, radius, serif, space, type } from '../src/theme';

type LibraryItem = Awaited<ReturnType<typeof api.library>>[number];
type SavedStory = Awaited<ReturnType<typeof api.savedStories>>[number];

export default function LibraryScreen() {
  const { user, loading: authLoading } = useAuth();
  const { t } = usePrefs();
  const listAdEvery = useAdRules('explore').everyN;
  const unread = useUnreadCount();
  const router = useRouter();
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [saved, setSaved] = useState<SavedStory[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!user) {
      setLoading(false);
      return;
    }
    try {
      const [progress, shelf] = await Promise.all([api.library(), api.savedStories()]);
      setItems(progress);
      setSaved(shelf);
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
    <Page unread={unread}>
      <View style={styles.head}>
        <Text style={styles.eyebrow}>{t('yourShelf')}</Text>
        <Text style={styles.headTitle}>{t('myLibrary')}</Text>
      </View>
      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        ListHeaderComponent={
          <View style={{ gap: space(3) }}>
            {error ? <ErrorNote message={error} /> : null}
            {saved.length > 0 ? (
              <View style={{ gap: space(2) }}>
                <Text style={styles.sectionTitle}>{t('savedStories')}</Text>
                <View style={styles.savedRow}>
                  {saved.map((story) => (
                    <Link
                      key={story.id}
                      href={{ pathname: '/story/[slug]', params: { slug: story.slug } }}
                      asChild
                    >
                      <Pressable style={styles.savedCard}>
                        <Cover story={story} width={64} radius={radius.sm} />
                        <Text style={styles.savedTitle} numberOfLines={2}>
                          {story.title}
                        </Text>
                      </Pressable>
                    </Link>
                  ))}
                </View>
              </View>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          <Empty title={t('libraryEmptyTitle')} hint={t('libraryEmptyHint')} />
        }
        renderItem={({ item, index }) => (
          <View style={{ gap: space(2) }}>
            <Link
              href={{
                pathname: '/read/[storyId]/[index]',
                params: { storyId: item.id, index: String(item.lastChapter.index) },
              }}
              asChild
            >
              <Pressable style={styles.row}>
                <Cover story={item} width={48} radius={radius.sm} title={false} />
                <View style={{ flex: 1, flexBasis: 0, gap: 2 }}>
                  <Text style={styles.title} numberOfLines={1}>
                    {item.title}
                  </Text>
                  <Text style={type.caption} numberOfLines={1}>
                    {t('chapter')} {item.lastChapter.index} · {item.lastChapter.title}
                  </Text>
                  <Text style={styles.readMeta}>
                    {t('readBadge')} · {relativeDate(item.lastReadAt)}
                  </Text>
                </View>
                <Text style={styles.resume} numberOfLines={1}>
                  {t('continueReading')}
                </Text>
              </Pressable>
            </Link>
            {(index + 1) % listAdEvery === 0 ? <AdBanner placement="explore" /> : null}
          </View>
        )}
      />
    </Page>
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
  head: { paddingHorizontal: space(4), paddingTop: space(4) },
  sectionTitle: { fontFamily: serif, fontSize: 16, fontWeight: '700', color: colors.text },
  savedRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
  savedCard: { width: 84, gap: space(1) },
  savedTitle: { fontSize: 11, fontWeight: '600', color: colors.text },
  eyebrow: { fontSize: 10, fontWeight: '700', letterSpacing: 1.8, color: colors.accent, textTransform: 'uppercase' },
  headTitle: { fontFamily: serif, fontSize: 24, fontWeight: '700', color: colors.text, marginTop: space(1) },
  title: { fontSize: 15, fontWeight: '600', color: colors.text },
  readMeta: { fontSize: 11, color: colors.dim },
  resume: {
    flexShrink: 0,
    maxWidth: '46%',
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSoft,
    borderWidth: 1,
    borderColor: colors.lineStrong,
    borderRadius: radius.md,
    paddingHorizontal: space(3),
    paddingVertical: space(2),
  },
});

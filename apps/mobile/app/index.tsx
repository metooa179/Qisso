import { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Link, useRouter, type Href } from 'expo-router';
import { LANGUAGES, type StorySummary } from '@qisso/shared';
import { api, errorMessage } from '../src/api';
import { useAuth } from '../src/auth';
import { usePrefs } from '../src/prefs';
import { categoryLabel, compactNumber, languageLabel } from '../src/format';
import { Chip, Empty, ErrorNote, Loading } from '../src/ui';
import { colors, radius, space, type } from '../src/theme';

export default function DiscoverScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const { t } = usePrefs();
  const [stories, setStories] = useState<StorySummary[]>([]);
  const [language, setLanguage] = useState<string | undefined>();
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const page = await api.discover({ language, q: search.trim() || undefined, limit: 20 });
      setStories(page.items);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [language, search]);

  useEffect(() => {
    setLoading(true);
    const timer = setTimeout(() => void load(), search ? 300 : 0);
    return () => clearTimeout(timer);
  }, [load, search]);

  if (loading) return <Loading />;

  return (
    <View style={styles.screen}>
      <FlatList
        data={stories}
        keyExtractor={(story) => story.id}
        contentContainerStyle={styles.list}
        refreshControl={<RefreshControl refreshing={false} onRefresh={load} tintColor={colors.saffron} />}
        ListHeaderComponent={
          <View style={{ gap: space(3) }}>
            <View style={styles.heroRow}>
              <Text style={styles.hero}>{t('heroLine')}</Text>
              <Pressable onPress={() => router.push('/settings')} hitSlop={8}>
                <Text style={styles.actionText}>🌐 {t('language')}</Text>
              </Pressable>
            </View>
            <TextInput
              value={search}
              onChangeText={setSearch}
              placeholder={t('searchPlaceholder')}
              placeholderTextColor={colors.inkMuted}
              style={styles.search}
            />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space(2) }}>
              <Chip label={t('allLanguages')} active={!language} onPress={() => setLanguage(undefined)} />
              {LANGUAGES.map((item) => (
                <Chip
                  key={item.code}
                  label={item.label}
                  active={language === item.code}
                  onPress={() => setLanguage(language === item.code ? undefined : item.code)}
                />
              ))}
            </ScrollView>
            {user ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space(2) }}>
                {([
                  { href: '/write', label: t('write') },
                  { href: '/feed', label: t('updates') },
                  { href: '/library', label: t('library') },
                  { href: '/coins', label: t('coins') },
                  { href: '/wallet', label: t('earnings') },
                ] satisfies { href: Href; label: string }[]).map((action) => (
                  <Pressable key={action.href} onPress={() => router.push(action.href)} style={styles.action}>
                    <Text style={styles.actionText}>{action.label}</Text>
                  </Pressable>
                ))}
              </ScrollView>
            ) : null}
            {error ? <ErrorNote message={error} /> : null}
            {user ? null : (
              <Pressable onPress={() => router.push('/login')} style={styles.banner}>
                <Text style={styles.bannerText}>{t('signInCoinsBanner')}</Text>
              </Pressable>
            )}
          </View>
        }
        ListEmptyComponent={<Empty title={t('noStoriesFound')} hint={t('noStoriesFoundHint')} />}
        renderItem={({ item }) => (
          <Link href={{ pathname: '/story/[slug]', params: { slug: item.slug } }} asChild>
            <Pressable style={styles.card}>
              <View style={styles.cover}>
                <Text style={styles.coverLetter}>{item.title.trim().slice(0, 1)}</Text>
                <Text style={styles.coverLang}>{languageLabel(item.language)}</Text>
              </View>
              <View style={{ flex: 1, gap: space(1) }}>
                <Text style={styles.title} numberOfLines={2}>
                  {item.title}
                </Text>
                <Text style={type.caption} numberOfLines={2}>
                  {item.description}
                </Text>
                <Text style={styles.meta}>
                  {item.author.displayName} · {categoryLabel(item.category)} · {t('chaptersCount', { n: item.chapterCount })}
                </Text>
                <Text style={styles.meta}>
                  ♥ {compactNumber(item.likeCount)} · 👁 {compactNumber(item.readCount)}
                </Text>
              </View>
            </Pressable>
          </Link>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.paper },
  list: { padding: space(4), gap: space(3) },
  hero: { fontSize: 24, fontWeight: '700', color: colors.ink, lineHeight: 32 },
  search: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.sm,
    paddingHorizontal: space(3),
    paddingVertical: space(2.5),
    fontSize: 14,
    color: colors.ink,
  },
  banner: {
    backgroundColor: colors.saffronSoft,
    borderRadius: radius.sm,
    padding: space(3),
  },
  heroRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space(3) },
  bannerText: { color: '#92400e', fontSize: 13, fontWeight: '500' },
  action: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.lg,
    paddingHorizontal: space(3),
    paddingVertical: space(2),
  },
  actionText: { color: colors.ink, fontSize: 13, fontWeight: '600' },
  card: {
    flexDirection: 'row',
    gap: space(3),
    backgroundColor: colors.card,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    padding: space(3),
  },
  cover: {
    width: 68,
    height: 92,
    borderRadius: radius.sm,
    backgroundColor: '#3f6b4a',
    alignItems: 'center',
    justifyContent: 'center',
  },
  coverLetter: { color: 'rgba(255,255,255,0.85)', fontSize: 30, fontWeight: '700' },
  coverLang: { position: 'absolute', bottom: 4, color: 'rgba(255,255,255,0.8)', fontSize: 9 },
  title: { fontSize: 16, fontWeight: '700', color: colors.ink },
  meta: { fontSize: 11, color: colors.inkMuted },
});

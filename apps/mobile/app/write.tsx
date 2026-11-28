import { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { CATEGORIES, DEFAULT_LOCALE, LANGUAGES, type StorySummary } from '@qisso/shared';
import { api, errorMessage } from '../src/api';
import { useAuth } from '../src/auth';
import { usePrefs } from '../src/prefs';
import { categoryLabel, relativeDate } from '../src/format';
import { Button, Card, Chip, Empty, ErrorNote, Loading } from '../src/ui';
import { colors, radius, space, type } from '../src/theme';

export default function WriteScreen() {
  const { user, loading: authLoading } = useAuth();
  const { t } = usePrefs();
  const router = useRouter();
  const [stories, setStories] = useState<StorySummary[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<{ title: string; description: string; language: string; category: string }>({
    title: '',
    description: '',
    language: DEFAULT_LOCALE,
    category: 'drama',
  });
  const [chapterFor, setChapterFor] = useState<string | null>(null);
  const [chapter, setChapter] = useState({ title: '', body: '', coinPrice: '0' });

  const load = useCallback(async () => {
    if (!user) return;
    try {
      setStories(await api.myStories());
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [user]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  useEffect(() => {
    if (!authLoading && !user) setError('');
  }, [authLoading, user]);

  if (authLoading) return <Loading />;

  if (!user) {
    return (
      <View style={styles.center}>
        <Empty title={t('writeSignInTitle')} hint={t('writeSignInHint')} />
        <Button label={t('signIn')} onPress={() => router.push('/login')} />
      </View>
    );
  }

  async function createStory() {
    setBusy(true);
    try {
      await api.createStory({ ...form });
      setForm({ title: '', description: '', language: DEFAULT_LOCALE, category: 'drama' });
      setCreating(false);
      await load();
      Alert.alert(t('storyCreated'), t('storyCreatedHint'));
    } catch (err) {
      Alert.alert(t('storyNotCreated'), errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function addChapter(storyId: string) {
    setBusy(true);
    try {
      await api.createChapter(storyId, {
        title: chapter.title,
        body: chapter.body,
        coinPrice: Number(chapter.coinPrice) || 0,
      });
      setChapter({ title: '', body: '', coinPrice: '0' });
      setChapterFor(null);
      Alert.alert(t('chapterAdded'), t('chapterAddedHint'));
    } catch (err) {
      Alert.alert(t('chapterNotAdded'), errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      {error ? <ErrorNote message={error} /> : null}

      <View style={styles.header}>
        <Text style={styles.heading}>{t('yourStories')}</Text>
        <Button label={creating ? t('cancel') : `+ ${t('newStory')}`} variant="accent" onPress={() => setCreating(!creating)} />
      </View>

      {creating && (
        <Card style={{ gap: space(2) }}>
          <TextInput
            value={form.title}
            onChangeText={(title) => setForm({ ...form, title })}
            placeholder={t('storyTitlePlaceholder')}
            placeholderTextColor={colors.inkMuted}
            style={styles.input}
          />
          <TextInput
            value={form.description}
            onChangeText={(description) => setForm({ ...form, description })}
            placeholder={t('storyDescriptionPlaceholder')}
            placeholderTextColor={colors.inkMuted}
            multiline
            style={[styles.input, { minHeight: 80, textAlignVertical: 'top' }]}
          />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space(2) }}>
            {LANGUAGES.map((language) => (
              <Chip
                key={language.code}
                label={language.label}
                active={form.language === language.code}
                onPress={() => setForm({ ...form, language: language.code })}
              />
            ))}
          </ScrollView>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space(2) }}>
            {CATEGORIES.map((category) => (
              <Chip
                key={category.slug}
                label={categoryLabel(category.slug)}
                active={form.category === category.slug}
                onPress={() => setForm({ ...form, category: category.slug })}
              />
            ))}
          </ScrollView>
          <Button
            label={t('createStory')}
            onPress={createStory}
            busy={busy}
            disabled={form.title.trim().length < 2 || form.description.trim().length < 10}
          />
        </Card>
      )}

      {stories.length === 0 && !creating ? (
        <Empty title={t('myStoriesEmptyTitle')} hint={t('myStoriesEmptyHint')} />
      ) : (
        stories.map((story) => (
          <Card key={story.id} style={{ gap: space(2) }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space(2) }}>
              <View style={{ flex: 1 }}>
                <Text style={styles.storyTitle}>{story.title}</Text>
                <Text style={type.caption}>
                  {categoryLabel(story.category)} · {t('chaptersCount', { n: story.chapterCount })} ·{' '}
                  {relativeDate(story.publishedAt ?? story.updatedAt)}
                </Text>
              </View>
              <Text style={[styles.badge, story.status === 'PUBLISHED' ? styles.badgeLive : styles.badgeDraft]}>
                {story.status === 'PUBLISHED' ? t('live') : t('draft')}
              </Text>
            </View>

            {chapterFor === story.id ? (
              <View style={{ gap: space(2) }}>
                <TextInput
                  value={chapter.title}
                  onChangeText={(title) => setChapter({ ...chapter, title })}
                  placeholder={t('chapterTitlePlaceholder')}
                  placeholderTextColor={colors.inkMuted}
                  style={styles.input}
                />
                <TextInput
                  value={chapter.body}
                  onChangeText={(body) => setChapter({ ...chapter, body })}
                  placeholder={t('chapterBodyPlaceholder')}
                  placeholderTextColor={colors.inkMuted}
                  multiline
                  style={[styles.input, { minHeight: 110, textAlignVertical: 'top' }]}
                />
                <TextInput
                  value={chapter.coinPrice}
                  onChangeText={(coinPrice) => setChapter({ ...chapter, coinPrice })}
                  placeholder={t('coinPricePlaceholder')}
                  placeholderTextColor={colors.inkMuted}
                  keyboardType="number-pad"
                  style={styles.input}
                />
                <Button
                  label={t('addChapter')}
                  onPress={() => addChapter(story.id)}
                  busy={busy}
                  disabled={chapter.title.trim().length < 1 || chapter.body.trim().length < 20}
                />
              </View>
            ) : (
              <Pressable onPress={() => setChapterFor(story.id)}>
                <Text style={styles.link}>+ {t('addChapter')}</Text>
              </Pressable>
            )}
          </Card>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.paper },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.paper },
  content: { padding: space(4), gap: space(3), paddingBottom: space(10) },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  heading: { fontSize: 20, fontWeight: '700', color: colors.ink },
  input: {
    backgroundColor: colors.paper,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.sm,
    paddingHorizontal: space(3),
    paddingVertical: space(2.5),
    fontSize: 14,
    color: colors.ink,
  },
  storyTitle: { fontSize: 16, fontWeight: '600', color: colors.ink },
  badge: { fontSize: 10, fontWeight: '700', paddingHorizontal: space(2), paddingVertical: 2, borderRadius: 999, overflow: 'hidden', height: 20 },
  badgeLive: { backgroundColor: '#e3f2e8', color: colors.leaf },
  badgeDraft: { backgroundColor: '#efe9e0', color: colors.inkMuted },
  link: { color: colors.saffron, fontSize: 13, fontWeight: '600' },
});

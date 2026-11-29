import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import {
  MAX_CATEGORIES_PER_STORY,
  isStoryReadable,
  storyStatusLabel,
  type EarningsSummary,
  type StoryAdSettings,
  type StorySummary,
  type WriterAdEarnings,
} from '@qisso/shared';
import { api, errorMessage } from '../src/api';
import { Page, useUnreadCount } from '../src/shell';
import { useAuth } from '../src/auth';
import { useShelves } from '../src/categories';
import { useContentLanguages } from '../src/languages';
import { usePrefs } from '../src/prefs';
import { categoryLabel, coinRupees, relativeDate } from '../src/format';
import { Button, Card, Chip, Empty, ErrorNote, Loading } from '../src/ui';
import { colors, radius, serif, space, type } from '../src/theme';

export default function WriteScreen() {
  const { user, loading: authLoading } = useAuth();
  const { t, locale, contentLocale } = usePrefs();
  const contentLanguages = useContentLanguages();
  const shelves = useShelves();
  const unread = useUnreadCount();
  const router = useRouter();
  const [stories, setStories] = useState<StorySummary[]>([]);
  const [earnings, setEarnings] = useState<EarningsSummary | null>(null);
  const [adEarnings, setAdEarnings] = useState<WriterAdEarnings | null>(null);
  const [adsFor, setAdsFor] = useState<string | null>(null);
  const [storyAds, setStoryAds] = useState<StoryAdSettings | null>(null);
  const [adBusy, setAdBusy] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<{
    title: string;
    description: string;
    language: string;
    categories: string[];
  }>({
    title: '',
    description: '',
    language: contentLocale,
    categories: [],
  });
  const [chapterFor, setChapterFor] = useState<string | null>(null);
  const [chapter, setChapter] = useState({ title: '', body: '', coinPrice: '0' });

  async function openAds(storyId: string) {
    if (adsFor === storyId) {
      setAdsFor(null);
      return;
    }
    setAdsFor(storyId);
    setStoryAds(null);
    try {
      setStoryAds(await api.storyAdSettings(storyId));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function saveAds(storyId: string, input: { adsEnabled?: boolean; rewardedAdsEnabled?: boolean }) {
    setAdBusy(true);
    try {
      const next = await api.updateStoryAds(storyId, input);
      setStoryAds((current) => (current ? { ...current, ...next } : current));
    } catch (err) {
      Alert.alert(t('error'), errorMessage(err));
    } finally {
      setAdBusy(false);
    }
  }

  const load = useCallback(async () => {
    if (!user) return;
    try {
      setStories(await api.myStories());
      setEarnings(await api.earnings().catch(() => null));
      setAdEarnings(await api.adEarnings().catch(() => null));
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

  function toggleCategory(slug: string) {
    setForm((current) => ({
      ...current,
      categories: current.categories.includes(slug)
        ? current.categories.filter((item) => item !== slug)
        : current.categories.length < MAX_CATEGORIES_PER_STORY
          ? [...current.categories, slug]
          : current.categories,
    }));
  }

  async function createStory() {
    if (form.categories.length === 0 || form.categories.length > MAX_CATEGORIES_PER_STORY) {
      Alert.alert(t('pickCategories'));
      return;
    }
    setBusy(true);
    try {
      await api.createStory({ ...form });
      setForm({ title: '', description: '', language: contentLocale, categories: [] });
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
    <Page unread={unread} scroll={false}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      {error ? <ErrorNote message={error} /> : null}

      <View style={styles.header}>
        <View style={{ flex: 1, gap: space(1) }}>
          <Text style={styles.eyebrow}>{t('writerDesk')}</Text>
          <Text style={styles.heading}>{t('writerStories')}</Text>
        </View>
        <Button label={creating ? t('cancel') : `+ ${t('newStory')}`} variant="accent" onPress={() => setCreating(!creating)} />
      </View>

      <View style={styles.stats}>
        {[
          { label: t('storiesStat'), value: String(stories.length) },
          {
            label: t('published'),
            value: String(stories.filter((story) => isStoryReadable(story.status)).length),
          },
          { label: t('totalEarningsLabel'), value: coinRupees(earnings?.totalAuthorCoins ?? 0) },
          { label: t('withdrawableLabel'), value: coinRupees(earnings?.availableCoins ?? 0) },
          {
            label: t('adEarnings'),
            value: `₹${Math.round((adEarnings?.writerRevenuePaise ?? 0) / 100)}`,
          },
        ].map((stat) => (
          <View key={stat.label} style={styles.stat}>
            <Text style={styles.statLabel} numberOfLines={1}>
              {stat.label}
            </Text>
            <Text style={styles.statValue}>{stat.value}</Text>
          </View>
        ))}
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
            {contentLanguages.map((language) => (
              <Chip
                key={language.code}
                label={language.label}
                active={form.language === language.code}
                onPress={() => setForm({ ...form, language: language.code })}
              />
            ))}
          </ScrollView>
          <Text style={type.caption}>{t('categoriesPickHint')}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space(2) }}>
            {shelves.map((category) => {
              const index = form.categories.indexOf(category.slug);
              const active = index >= 0;
              return (
                <Chip
                  key={category.slug}
                  label={`${active ? `${index + 1}. ` : ''}${categoryLabel(category.slug)}`}
                  active={active}
                  disabled={!active && form.categories.length >= MAX_CATEGORIES_PER_STORY}
                  onPress={() => toggleCategory(category.slug)}
                />
              );
            })}
          </View>
          <Text style={type.caption}>{t('pickedCount', { n: form.categories.length })}</Text>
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
                  {story.categories.map(categoryLabel).join(' · ')} ·{' '}
                  {t('chaptersCount', { n: story.chapterCount })} ·{' '}
                  {relativeDate(story.publishedAt ?? story.updatedAt)}
                </Text>
              </View>
              <Text
                style={[styles.badge, isStoryReadable(story.status) ? styles.badgeLive : styles.badgeDraft]}
              >
                {storyStatusLabel(locale, story.status)}
              </Text>
            </View>

            <View style={styles.rowActions}>
              {isStoryReadable(story.status) ? (
                <Pressable
                  onPress={() =>
                    router.push({ pathname: '/story/[slug]', params: { slug: story.slug } })
                  }
                  style={styles.rowAction}
                >
                  <Text style={styles.rowActionText}>{t('viewAction')}</Text>
                </Pressable>
              ) : null}
              <Pressable
                onPress={() => setChapterFor(chapterFor === story.id ? null : story.id)}
                style={styles.rowAction}
              >
                <Text style={styles.rowActionText}>+ {t('addChapter')}</Text>
              </Pressable>
              <Pressable onPress={() => void openAds(story.id)} style={styles.rowAction}>
                <Text style={styles.rowActionText}>{t('adWriterControls')}</Text>
              </Pressable>
            </View>

            {adsFor === story.id ? (
              <View style={{ gap: space(2) }}>
                {storyAds ? (
                  <>
                    <View style={styles.adRow}>
                      <Text style={styles.adLabel}>{t('adStoryAds')}</Text>
                      <Switch
                        value={storyAds.adsEnabled}
                        disabled={adBusy}
                        onValueChange={(next) => void saveAds(story.id, { adsEnabled: next })}
                      />
                    </View>
                    <View style={styles.adRow}>
                      <Text style={styles.adLabel}>{t('adRewardedUnlock')}</Text>
                      <Switch
                        value={storyAds.rewardedAdsEnabled}
                        disabled={adBusy || !storyAds.adsEnabled}
                        onValueChange={(next) =>
                          void saveAds(story.id, { rewardedAdsEnabled: next })
                        }
                      />
                    </View>
                    <Text style={type.caption}>{t('adStoryAdsHint')}</Text>
                  </>
                ) : (
                  <Loading />
                )}
              </View>
            ) : null}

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
            ) : null}
          </Card>
        ))
      )}
    </ScrollView>
    </Page>
  );
}

const styles = StyleSheet.create({
  adRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space(2),
  },
  adLabel: { fontSize: 13, color: colors.text, flex: 1 },
  eyebrow: {
    fontSize: 10,
    letterSpacing: 1.2,
    textTransform: 'uppercase',
    color: colors.accent,
    fontWeight: '700',
  },
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
  stat: {
    flexBasis: '47%',
    flexGrow: 1,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    backgroundColor: colors.card,
    padding: space(3),
    gap: space(1),
  },
  statLabel: { fontSize: 9, letterSpacing: 0.8, textTransform: 'uppercase', color: colors.dim },
  statValue: { fontFamily: serif, fontSize: 20, fontWeight: '700', color: colors.text },
  rowActions: { flexDirection: 'row', gap: space(2) },
  rowAction: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.pill,
    paddingHorizontal: space(3),
    paddingVertical: space(1.5),
  },
  rowActionText: { fontSize: 11, color: colors.textSoft },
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

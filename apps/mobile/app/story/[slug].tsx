import { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Link, useLocalSearchParams } from 'expo-router';
import type { StoryDetail, StorySummary } from '@qisso/shared';
import { api, errorMessage } from '../../src/api';
import { useAuth } from '../../src/auth';
import { usePrefs } from '../../src/prefs';
import { categoryLabel, compactNumber, languageLabel } from '../../src/format';
import { GiftSheet } from '../../src/GiftSheet';
import { Button, Card, ErrorNote, Loading } from '../../src/ui';
import { colors, radius, space, type } from '../../src/theme';

export default function StoryScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const { user } = useAuth();
  const { t } = usePrefs();
  const [story, setStory] = useState<StoryDetail | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [giftOpen, setGiftOpen] = useState(false);
  const [suggestions, setSuggestions] = useState<StorySummary[]>([]);
  const [review, setReview] = useState('');
  const [starred, setStarred] = useState(0);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      setStory(await api.getStory(String(slug)));
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [slug]);

  useEffect(() => {
    void api
      .similarStories(String(slug))
      .then(setSuggestions)
      .catch(() => setSuggestions([]));
  }, [slug]);

  useEffect(() => {
    void load();
  }, [load]);

  if (error) return <ErrorNote message={error} />;
  if (!story) return <Loading />;

  const startIndex = story.chapters.find((chapter) => chapter.isUnlocked)?.index ?? 1;
  const isOtherUser = Boolean(user && story.author.id !== user.id);

  async function rate(stars: number) {
    setStarred(stars);
    try {
      await api.rateStory(story!.id, stars);
      await load();
    } catch (err) {
      Alert.alert(t('error'), errorMessage(err));
    }
  }

  async function submitReview() {
    if (review.trim().length === 0) {
      Alert.alert(t('reviewEmptyTitle'), t('reviewEmptyHint'));
      return;
    }
    setSaving(true);
    try {
      await api.addComment(story!.id, review.trim());
      setReview('');
      await load();
      Alert.alert(t('thanksTitle'), t('reviewThanksHint'));
    } catch (err) {
      Alert.alert(t('error'), errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function toggleLike() {
    if (!user) {
      Alert.alert(t('signIn'), t('likeSignInHint'));
      return;
    }
    setBusy(true);
    try {
      await api.likeStory(story!.id);
      await load();
    } catch (err) {
      Alert.alert(t('error'), errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.hero}>
        <View style={styles.chips}>
          <Text style={styles.chip}>{languageLabel(story.language)}</Text>
          <Text style={styles.chip}>{categoryLabel(story.category)}</Text>
          {story.ratingAverage !== null && <Text style={styles.chip}>★ {story.ratingAverage}</Text>}
        </View>
        <Text style={styles.title}>{story.title}</Text>
        <Text style={styles.description}>{story.description}</Text>
        <View style={styles.heroActions}>
          <Link
            href={{
              pathname: '/read/[storyId]/[index]',
              params: { storyId: story.id, index: String(startIndex) },
            }}
            asChild
          >
            <Pressable style={styles.readButton}>
              <Text style={styles.readButtonText}>{t('startReading')}</Text>
            </Pressable>
          </Link>
          <Button
            label={story.myReaction === 'LIKE' ? t('liked') : t('like')}
            variant="ghost"
            onPress={toggleLike}
            busy={busy}
          />
        </View>
        {isOtherUser && !story.myReviewed ? (
          <Card style={{ gap: space(2) }}>
            <Text style={type.title}>{t('writeReview')}</Text>
            <Text style={type.caption}>{t('reviewHint')}</Text>
            <View style={styles.stars}>
              {[1, 2, 3, 4, 5].map((star) => (
                <Pressable key={star} onPress={() => void rate(star)} hitSlop={6}>
                  <Text style={[styles.star, star <= (starred || story.myRating || 0) && styles.starOn]}>
                    ★
                  </Text>
                </Pressable>
              ))}
            </View>
            <TextInput
              value={review}
              onChangeText={setReview}
              placeholder={t('reviewPlaceholder')}
              placeholderTextColor={colors.inkSoft}
              style={styles.reviewInput}
              multiline
            />
            <Button label={t('sendReview')} onPress={() => void submitReview()} busy={saving} />
          </Card>
        ) : null}
        {isOtherUser && story.myReviewed ? (
          <Button
            label={`🎁 ${t('supportAuthor')}`}
            variant="ghost"
            onPress={() => setGiftOpen(true)}
          />
        ) : null}
        <GiftSheet
          storyId={story.id}
          visible={giftOpen}
          onClose={() => setGiftOpen(false)}
          onSent={() => {
            void load();
            Alert.alert(t('thanksTitle'), t('supportSentHint'));
          }}
        />
      </View>

      <Card style={{ gap: space(1) }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space(2) }}>
          <Text style={type.title}>{story.author.displayName}</Text>
          {story.author.writerBadge ? (
            <Text style={styles.badge}>{t('writerBadge')}</Text>
          ) : null}
        </View>
        <Text style={type.caption}>
          {t('chaptersCount', { n: story.chapterCount })} · {t('freeCount', { n: story.freeChapterCount })} · ♥ {compactNumber(story.likeCount)} ·
          👁 {compactNumber(story.readCount)}
        </Text>
      </Card>

      <Text style={styles.section}>{t('chapterList')}</Text>
      <View style={{ gap: space(2) }}>
        {story.chapters.map((chapter) => (
          <View key={chapter.id} style={styles.chapter}>
            <View style={styles.chapterIndex}>
              <Text style={styles.chapterIndexText}>{chapter.index}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.chapterTitle}>{chapter.title}</Text>
              <Text style={type.caption}>
                {t('wordsCount', { n: chapter.wordCount })} ·{' '}
                {chapter.isUnlocked ? t('unlocked') : t('lockedForCoins', { n: chapter.coinPrice })}
              </Text>
            </View>
            {chapter.isUnlocked ? (
              <Link
                href={{
                  pathname: '/read/[storyId]/[index]',
                  params: { storyId: story.id, index: String(chapter.index) },
                }}
                asChild
              >
                <Pressable style={styles.chapterAction}>
                  <Text style={styles.chapterActionText}>{t('read')}</Text>
                </Pressable>
              </Link>
            ) : (
              <Text style={styles.locked}>🔒</Text>
            )}
          </View>
        ))}
      </View>

      {suggestions.length > 0 && (
        <>
          <Text style={styles.section}>{t('similarStories')}</Text>
          <View style={{ gap: space(2) }}>
            {suggestions.map((item) => (
              <Link key={item.id} href={`/story/${item.slug}`} asChild>
                <Pressable style={styles.chapter}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.chapterTitle}>{item.title}</Text>
                    <Text style={type.caption}>
                      {item.author.displayName} · {languageLabel(item.language)}
                      {item.ratingAverage !== null ? ` · ★ ${item.ratingAverage.toFixed(1)}` : ''}
                    </Text>
                  </View>
                  <Text style={{ color: colors.leaf }}>{t('read')}</Text>
                </Pressable>
              </Link>
            ))}
          </View>
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  badge: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.saffron,
    backgroundColor: 'rgba(255,153,51,0.15)',
    borderRadius: radius.sm,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  screen: { flex: 1, backgroundColor: colors.paper },
  content: { padding: space(4), gap: space(3), paddingBottom: space(10) },
  hero: { backgroundColor: '#3f6b4a', borderRadius: radius.lg, padding: space(5), gap: space(2) },
  chips: { flexDirection: 'row', gap: space(2) },
  chip: {
    backgroundColor: 'rgba(255,255,255,0.18)',
    color: '#fff',
    fontSize: 11,
    paddingHorizontal: space(2),
    paddingVertical: space(1),
    borderRadius: 999,
    overflow: 'hidden',
  },
  title: { color: '#fff', fontSize: 24, fontWeight: '700' },
  description: { color: 'rgba(255,255,255,0.86)', fontSize: 14, lineHeight: 21 },
  heroActions: { flexDirection: 'row', gap: space(2), marginTop: space(2) },
  readButton: {
    backgroundColor: '#fff',
    paddingVertical: space(2.5),
    paddingHorizontal: space(5),
    borderRadius: radius.sm,
  },
  readButtonText: { color: colors.ink, fontWeight: '700', fontSize: 14 },
  section: { ...type.title, marginTop: space(2) },
  chapter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space(3),
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    padding: space(3),
  },
  chapterIndex: {
    width: 30,
    height: 30,
    borderRadius: 8,
    backgroundColor: '#f2ece2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  chapterIndexText: { fontSize: 12, color: colors.inkSoft },
  chapterTitle: { fontSize: 15, fontWeight: '600', color: colors.ink },
  chapterAction: {
    backgroundColor: colors.solid,
    paddingHorizontal: space(3),
    paddingVertical: space(1.5),
    borderRadius: radius.sm,
  },
  chapterActionText: { color: '#fff', fontSize: 12, fontWeight: '600' },
  locked: { fontSize: 16 },
  stars: { flexDirection: 'row', gap: space(2) },
  star: { fontSize: 26, color: colors.line },
  starOn: { color: colors.gold },
  reviewInput: {
    minHeight: 64,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.sm,
    padding: space(2.5),
    color: colors.ink,
    textAlignVertical: 'top',
  },
});

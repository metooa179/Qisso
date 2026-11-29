import { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Link, useLocalSearchParams } from 'expo-router';
import {
  CHAPTER_ACCESS,
  isStoryReadable,
  storyStatusLabel,
  type StoryDetail,
  type StorySummary,
} from '@qisso/shared';
import { api, errorMessage } from '../../src/api';
import { BackBar, Page, useUnreadCount } from '../../src/shell';
import { useAuth } from '../../src/auth';
import { usePrefs } from '../../src/prefs';
import { categoryLabel, compactNumber, languageLabel, relativeDate } from '../../src/format';
import { GiftSheet } from '../../src/GiftSheet';
import { Avatar, Button, Card, Cover, ErrorNote, Loading, PremiumDiamond, Tick } from '../../src/ui';
import { AdBanner } from '../../src/ads';
import { colors, radius, serif, space, type } from '../../src/theme';

const WORDS_PER_MINUTE = 220;

export default function StoryScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const { user } = useAuth();
  const { t, locale } = usePrefs();
  const unread = useUnreadCount();
  const [story, setStory] = useState<StoryDetail | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [giftOpen, setGiftOpen] = useState(false);
  const [suggestions, setSuggestions] = useState<StorySummary[]>([]);
  const [review, setReview] = useState('');
  const [starred, setStarred] = useState(0);
  const [saving, setSaving] = useState(false);
  const [expanded, setExpanded] = useState(false);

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
  const totalWords = story.chapters.reduce((sum, chapter) => sum + chapter.wordCount, 0);
  const minutes = Math.max(1, Math.round(totalWords / WORDS_PER_MINUTE));
  const readTime =
    minutes >= 60
      ? `${Math.round(minutes / 60)} ${t('hours')}`
      : `${minutes} ${t('minutes')}`;
  const canGift = isOtherUser && story.myReviewed;
  const needsReview = isOtherUser && !story.myReviewed;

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

  async function toggleFollow() {
    if (!user) {
      Alert.alert(t('signIn'), t('followForUpdates'));
      return;
    }
    setBusy(true);
    try {
      await api.followAuthor(story!.author.id);
      await load();
    } catch (err) {
      Alert.alert(t('error'), errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  /** Adds the story to the reader's shelf without opening it. */
  async function toggleSaved() {
    if (!user) {
      Alert.alert(t('signIn'), t('storyAddToLibrary'));
      return;
    }
    setBusy(true);
    try {
      const { saved } = await api.saveStory(story!.id);
      setStory((current) => (current ? { ...current, isSaved: saved } : current));
    } catch (err) {
      Alert.alert(t('error'), errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function share() {
    try {
      await api.shareStory(story!.id, 'copy');
      await load();
    } catch (err) {
      Alert.alert(t('error'), errorMessage(err));
    }
  }

  return (
    <Page unread={unread} scroll={false}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <BackBar title={t('storyColumn')} />

        <Card style={{ gap: space(3) }}>
          <View style={styles.heroRow}>
            <Cover story={story} width={96} />
            <View style={styles.heroInfo}>
              <Text style={styles.heroTitle}>{story.title}</Text>
              <Link href={{ pathname: '/user/[id]', params: { id: story.author.id } }} asChild>
                <Pressable style={styles.authorLink}>
                  <Avatar name={story.author.displayName} size={22} />
                  <Text numberOfLines={1} style={styles.authorName}>
                    {story.author.displayName}
                  </Text>
                  <Tick tier="SILVER" size={13} />
                </Pressable>
              </Link>
              <View style={styles.chipRow}>
                {story.isPremium ? <PremiumDiamond size={20} /> : null}
                {story.categories.map((entry) => (
                  <Text key={entry} style={styles.chip}>
                    {categoryLabel(entry)}
                  </Text>
                ))}
                <Text style={styles.chip}>{languageLabel(story.language)}</Text>
                <Text style={[styles.chip, styles.chipLive]}>
                  {storyStatusLabel(locale, story.status)}
                </Text>
              </View>
            </View>
          </View>

          <View style={styles.statsRow}>
            <View style={styles.stat}>
              <Text style={styles.statValue}>
                <Text style={{ color: colors.gold }}>★ </Text>
                {story.ratingAverage !== null ? story.ratingAverage.toFixed(1) : '—'}
              </Text>
              <Text style={styles.statLabel}>({compactNumber(story.ratingCount)})</Text>
            </View>
            <View style={[styles.stat, styles.statDivider]}>
              <Text style={styles.statValue}>{compactNumber(story.readCount)}</Text>
              <Text style={styles.statLabel}>{t('readCountLabel')}</Text>
            </View>
            <View style={[styles.stat, styles.statDivider]}>
              <Text style={styles.statValue}>{compactNumber(story.likeCount)}</Text>
              <Text style={styles.statLabel}>{t('storyTotalLikes')}</Text>
            </View>
            <View style={[styles.stat, styles.statDivider]}>
              <Text style={styles.statValue}>{story.chapterCount}</Text>
              <Text style={styles.statLabel}>{t('storyTotalChapters')}</Text>
            </View>
          </View>

          <Text style={styles.metaLine}>
            {readTime} · {t('storyLastUpdated')} {relativeDate(story.updatedAt)}
          </Text>

          <Link
            href={{
              pathname: '/read/[storyId]/[index]',
              params: { storyId: story.id, index: String(startIndex) },
            }}
            asChild
          >
            <Pressable style={styles.readButton}>
              <Text style={styles.readButtonText}>
                {story.chapterCount > 0 ? t('storyStartReading') : t('chaptersComingSoon')}
              </Text>
            </Pressable>
          </Link>
          <View style={styles.actionRow}>
            <Pressable
              onPress={() => void toggleSaved()}
              disabled={busy}
              accessibilityState={{ selected: story.isSaved }}
              style={[styles.libraryButton, story.isSaved && styles.savedButton]}
            >
              <Text style={[styles.libraryButtonText, story.isSaved && styles.savedButtonText]}>
                {story.isSaved ? `✓ ${t('storyInLibrary')}` : `+ ${t('storyAddToLibrary')}`}
              </Text>
            </Pressable>
            <Pressable style={styles.libraryButton} onPress={() => void share()}>
              <Text style={styles.libraryButtonText}>⤴ {t('share')}</Text>
            </Pressable>
            {canGift ? (
              <Pressable style={styles.giftButton} onPress={() => setGiftOpen(true)}>
                <Text style={styles.giftButtonText}>🎁 {t('supportAuthor')}</Text>
              </Pressable>
            ) : null}
          </View>
          {needsReview ? <Text style={styles.reviewNote}>{t('reviewFirst')}</Text> : null}
          <Pressable onPress={() => void toggleLike()} disabled={busy} style={styles.likeRow}>
            <Text style={styles.likeText}>
              {story.myReaction === 'LIKE' ? `♥ ${t('liked')}` : `♡ ${t('like')}`} ·{' '}
              {compactNumber(story.likeCount)}
            </Text>
          </Pressable>
        </Card>

        <Card style={{ gap: space(2) }}>
          <Text style={styles.cardTitle}>{t('summary')}</Text>
          <Text style={type.body} numberOfLines={expanded ? undefined : 3}>
            {story.description}
          </Text>
          <Pressable onPress={() => setExpanded((open) => !open)}>
            <Text style={styles.link}>{expanded ? t('showLess') : t('showMore')}</Text>
          </Pressable>
          <View style={styles.chipRow}>
            {story.categories.map((entry) => (
              <Text key={entry} style={styles.tagChip}>
                #{entry} ›
              </Text>
            ))}
          </View>
        </Card>

        {needsReview ? (
          <Card style={{ gap: space(2) }}>
            <Text style={styles.cardTitle}>{t('writeReview')}</Text>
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

        <Card style={{ padding: 0, overflow: 'hidden' }}>
          <View style={styles.chapterHeader}>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>
                {t('season')} 1
              </Text>
              <Text style={type.caption}>{`1 ${t('seasonsCount', { count: 1 })}`}</Text>
            </View>
            <Text style={type.caption}>
              {t('chapters')} ({story.chapters.length})
            </Text>
          </View>
          <Text style={styles.freeNote}>
            {t('freeTierNote', { count: CHAPTER_ACCESS.freeChapters })}
          </Text>
          {story.chapters.map((chapter) => (
            <Link
              key={chapter.id}
              href={{
                pathname: '/read/[storyId]/[index]',
                params: { storyId: story.id, index: String(chapter.index) },
              }}
              asChild
            >
              <Pressable style={styles.chapterRow}>
                <View style={styles.chapterTop}>
                  <Text style={styles.chapterTitle} numberOfLines={2}>
                    {chapter.index}. {chapter.title}
                  </Text>
                  {chapter.isFreeTier || !chapter.isPremium ? (
                    <Text style={styles.badgeLive}>{t('freeChapterBadge')}</Text>
                  ) : chapter.isUnlocked ? (
                    <Text style={styles.badgeLive}>{t('unlockedBadge')}</Text>
                  ) : (
                    <Text style={styles.badgeGold}>🔒 {chapter.coinPrice}</Text>
                  )}
                </View>
                <View style={styles.chapterMeta}>
                  <Text style={styles.metaItem}>
                    <Text style={{ color: colors.gold }}>★ </Text>
                    {story.ratingAverage !== null ? story.ratingAverage.toFixed(1) : '—'}
                  </Text>
                  <Text style={styles.metaItem}>👁 {compactNumber(story.readCount)}</Text>
                  <Text style={styles.metaItem}>
                    ⏱ {Math.max(1, Math.round(chapter.wordCount / WORDS_PER_MINUTE))} {t('minutes')}
                  </Text>
                  <Text style={styles.metaItem}>📅 {relativeDate(chapter.publishedAt)}</Text>
                </View>
                <Text style={styles.reviewPill}>
                  {compactNumber(story.ratingCount)} {t('reviews', { count: story.ratingCount })} ›
                </Text>
              </Pressable>
            </Link>
          ))}
        </Card>

        <Card style={styles.authorCard}>
          <Link href={{ pathname: '/user/[id]', params: { id: story.author.id } }} asChild>
            <Pressable style={styles.authorBlock}>
              <Avatar name={story.author.displayName} size={48} />
              <View style={{ flex: 1 }}>
                <View style={styles.authorNameRow}>
                  <Text numberOfLines={1} style={styles.authorNameStrong}>
                    {story.author.displayName}
                  </Text>
                  <Tick tier="SILVER" size={13} />
                </View>
                <View style={styles.authorSubRow}>
                  {story.author.writerBadge ? (
                    <Text style={styles.writerBadge}>👑 {t('writerBadge')}</Text>
                  ) : null}
                  <Text style={type.caption}>{t('followForUpdates')}</Text>
                </View>
              </View>
            </Pressable>
          </Link>
          {isOtherUser ? (
            <Pressable
              onPress={() => void toggleFollow()}
              disabled={busy}
              style={[styles.followButton, story.isFollowingAuthor && styles.followingButton]}
            >
              <Text
                style={[
                  styles.followButtonText,
                  story.isFollowingAuthor && styles.followingButtonText,
                ]}
              >
                {story.isFollowingAuthor ? t('following') : `+ ${t('follow')}`}
              </Text>
            </Pressable>
          ) : null}
        </Card>

        <AdBanner placement="story-details" storyId={story.id} />

        {suggestions.length > 0 ? (
          <View style={{ gap: space(2) }}>
            <Text style={styles.cardTitle}>{t('suggestions')}</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.suggestRow}
            >
              {suggestions.map((item) => (
                <Link key={item.id} href={`/story/${item.slug}`} asChild>
                  <Pressable style={styles.suggestCard}>
                    <Cover story={item} width={108} />
                    <Text numberOfLines={2} style={styles.suggestTitle}>
                      {item.title}
                    </Text>
                    <Text numberOfLines={1} style={type.caption}>
                      {item.author.displayName}
                    </Text>
                    <Text style={type.caption}>
                      <Text style={{ color: colors.gold }}>★ </Text>
                      {item.ratingAverage !== null ? item.ratingAverage.toFixed(1) : '—'} ·{' '}
                      {languageLabel(item.language)}
                    </Text>
                  </Pressable>
                </Link>
              ))}
            </ScrollView>
          </View>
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
      </ScrollView>
    </Page>
  );
}

const styles = StyleSheet.create({
  content: { padding: space(4), gap: space(3), paddingBottom: space(10) },
  heroRow: { flexDirection: 'row', gap: space(3) },
  heroInfo: { flex: 1, gap: space(2) },
  heroTitle: { fontFamily: serif, fontSize: 21, fontWeight: '700', color: colors.text },
  authorLink: { flexDirection: 'row', alignItems: 'center', gap: space(1.5) },
  authorName: { fontSize: 14, color: colors.textSoft, flexShrink: 1 },
  authorNameStrong: { fontSize: 14, fontWeight: '600', color: colors.text, flexShrink: 1 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space(1.5) },
  chip: {
    borderWidth: 1,
    borderColor: colors.lineStrong,
    color: colors.textSoft,
    fontSize: 11,
    paddingHorizontal: space(2.5),
    paddingVertical: space(1),
    borderRadius: 999,
    overflow: 'hidden',
  },
  chipLive: { borderColor: 'rgba(52,211,153,0.4)', color: colors.leaf },
  statsRow: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: colors.line,
    paddingVertical: space(2.5),
  },
  stat: { flex: 1, alignItems: 'center', gap: space(0.5) },
  statDivider: { borderLeftWidth: 1, borderLeftColor: colors.line },
  statValue: { fontFamily: serif, fontSize: 15, fontWeight: '700', color: colors.text },
  statLabel: { fontSize: 11, color: colors.dim },
  metaLine: { fontSize: 11, color: colors.dim },
  readButton: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: space(2.5),
    borderRadius: radius.md,
    backgroundColor: colors.accent,
  },
  readButtonText: { fontSize: 15, fontWeight: '700', color: '#0b0f19' },
  actionRow: { flexDirection: 'row', gap: space(2) },
  libraryButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: space(2),
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.lineStrong,
  },
  libraryButtonText: { fontSize: 13, fontWeight: '600', color: colors.text },
  savedButton: { borderColor: 'rgba(20,184,208,0.6)' },
  savedButtonText: { color: colors.accent },
  giftButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: space(2),
    borderRadius: radius.md,
    backgroundColor: 'rgba(245,179,1,0.15)',
  },
  giftButtonText: { fontSize: 14, fontWeight: '600', color: colors.gold },
  reviewNote: { fontSize: 11, color: colors.dim },
  likeRow: { alignSelf: 'flex-start' },
  likeText: { fontSize: 13, color: colors.textSoft },
  cardTitle: { fontFamily: serif, fontSize: 16, fontWeight: '700', color: colors.text },
  link: { fontSize: 12, fontWeight: '700', color: colors.accent },
  tagChip: {
    borderWidth: 1,
    borderColor: 'rgba(20,184,208,0.4)',
    color: colors.accent,
    fontSize: 11,
    paddingHorizontal: space(2.5),
    paddingVertical: space(1),
    borderRadius: 999,
    overflow: 'hidden',
  },
  stars: { flexDirection: 'row', gap: space(2) },
  star: { fontSize: 26, color: colors.line },
  starOn: { color: colors.gold },
  reviewInput: {
    minHeight: 64,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.sm,
    padding: space(2.5),
    color: colors.text,
    textAlignVertical: 'top',
  },
  chapterHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space(2),
    padding: space(4),
    paddingBottom: space(2),
  },
  freeNote: {
    fontSize: 11,
    color: colors.dim,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    paddingHorizontal: space(4),
    paddingVertical: space(2),
  },
  chapterRow: {
    paddingHorizontal: space(4),
    paddingVertical: space(3),
    borderTopWidth: 1,
    borderTopColor: colors.line,
    gap: space(1.5),
  },
  chapterTop: { flexDirection: 'row', alignItems: 'flex-start', gap: space(2) },
  chapterTitle: { flex: 1, fontSize: 14, fontWeight: '600', color: colors.text, lineHeight: 20 },
  badgeLive: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.leaf,
    backgroundColor: 'rgba(52,211,153,0.12)',
    borderRadius: radius.sm,
    paddingHorizontal: space(1.5),
    paddingVertical: 2,
    overflow: 'hidden',
  },
  badgeGold: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.gold,
    backgroundColor: 'rgba(245,179,1,0.15)',
    borderRadius: radius.sm,
    paddingHorizontal: space(1.5),
    paddingVertical: 2,
    overflow: 'hidden',
  },
  chapterMeta: { flexDirection: 'row', flexWrap: 'wrap', gap: space(3) },
  metaItem: { fontSize: 11, color: colors.dim },
  reviewPill: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderColor: 'rgba(20,184,208,0.4)',
    color: colors.accent,
    fontSize: 10,
    paddingHorizontal: space(2),
    paddingVertical: 2,
    borderRadius: 999,
    overflow: 'hidden',
  },
  authorCard: { flexDirection: 'row', alignItems: 'center', gap: space(3) },
  authorBlock: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space(3) },
  authorNameRow: { flexDirection: 'row', alignItems: 'center', gap: space(1) },
  authorSubRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space(1.5) },
  writerBadge: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.gold,
    backgroundColor: 'rgba(245,179,1,0.15)',
    borderRadius: radius.sm,
    paddingHorizontal: space(1.5),
    paddingVertical: 2,
    overflow: 'hidden',
  },
  followButton: {
    backgroundColor: colors.accent,
    paddingHorizontal: space(4),
    paddingVertical: space(2),
    borderRadius: 999,
  },
  followingButton: { backgroundColor: 'transparent', borderWidth: 1, borderColor: colors.lineStrong },
  followButtonText: { fontSize: 12, fontWeight: '700', color: colors.accentInk },
  followingButtonText: { color: colors.textSoft },
  suggestRow: { gap: space(3), paddingVertical: space(1) },
  suggestCard: {
    width: 124,
    gap: space(1),
    padding: space(2),
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
  },
  suggestTitle: { fontSize: 12, fontWeight: '600', color: colors.text },
});

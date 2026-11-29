import { useCallback, useEffect, useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import {
  HOME_SECTIONS_ALWAYS_ON,
  type AuthorCardView,
  type HomeFeedView,
  type HomeSectionId,
  type StorySummary,
} from '@qisso/shared';
import { api, errorMessage } from './api';
import { useAuth } from './auth';
import { categoryLabel, compactNumber, relativeDate } from './format';
import { useContentLanguages } from './languages';
import { useShelves } from './categories';
import { usePrefs } from './prefs';
import { Avatar, Button, Chip, Cover, Empty, ErrorNote, Loading, SectionHeader, Tick } from './ui';
import { colors, radius, serif, space } from './theme';

/** Titles live in the dictionary; the id is what the server stores. */
const SECTION_TITLE = {
  featured: 'sectionFeatured',
  continueReading: 'sectionContinueReading',
  recommended: 'sectionRecommended',
  trending: 'sectionTrending',
  newChapters: 'sectionNewChapters',
  recentlyPublished: 'sectionRecentlyPublished',
  premium: 'sectionPremium',
  popularWriters: 'sectionPopularWriters',
  recommendedAuthors: 'sectionRecommendedAuthors',
  communityPosts: 'sectionCommunityPosts',
  popularCategories: 'sectionPopularCategories',
  languageSelection: 'sectionLanguageSelection',
} as const;

function SponsoredTag({ label }: { label: string }) {
  return (
    <View style={styles.sponsored}>
      <Text style={styles.sponsoredText}>{label}</Text>
    </View>
  );
}

/**
 * The home dashboard: every rail the PRD names, arranged by the reader and
 * labelled by the server. One fetch, because the rails share their data.
 */
export function HomeSections({ onBrowse }: { onBrowse: (category?: string) => void }) {
  const router = useRouter();
  const { user } = useAuth();
  const { t } = usePrefs();
  const shelves = useShelves();
  const contentLanguages = useContentLanguages();

  const [feed, setFeed] = useState<HomeFeedView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [busyAuthor, setBusyAuthor] = useState('');
  const [saving, setSaving] = useState(false);
  const [draftHidden, setDraftHidden] = useState<HomeSectionId[]>([]);
  const [draftInterests, setDraftInterests] = useState<string[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setFeed(await api.home());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, user?.id]);

  const hidden = useMemo(() => new Set(feed?.hiddenSections ?? []), [feed]);
  const on = (id: HomeSectionId) => !hidden.has(id);

  async function toggleFollow(author: AuthorCardView) {
    if (busyAuthor) return;
    setBusyAuthor(author.id);
    try {
      const result = await api.followUser(author.id);
      const patch = (rows: AuthorCardView[]) =>
        rows.map((row) => (row.id === author.id ? { ...row, isFollowing: result.following } : row));
      setFeed((current) =>
        current
          ? {
              ...current,
              popularWriters: patch(current.popularWriters),
              recommendedAuthors: patch(current.recommendedAuthors),
            }
          : current,
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyAuthor('');
    }
  }

  async function save(next: {
    hiddenSections: HomeSectionId[];
    interests: string[];
    languages: string[];
  }) {
    setSaving(true);
    try {
      await api.saveHomePreferences(next);
      setPrefsOpen(false);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  function openPrefs() {
    setDraftHidden(feed?.hiddenSections ?? []);
    setDraftInterests(feed?.interests ?? []);
    setPrefsOpen(true);
  }

  const storyCard = (story: StorySummary) => (
    <Pressable
      key={story.id}
      style={({ pressed }) => [styles.railCard, pressed && { opacity: 0.85 }]}
      onPress={() => router.push({ pathname: '/story/[slug]', params: { slug: story.slug } })}
    >
      <Cover story={story} width={112} />
      {story.sponsored ? <SponsoredTag label={t('sponsored')} /> : null}
      <Text style={styles.cardTitle} numberOfLines={2}>
        {story.title}
      </Text>
      <Text style={styles.cardMeta} numberOfLines={1}>
        ★ {story.ratingAverage !== null ? story.ratingAverage.toFixed(1) : '—'} ·{' '}
        {compactNumber(story.readCount)}
      </Text>
    </Pressable>
  );

  const storyRow = (story: StorySummary) => (
    <Pressable
      key={story.id}
      onPress={() => router.push({ pathname: '/story/[slug]', params: { slug: story.slug } })}
      style={({ pressed }) => [styles.row, pressed && { borderColor: colors.lineStrong }]}
    >
      <Cover story={story} width={52} title={false} radius={radius.sm} />
      <View style={{ flex: 1, gap: 2 }}>
        <View style={styles.rowTitleLine}>
          <Text style={styles.rowTitle} numberOfLines={1}>
            {story.title}
          </Text>
          {story.sponsored ? <SponsoredTag label={t('sponsored')} /> : null}
        </View>
        <Text style={styles.rowDesc} numberOfLines={2}>
          {story.description}
        </Text>
        <View style={styles.rowMeta}>
          <Text style={styles.rowMetaText}>{story.author.displayName}</Text>
          <Text style={styles.rowMetaText}>{compactNumber(story.readCount)}</Text>
        </View>
      </View>
    </Pressable>
  );

  const writerCard = (author: AuthorCardView) => (
    <View key={author.id} style={styles.writer}>
      <Pressable
        onPress={() => router.push({ pathname: '/user/[id]', params: { id: author.id } })}
        style={{ gap: space(1) }}
      >
        <Avatar name={author.displayName} size={42} />
        <View style={styles.writerNameLine}>
          <Text style={styles.writerName} numberOfLines={1}>
            {author.displayName}
          </Text>
          {author.verified ? <Tick tier={author.verifiedTier ?? 'SILVER'} size={11} /> : null}
        </View>
        <Text style={styles.writerMeta} numberOfLines={1}>
          {t('followersWord', { count: compactNumber(author.followerCount) })}
        </Text>
      </Pressable>
      <Button
        label={author.isFollowing ? t('followedAlready') : t('follow')}
        variant={author.isFollowing ? 'ghost' : 'accent'}
        compact
        onPress={() => void toggleFollow(author)}
        disabled={busyAuthor === author.id}
      />
    </View>
  );

  if (loading && !feed) return <Loading />;
  if (!feed) return error ? <ErrorNote message={error} /> : null;

  const empty =
    feed.featured.length === 0 &&
    feed.recommended.length === 0 &&
    feed.recentlyPublished.length === 0;

  return (
    <View style={{ gap: space(5) }}>
      <View style={styles.head}>
        <View style={{ flex: 1 }}>
          <Text style={styles.greeting}>
            {user
              ? t('homeGreeting', { name: user.displayName.split(' ')[0] ?? '' })
              : t('homeGuest')}
          </Text>
          <Text style={styles.subtle}>
            {feed.mode === 'PERSONALISED' ? t('homePersonalised') : t('homePopularFallback')}
          </Text>
        </View>
        <Pressable onPress={openPrefs} hitSlop={8}>
          <Text style={styles.link}>{t('homePrefs')}</Text>
        </Pressable>
      </View>

      {error ? <ErrorNote message={error} /> : null}

      {on('featured') && feed.featured.length > 0 ? (
        <View style={{ gap: space(2.5) }}>
          <SectionHeader title={t('sectionFeatured')} />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space(3) }}>
            {feed.featured.map(storyCard)}
          </ScrollView>
        </View>
      ) : null}

      {feed.sponsored.length > 0 ? (
        <View style={{ gap: space(2.5) }}>
          <SectionHeader title={t('sponsored')} />
          <View style={{ gap: space(2.5) }}>{feed.sponsored.map(storyRow)}</View>
        </View>
      ) : null}

      {on('continueReading') && feed.continueReading.length > 0 ? (
        <View style={{ gap: space(2.5) }}>
          <SectionHeader title={t('sectionContinueReading')} />
          <View style={{ gap: space(2) }}>
            {feed.continueReading.slice(0, 4).map((row) => (
              <Pressable
                key={row.story.id}
                onPress={() =>
                  router.push({
                    pathname: '/read/[storyId]/[index]',
                    params: { storyId: row.story.id, index: String(row.chapterIndex) },
                  })
                }
                style={styles.resume}
              >
                <Cover story={row.story} width={30} radius={radius.sm} title={false} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.resumeTitle} numberOfLines={1}>
                    {row.story.title}
                  </Text>
                  <Text style={styles.subtle} numberOfLines={1}>
                    {t('newChapterAt', { index: row.chapterIndex, title: row.chapterTitle })}
                  </Text>
                  <View style={styles.progressTrack}>
                    <View
                      style={[
                        styles.progressFill,
                        { width: `${Math.min(100, Math.max(2, row.percent))}%` },
                      ]}
                    />
                  </View>
                </View>
                <Text style={styles.resumeAction}>{row.percent}%</Text>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}

      {on('recommended') && feed.recommended.length > 0 ? (
        <View style={{ gap: space(2.5) }}>
          <SectionHeader
            title={t('sectionRecommended')}
            action={t('seeAll')}
            onAction={() => onBrowse()}
          />
          <View style={{ gap: space(2.5) }}>{feed.recommended.slice(0, 6).map(storyRow)}</View>
        </View>
      ) : null}

      {on('trending') && feed.trending.length > 0 ? (
        <View style={{ gap: space(2.5) }}>
          <SectionHeader
            title={t('sectionTrending')}
            action={t('seeAll')}
            onAction={() => onBrowse()}
          />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space(3) }}>
            {feed.trending.map(storyCard)}
          </ScrollView>
        </View>
      ) : null}

      {on('newChapters') && feed.newChapters.length > 0 ? (
        <View style={{ gap: space(2.5) }}>
          <SectionHeader title={t('sectionNewChapters')} />
          <View style={{ gap: space(2) }}>
            {feed.newChapters.slice(0, 6).map((row) => (
              <Pressable
                key={row.chapterId}
                onPress={() =>
                  router.push({
                    pathname: '/read/[storyId]/[index]',
                    params: { storyId: row.story.id, index: String(row.chapterIndex) },
                  })
                }
                style={styles.row}
              >
                <Cover story={row.story} width={44} title={false} radius={radius.sm} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.rowTitle} numberOfLines={1}>
                    {row.story.title}
                  </Text>
                  <Text style={styles.subtle} numberOfLines={1}>
                    {t('newChapterAt', { index: row.chapterIndex, title: row.chapterTitle })}
                  </Text>
                </View>
                <Text style={styles.subtle}>{relativeDate(row.publishedAt)}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}

      {on('recentlyPublished') && feed.recentlyPublished.length > 0 ? (
        <View style={{ gap: space(2.5) }}>
          <SectionHeader title={t('sectionRecentlyPublished')} />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space(3) }}>
            {feed.recentlyPublished.map(storyCard)}
          </ScrollView>
        </View>
      ) : null}

      {on('premium') && feed.premium.length > 0 ? (
        <View style={{ gap: space(2.5) }}>
          <SectionHeader title={t('sectionPremium')} />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space(3) }}>
            {feed.premium.map(storyCard)}
          </ScrollView>
        </View>
      ) : null}

      {on('popularWriters') && feed.popularWriters.length > 0 ? (
        <View style={{ gap: space(2.5) }}>
          <SectionHeader title={t('sectionPopularWriters')} />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space(2.5) }}>
            {feed.popularWriters.map(writerCard)}
          </ScrollView>
        </View>
      ) : null}

      {on('recommendedAuthors') && feed.recommendedAuthors.length > 0 ? (
        <View style={{ gap: space(2.5) }}>
          <SectionHeader title={t('sectionRecommendedAuthors')} />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space(2.5) }}>
            {feed.recommendedAuthors.map(writerCard)}
          </ScrollView>
        </View>
      ) : null}

      {on('communityPosts') && feed.communityPosts.length > 0 ? (
        <View style={{ gap: space(2.5) }}>
          <SectionHeader
            title={t('sectionCommunityPosts')}
            action={t('openCommunity')}
            onAction={() => router.push('/feed')}
          />
          <View style={{ gap: space(2) }}>
            {feed.communityPosts.map((post) => (
              <View key={post.id} style={styles.post}>
                <View style={styles.postHead}>
                  <Avatar name={post.author.displayName} size={26} />
                  <Text style={styles.postAuthor} numberOfLines={1}>
                    {post.author.displayName}
                  </Text>
                  <Text style={styles.subtle}>{relativeDate(post.createdAt)}</Text>
                </View>
                <Text style={styles.postBody} numberOfLines={3}>
                  {post.body}
                </Text>
                <Text style={styles.subtle}>
                  ♥ {compactNumber(post.likeCount)} · 💬 {compactNumber(post.commentCount)}
                </Text>
              </View>
            ))}
          </View>
        </View>
      ) : null}

      {on('popularCategories') && feed.popularCategories.length > 0 ? (
        <View style={{ gap: space(2.5) }}>
          <SectionHeader title={t('sectionPopularCategories')} />
          <View style={styles.chipWrap}>
            {feed.popularCategories.map((category) => (
              <Chip
                key={category.slug}
                label={`${categoryLabel(category.slug)} ${category.storyCount}`}
                active={category.isFollowing}
                onPress={() => onBrowse(category.slug)}
              />
            ))}
          </View>
        </View>
      ) : null}

      {on('languageSelection') && contentLanguages.length > 0 ? (
        <View style={{ gap: space(2.5) }}>
          <SectionHeader title={t('sectionLanguageSelection')} />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space(2) }}>
            <Chip
              label={t('allLanguages')}
              onPress={() =>
                void save({
                  hiddenSections: [...hidden],
                  interests: feed.interests,
                  languages: [],
                })
              }
            />
            {contentLanguages.map((language) => (
              <Chip
                key={language.code}
                label={language.label}
                active={feed.language === language.code}
                onPress={() =>
                  void save({
                    hiddenSections: [...hidden],
                    interests: feed.interests,
                    languages: [language.code],
                  })
                }
              />
            ))}
          </ScrollView>
        </View>
      ) : null}

      {empty ? <Empty title={t('emptyStories')} hint={t('emptyStoriesHint')} /> : null}

      <Modal
        visible={prefsOpen}
        animationType="slide"
        transparent
        onRequestClose={() => setPrefsOpen(false)}
      >
        <View style={styles.sheetBackdrop}>
          <View style={styles.sheet}>
            <View style={styles.sheetHead}>
              <Text style={styles.sheetTitle}>{t('homePrefs')}</Text>
              <Pressable onPress={() => setPrefsOpen(false)} hitSlop={8}>
                <Text style={styles.link}>{t('close')}</Text>
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={{ gap: space(4) }}>
              <View style={{ gap: space(1) }}>
                <Text style={styles.sheetLabel}>{t('homeSections')}</Text>
                <Text style={styles.subtle}>{t('homePrefsHint')}</Text>
                <View style={styles.chipWrap}>
                  {(Object.keys(SECTION_TITLE) as HomeSectionId[]).map((id) => {
                    const locked = HOME_SECTIONS_ALWAYS_ON.includes(id);
                    const off = draftHidden.includes(id);
                    return (
                      <Chip
                        key={id}
                        label={t(SECTION_TITLE[id])}
                        active={!off}
                        disabled={locked}
                        onPress={() =>
                          setDraftHidden((current) =>
                            off ? current.filter((row) => row !== id) : [...current, id],
                          )
                        }
                      />
                    );
                  })}
                </View>
              </View>
              <View style={{ gap: space(1) }}>
                <Text style={styles.sheetLabel}>{t('homeInterests')}</Text>
                <Text style={styles.subtle}>{t('homeInterestsHint')}</Text>
                <View style={styles.chipWrap}>
                  {shelves.map((category) => (
                    <Chip
                      key={category.slug}
                      label={categoryLabel(category.slug)}
                      active={draftInterests.includes(category.slug)}
                      onPress={() =>
                        setDraftInterests((current) =>
                          current.includes(category.slug)
                            ? current.filter((row) => row !== category.slug)
                            : [...current, category.slug],
                        )
                      }
                    />
                  ))}
                </View>
              </View>
            </ScrollView>
            <Button
              label={t('save')}
              onPress={() =>
                void save({ hiddenSections: draftHidden, interests: draftInterests, languages: [] })
              }
              disabled={saving}
            />
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: space(3) },
  greeting: { fontFamily: serif, fontSize: 19, color: colors.text },
  subtle: { color: colors.dim, fontSize: 11 },
  link: { color: colors.accent, fontSize: 12, fontWeight: '700' },
  railCard: { width: 112, gap: space(1) },
  cardTitle: { color: colors.text, fontSize: 12, fontWeight: '600' },
  cardMeta: { color: colors.dim, fontSize: 10 },
  sponsored: {
    alignSelf: 'flex-start',
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(245,179,1,0.4)',
    backgroundColor: 'rgba(245,179,1,0.12)',
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  sponsoredText: {
    color: colors.gold,
    fontSize: 8,
    fontWeight: '800',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  row: {
    flexDirection: 'row',
    gap: space(2.5),
    padding: space(2.5),
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    alignItems: 'center',
  },
  rowTitleLine: { flexDirection: 'row', alignItems: 'center', gap: space(1.5) },
  rowTitle: { color: colors.text, fontSize: 13, fontWeight: '600', flexShrink: 1 },
  rowDesc: { color: colors.muted, fontSize: 11 },
  rowMeta: { flexDirection: 'row', gap: space(2.5) },
  rowMetaText: { color: colors.dim, fontSize: 10 },
  writer: {
    width: 148,
    gap: space(2),
    padding: space(2.5),
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
  },
  writerNameLine: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  writerName: { color: colors.text, fontSize: 12, fontWeight: '600', flexShrink: 1 },
  writerMeta: { color: colors.dim, fontSize: 10 },
  resume: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space(2.5),
    padding: space(2.5),
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
  },
  resumeTitle: { color: colors.text, fontSize: 13, fontWeight: '600' },
  resumeAction: { color: colors.accent, fontSize: 11, fontWeight: '700' },
  progressTrack: {
    height: 3,
    borderRadius: 999,
    backgroundColor: colors.surfaceAlt,
    overflow: 'hidden',
    marginTop: 2,
  },
  progressFill: { height: 3, backgroundColor: colors.accent },
  post: {
    gap: space(1.5),
    padding: space(2.5),
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
  },
  postHead: { flexDirection: 'row', alignItems: 'center', gap: space(2) },
  postAuthor: { color: colors.text, fontSize: 12, fontWeight: '600', flex: 1 },
  postBody: { color: colors.textSoft, fontSize: 11, lineHeight: 16 },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space(1.5) },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'flex-end',
  },
  sheet: {
    maxHeight: '82%',
    backgroundColor: colors.bg,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    borderTopWidth: 1,
    borderColor: colors.line,
    padding: space(4),
    gap: space(4),
  },
  sheetHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sheetTitle: { fontFamily: serif, fontSize: 17, color: colors.text },
  sheetLabel: { color: colors.text, fontSize: 12, fontWeight: '700' },
});

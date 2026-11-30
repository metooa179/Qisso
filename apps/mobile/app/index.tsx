import { useCallback, useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { ADS, type StorySummary } from '@qisso/shared';
import { useContentLanguages } from '../src/languages';
import { api, errorMessage } from '../src/api';
import { useAuth } from '../src/auth';
import { usePrefs } from '../src/prefs';
import { categoryLabel, compactNumber, languageLabel } from '../src/format';
import { AdBanner } from '../src/ads';
import { HomeSections } from '../src/HomeSections';
import { Page, useBreakpoint, useUnreadCount } from '../src/shell';
import {
  Button,
  Chip,
  Cover,
  Empty,
  ErrorNote,
  Eyebrow,
  Field,
  Loading,
  PremiumDiamond,
  SectionHeader,
  SegTabs,
} from '../src/ui';
import { colors, radius, serif, shadow, space } from '../src/theme';

type Tab = 'home' | 'for-you' | 'categories';

export default function HomeScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const { t } = usePrefs();
  const contentLanguages = useContentLanguages();
  const unread = useUnreadCount();
  const { phone, width } = useBreakpoint();

  const [tab, setTab] = useState<Tab>('home');
  const [stories, setStories] = useState<StorySummary[]>([]);
  const [featured, setFeatured] = useState<StorySummary[]>([]);
  const [language, setLanguage] = useState<string | undefined>();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<string | undefined>();
  const [followed, setFollowed] = useState<string[]>([]);
  const [resume, setResume] = useState<{ story: StorySummary; index: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [ownStoriesOnly, setOwnStoriesOnly] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try {
      // The For-you tab is the ranked feed on the web too; search and shelf
      // filters fall back to discover, which understands those parameters.
      const page =
        tab === 'for-you' && !language && !category && !search.trim()
          ? await api.forYou(24)
          : await api.discover({
              language,
              category,
              q: search.trim() || undefined,
              limit: 24,
            });
      setOwnStoriesOnly('ownStoriesOnly' in page && Boolean(page.ownStoriesOnly));
      setStories(page.items);
      if (!language && !category && !search.trim()) {
        setFeatured(page.items.filter((story) => story.isPremium).slice(0, 10));
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [language, category, search, tab]);

  useEffect(() => {
    setLoading(true);
    const timer = setTimeout(() => void load(), search ? 300 : 0);
    return () => clearTimeout(timer);
  }, [load, search]);

  useEffect(() => {
    if (!user) {
      setFollowed([]);
      setCategory(undefined);
      setResume(null);
      return;
    }
    void api
      .library()
      .then((items) => {
        const first = items[0];
        if (first) setResume({ story: first, index: first.lastChapter.index });
      })
      .catch(() => setResume(null));
    void api
      .followingCategories()
      .then((body) => setFollowed(body.slugs))
      .catch(() => undefined);
  }, [user]);

  const premium = stories.filter((story) => story.isPremium);

  // Same rail maths as the web: covers grow a little on wide screens, never stretch.
  const railCover = phone ? 104 : width > 1000 ? 132 : 118;

  const storyCard = (story: StorySummary, coverWidth: number) => (
    <Pressable
      key={story.id}
      style={({ pressed }) => [{ width: coverWidth, opacity: pressed ? 0.85 : 1 }]}
      onPress={() => router.push({ pathname: '/story/[slug]', params: { slug: story.slug } })}
    >
      <Cover story={story} width={coverWidth} />
      <Text style={styles.cardTitle} numberOfLines={2}>
        {story.title}
      </Text>
      <Text style={styles.cardMeta} numberOfLines={1}>
        {story.categories.map(categoryLabel).slice(0, 2).join(' · ')} · {languageLabel(story.language)}
      </Text>
      <Text style={styles.cardStats} numberOfLines={1}>
        ★ {story.ratingAverage !== null ? story.ratingAverage.toFixed(1) : '—'} · {compactNumber(story.readCount)}
      </Text>
    </Pressable>
  );

  return (
    <Page unread={unread} scroll={false}>
      <ScrollView
        contentContainerStyle={{ paddingBottom: space(6), gap: space(4) }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void load();
            }}
            tintColor={colors.accent}
          />
        }
      >
        <SegTabs
          value={tab}
          onChange={(id) => setTab(id as Tab)}
          tabs={[
            { id: 'home', label: t('homeTitle') },
            { id: 'for-you', label: t('forYou') },
            { id: 'categories', label: t('categories') },
          ]}
        />

        {error ? <ErrorNote message={error} /> : null}

        {tab === 'home' ? (
          <HomeSections
            onBrowse={(slug?: string) => {
              setCategory(slug);
              setTab('for-you');
            }}
          />
        ) : null}

        {tab === 'home' ? null : resume ? (
          <Pressable
            onPress={() =>
              router.push({
                pathname: '/read/[storyId]/[index]',
                params: { storyId: resume.story.id, index: String(resume.index) },
              })
            }
            style={styles.resume}
          >
            <Cover story={resume.story} width={32} radius={radius.sm} title={false} />
            <View style={{ flex: 1 }}>
              <Text style={styles.resumeKicker}>{t('resumeReading')}</Text>
              <Text style={styles.resumeTitle} numberOfLines={1}>
                {resume.story.title}
              </Text>
            </View>
            <Text style={styles.resumeAction}>{t('readNow')}</Text>
          </Pressable>
        ) : null}

        {tab === 'for-you' ? (
          <View style={{ gap: space(6) }}>
            <Pressable onPress={() => router.push('/for-you')} style={styles.railsLink}>
              <View style={{ flex: 1 }}>
                <Text style={styles.railsKicker}>{t('forYouRailForYou')}</Text>
                <Text style={styles.railsHint} numberOfLines={2}>
                  {t('forYouHint')}
                </Text>
              </View>
              <Text style={styles.railsAction}>{t('seeAll')}</Text>
            </Pressable>

            <Pressable onPress={() => router.push('/wallet')} style={styles.award}>
              <View style={{ maxWidth: '72%', gap: space(1.5) }}>
                <Eyebrow color={colors.gold}>{t('awardKicker')}</Eyebrow>
                <Text style={styles.awardTitle}>{t('awardTitle')}</Text>
                <Text style={styles.awardSeason}>{t('awardSeason')}</Text>
                <View style={styles.awardCta}>
                  <Text style={styles.awardCtaText}>{t('joinToday')}</Text>
                </View>
              </View>
              <View style={styles.awardGem} pointerEvents="none">
                <PremiumDiamond size={72} style={{ opacity: 0.35 }} />
              </View>
            </Pressable>

            {followed.length > 0 ? (
              <View style={{ gap: space(2.5) }}>
                <SectionHeader
                  title={t('yourShelves')}
                  action={t('seeAll')}
                  onAction={() => {
                    setTab('categories');
                    router.push('/shelves');
                  }}
                />
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space(2) }}>
                  {followed.map((slug) => (
                    <Chip
                      key={slug}
                      label={categoryLabel(slug)}
                      active={category === slug}
                      onPress={() => {
                        setCategory(slug);
                        setTab('categories');
                      }}
                    />
                  ))}
                </ScrollView>
              </View>
            ) : null}

            {premium.length > 0 ? (
              <View style={{ gap: space(2.5) }}>
                <View style={styles.premiumHead}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: space(1.5) }}>
                    <Text style={styles.premiumGem}>◆</Text>
                    <Text style={styles.premiumTitle}>{t('premiumShelf')}</Text>
                  </View>
                  <Pressable onPress={() => router.push('/library')} hitSlop={8}>
                    <Text style={styles.link}>{t('more')} ›</Text>
                  </Pressable>
                </View>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space(3) }}>
                  {premium.slice(0, 10).map((story) => storyCard(story, railCover))}
                </ScrollView>
              </View>
            ) : null}

            <View style={{ gap: space(2.5) }}>
              <SectionHeader
                title={t('forYou')}
                action={t('seeAll')}
                onAction={() => setTab('categories')}
              />
              {loading ? <Loading /> : null}
              {!loading && stories.length === 0 ? (
                <View style={{ gap: space(2) }}>
                  <Empty
                    title={ownStoriesOnly ? t('forYouOwnOnly') : t('noStoriesFound')}
                    hint={ownStoriesOnly ? t('forYouOwnOnlyHint') : t('noStoriesFoundHint')}
                  />
                  {ownStoriesOnly ? (
                    <Button
                      label={t('browseCategories')}
                      variant="ghost"
                      onPress={() => setTab('categories')}
                    />
                  ) : null}
                </View>
              ) : null}
              <View style={{ gap: space(2.5) }}>
                {stories.map((story, i) => (
                  <View key={story.id} style={{ gap: space(2.5) }}>
                  <Pressable
                    onPress={() => router.push({ pathname: '/story/[slug]', params: { slug: story.slug } })}
                    style={({ pressed }) => [styles.row, pressed && { borderColor: colors.lineStrong }]}
                  >
                    <Cover story={story} width={56} title={false} radius={radius.sm} />
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={styles.rowTitle} numberOfLines={1}>
                        {story.title}
                      </Text>
                      <Text style={styles.rowDesc} numberOfLines={2}>
                        {story.description}
                      </Text>
                      <View style={styles.rowMeta}>
                        <Text style={styles.rowMetaText}>
                          ★ {story.ratingAverage !== null ? story.ratingAverage.toFixed(1) : '—'}
                        </Text>
                        <Text style={styles.rowMetaText}>{compactNumber(story.readCount)}</Text>
                        <Text style={styles.rowMetaText} numberOfLines={1}>
                          {story.author.displayName}
                        </Text>
                      </View>
                    </View>
                  </Pressable>
                  {(i + 1) % ADS.bannerEveryNStoriesInList === 0 ? (
                    <AdBanner placement="home-feed" />
                  ) : null}
                  </View>
                ))}
              </View>
            </View>
          </View>
        ) : (
          <View style={{ gap: space(4) }}>
            <View style={styles.shelvesBox}>
              <SectionHeader title={t('yourShelves')} serifTitle={false} />
              <Text style={styles.shelvesHint}>{t('shelvesFollowHint')}</Text>
              {followed.length > 0 ? (
                <View style={styles.chipWrap}>
                  {followed.map((slug) => (
                    <Chip
                      key={slug}
                      label={categoryLabel(slug)}
                      active={category === slug}
                      onPress={() => setCategory(category === slug ? undefined : slug)}
                    />
                  ))}
                </View>
              ) : null}
              <Button label={t('yourShelves')} variant="ghost" compact onPress={() => router.push('/shelves')} />
            </View>

            {featured.length > 0 ? (
              <View style={{ gap: space(2.5) }}>
                <SectionHeader title={t('editorsPicks')} right={<Text style={styles.count}>{featured.length}</Text>} />
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space(3) }}>
                  {featured.map((story) => storyCard(story, railCover))}
                </ScrollView>
              </View>
            ) : null}

            <Field value={search} onChangeText={setSearch} placeholder={t('searchPlaceholder')} />

            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space(2) }}>
              <Chip label={t('allLanguages')} active={!language} onPress={() => setLanguage(undefined)} />
              {contentLanguages.map((item) => (
                <Chip
                  key={item.code}
                  label={item.label}
                  active={language === item.code}
                  onPress={() => setLanguage(language === item.code ? undefined : item.code)}
                />
              ))}
            </ScrollView>

            <View style={{ gap: space(2.5) }}>
              {loading ? <Loading /> : null}
              {!loading && stories.length === 0 ? (
                <Empty title={t('noStoriesFound')} hint={t('noStoriesFoundHint')} />
              ) : null}
              {stories.map((story) => (
                <Pressable
                  key={story.id}
                  onPress={() => router.push({ pathname: '/story/[slug]', params: { slug: story.slug } })}
                  style={({ pressed }) => [styles.row, pressed && { borderColor: colors.lineStrong }]}
                >
                  <Cover story={story} width={56} title={false} radius={radius.sm} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={styles.rowTitle} numberOfLines={1}>
                      {story.title}
                    </Text>
                    <Text style={styles.rowDesc} numberOfLines={2}>
                      {story.description}
                    </Text>
                    <View style={styles.rowMeta}>
                      <Text style={styles.rowMetaText}>
                        ★ {story.ratingAverage !== null ? story.ratingAverage.toFixed(1) : '—'}
                      </Text>
                      <Text style={styles.rowMetaText}>{compactNumber(story.readCount)}</Text>
                      <Text style={styles.rowMetaText} numberOfLines={1}>
                        {story.author.displayName}
                      </Text>
                    </View>
                  </View>
                </Pressable>
              ))}
            </View>
          </View>
        )}
      </ScrollView>
    </Page>
  );
}

const styles = StyleSheet.create({
  railsLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space(2.5),
    borderWidth: 1,
    borderColor: colors.accent,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    paddingHorizontal: space(3),
    paddingVertical: space(2.5),
  },
  railsKicker: { fontSize: 13, fontWeight: '600', color: colors.text },
  railsHint: { marginTop: 2, fontSize: 11, color: colors.dim },
  railsAction: { fontSize: 12, fontWeight: '600', color: colors.accent },
  resume: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space(2.5),
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    paddingHorizontal: space(3),
    paddingVertical: space(2),
  },
  resumeKicker: { fontSize: 11, color: colors.dim },
  resumeTitle: { fontSize: 13, fontWeight: '600', color: colors.text },
  resumeAction: { fontSize: 12, fontWeight: '700', color: colors.accent },
  award: {
    overflow: 'hidden',
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: 'rgba(245,179,1,0.3)',
    backgroundColor: colors.goldSoft,
    padding: space(4.5),
  },
  awardTitle: { fontFamily: serif, fontSize: 22, fontWeight: '700', color: colors.gold },
  awardSeason: { fontSize: 11, color: 'rgba(245,179,1,0.75)' },
  awardCta: {
    marginTop: space(2),
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderColor: 'rgba(245,179,1,0.5)',
    borderRadius: radius.pill,
    paddingHorizontal: space(3),
    paddingVertical: space(1),
  },
  awardCtaText: { fontSize: 11, fontWeight: '700', color: colors.gold },
  awardGem: { position: 'absolute', right: -6, top: '22%' },
  premiumHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  premiumTitle: { fontFamily: serif, fontSize: 17, fontWeight: '700', color: colors.gold },
  premiumGem: { fontSize: 13, color: colors.gold },
  link: { fontSize: 12, fontWeight: '700', color: colors.accent },
  count: { fontSize: 11, color: colors.dim },
  cardTitle: { marginTop: space(1.5), fontSize: 12, fontWeight: '700', color: colors.text, lineHeight: 16 },
  cardMeta: { marginTop: 2, fontSize: 10, color: colors.dim },
  cardStats: { marginTop: 2, fontSize: 10, color: colors.muted },
  row: {
    flexDirection: 'row',
    gap: space(3),
    padding: space(2.5),
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    ...shadow.card,
  },
  rowTitle: { fontSize: 13, fontWeight: '700', color: colors.text },
  rowDesc: { fontSize: 11, lineHeight: 16, color: colors.dim },
  rowMeta: { flexDirection: 'row', gap: space(3), marginTop: space(1) },
  rowMetaText: { fontSize: 10, color: colors.muted },
  shelvesBox: {
    gap: space(2),
    padding: space(3),
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
  },
  shelvesHint: { fontSize: 11, color: colors.dim },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
});

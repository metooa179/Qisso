import { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { Link, useLocalSearchParams } from 'expo-router';
import { roleLabel } from '@qisso/shared';
import type { FollowListPage, FollowListUser, PublicProfileView, StorySummary } from '@qisso/shared';
import { api, errorMessage } from '../../src/api';
import { BackBar, Page, useUnreadCount } from '../../src/shell';
import { useAuth } from '../../src/auth';
import { usePrefs } from '../../src/prefs';
import { categoryLabel, compactNumber, languageLabel } from '../../src/format';
import { Chip, Empty, ErrorNote, Loading, PremiumDiamond } from '../../src/ui';
import { colors, radius, space, type } from '../../src/theme';

type Tab = 'stories' | 'followers' | 'following';

/** Anyone's profile: their published stories, their followers, and who they follow. */
export default function UserProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useAuth();
  const { t, locale } = usePrefs();
  const unread = useUnreadCount();

  const [profile, setProfile] = useState<PublicProfileView | null>(null);
  const [tab, setTab] = useState<Tab>('stories');
  const [stories, setStories] = useState<StorySummary[]>([]);
  const [people, setPeople] = useState<FollowListUser[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!id) return;
    setLoading(true);
    setError('');
    void api
      .userProfile(id)
      .then(setProfile)
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setLoading(false));
  }, [id]);

  const loadTab = useCallback(
    async (which: Tab, next?: string) => {
      if (!id) return;
      try {
        if (which === 'stories') {
          const page = await api.userStories(id, { cursor: next, limit: 18 });
          setStories((current) => (next ? [...current, ...page.items] : page.items));
          setCursor(page.nextCursor);
        } else {
          const page: FollowListPage =
            which === 'followers'
              ? await api.userFollowers(id, { cursor: next, limit: 20 })
              : await api.userFollowing(id, { cursor: next, limit: 20 });
          setPeople((current) => (next ? [...current, ...page.items] : page.items));
          setCursor(page.nextCursor);
        }
      } catch (err) {
        setError(errorMessage(err));
      }
    },
    [id],
  );

  useEffect(() => {
    setCursor(null);
    setStories([]);
    setPeople([]);
    void loadTab(tab);
  }, [tab, loadTab]);

  const toggleProfileFollow = async () => {
    if (!profile || busy) return;
    setBusy(true);
    try {
      const body = await api.followAuthor(profile.id);
      setProfile({ ...profile, isFollowing: body.following, followerCount: body.followerCount });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const togglePerson = async (person: FollowListUser) => {
    if (busy) return;
    setBusy(true);
    try {
      const body = await api.followAuthor(person.id);
      setPeople((current) =>
        current.map((row) =>
          row.id === person.id ? { ...row, isFollowing: body.following } : row,
        ),
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <Loading />;
  if (!profile) return <Empty title={t('notFoundTitle')} hint={error || t('notFoundHint')} />;

  return (
    <Page unread={unread} scroll={false}>
      <BackBar title={t('viewProfile')} />
      <FlatList<StorySummary | FollowListUser>
        data={tab === 'stories' ? stories : people}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        onEndReached={() => {
          if (cursor) void loadTab(tab, cursor);
        }}
        onEndReachedThreshold={0.4}
        ListHeaderComponent={
          <View style={{ gap: space(3) }}>
            <View style={styles.header}>
              <View style={styles.avatar}>
                <Text style={styles.avatarLetter}>{profile.displayName.trim().slice(0, 1)}</Text>
              </View>
              <View style={{ flex: 1, gap: space(0.5) }}>
                <Text style={styles.name}>
                  {profile.displayName} {profile.verified ? '✓' : ''}
                </Text>
                <Text style={type.caption}>
                  {roleLabel(locale, profile.role)}
                  {profile.writerBadge ? ` · ${t('writerBatch')}` : ''}
                </Text>
                <Text style={type.caption}>
                  {compactNumber(profile.followerCount)} {t('followers', { count: profile.followerCount })} ·{' '}
                  {compactNumber(profile.followingCount)} {t('following')}
                </Text>
                <Text style={type.caption}>
                  {t('readsCount', { count: compactNumber(profile.totalReads) })}
                </Text>
              </View>
            </View>

            <Text style={type.caption}>
              {t('joinedOn', { date: profile.joinedAt.slice(0, 10) })}
            </Text>

            {!profile.isSelf && (
              <Pressable
                onPress={() => void toggleProfileFollow()}
                disabled={busy}
                accessibilityState={{ selected: profile.isFollowing }}
                style={[
                  styles.follow,
                  profile.isFollowing && styles.followOn,
                  busy && { opacity: 0.6 },
                ]}
              >
                <Text style={[styles.followText, profile.isFollowing && styles.followTextOn]}>
                  {profile.isFollowing ? t('following') : `+ ${t('follow')}`}
                </Text>
              </Pressable>
            )}

            <View style={{ flexDirection: 'row', gap: space(2) }}>
              <Chip
                label={t('tabWorks')}
                active={tab === 'stories'}
                onPress={() => setTab('stories')}
              />
              <Chip
                label={t('followers')}
                active={tab === 'followers'}
                onPress={() => setTab('followers')}
              />
              <Chip
                label={t('following')}
                active={tab === 'following'}
                onPress={() => setTab('following')}
              />
            </View>
            {error ? <ErrorNote message={error} /> : null}
          </View>
        }
        ListEmptyComponent={
          tab === 'stories' ? (
            <Empty title={t('noStoriesYet')} hint={t('noStoriesYetHint')} />
          ) : (
            <Empty
              title={tab === 'followers' ? t('noFollowersYet') : t('noFollowingYet')}
              hint={t('followListHint')}
            />
          )
        }
        renderItem={({ item }) => {
          if (tab === 'stories') {
            const story = item as StorySummary;
            return (
              <Link href={{ pathname: '/story/[slug]', params: { slug: story.slug } }} asChild>
                <Pressable style={styles.card}>
                  {story.isPremium ? <PremiumDiamond size={14} /> : null}
                  <Text style={styles.title} numberOfLines={2}>
                    {story.title}
                  </Text>
                  <Text style={type.caption} numberOfLines={2}>
                    {story.categories.map(categoryLabel).join(' · ')} ·{' '}
                    {languageLabel(story.language)}
                  </Text>
                  <Text style={type.caption}>
                    👁 {compactNumber(story.readCount)} ·{' '}
                    {t('chaptersCount', { n: story.chapterCount })}
                  </Text>
                </Pressable>
              </Link>
            );
          }

          const person = item as FollowListUser;
          return (
            <View style={styles.person}>
              <Link href={{ pathname: '/user/[id]', params: { id: person.id } }} asChild>
                <Pressable style={{ flex: 1, gap: space(0.5) }}>
                  <Text style={styles.title}>
                    {person.displayName} {person.verified ? '✓' : ''}
                  </Text>
                  <Text style={type.caption}>
                    {compactNumber(person.followerCount)} {t('followers', { count: person.followerCount })}
                    {person.storyCount > 0
                      ? ` · ${compactNumber(person.storyCount)} ${t('tabWorks')}`
                      : ''}
                  </Text>
                </Pressable>
              </Link>
              {person.id !== user?.id && person.id !== profile.id && (
                <Pressable
                  onPress={() => void togglePerson(person)}
                  disabled={busy}
                  style={[
                    styles.followSmall,
                    person.isFollowing && styles.followOn,
                    busy && { opacity: 0.6 },
                  ]}
                >
                  <Text style={[styles.followText, person.isFollowing && styles.followTextOn]}>
                    {person.isFollowing ? t('following') : t('follow')}
                  </Text>
                </Pressable>
              )}
            </View>
          );
        }}
      />
    </Page>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.paper },
  list: { padding: space(4), gap: space(3) },
  header: { flexDirection: 'row', alignItems: 'center', gap: space(3) },
  avatar: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.saffronSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarLetter: { fontSize: 26, fontWeight: '700', color: colors.saffron },
  name: { ...type.title, fontSize: 18 },
  follow: {
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.saffron,
    backgroundColor: colors.saffron,
    paddingVertical: space(2.5),
    alignItems: 'center',
  },
  followSmall: {
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.saffron,
    backgroundColor: colors.saffron,
    paddingHorizontal: space(3),
    paddingVertical: space(1.5),
  },
  followOn: { backgroundColor: 'transparent', borderColor: colors.line },
  followText: { color: colors.solidInk, fontWeight: '700', fontSize: 13 },
  followTextOn: { color: colors.ink },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    padding: space(3),
    gap: space(1),
  },
  person: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space(3),
    backgroundColor: colors.card,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    padding: space(3),
  },
  title: { fontSize: 15, fontWeight: '600', color: colors.ink },
});

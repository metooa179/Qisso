import { useCallback, useEffect, useState } from 'react';
import { Alert, FlatList, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Link, useLocalSearchParams, useRouter } from 'expo-router';
import { roleLabel } from '@qisso/shared';
import type {
  FollowListPage,
  FollowListUser,
  PostView,
  PublicProfileView,
  StorySummary,
} from '@qisso/shared';
import { api, errorMessage } from '../../src/api';
import { BackBar, Page, useUnreadCount } from '../../src/shell';
import { useAuth } from '../../src/auth';
import { usePrefs } from '../../src/prefs';
import { categoryLabel, compactNumber, languageLabel } from '../../src/format';
import { Avatar, Card, Chip, Empty, ErrorNote, Loading, PremiumDiamond } from '../../src/ui';
import { colors, radius, space, type } from '../../src/theme';

type Tab = 'stories' | 'posts' | 'followers' | 'following';

/** ISO country code to its flag emoji; the profile only shows the country. */
function countryFlag(code: string | null): string {
  if (!code || code.length !== 2) return '';
  return String.fromCodePoint(...[...code.toUpperCase()].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

/** Anyone's profile: their published stories, posts, followers and who they follow. */
export default function UserProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const { t, locale } = usePrefs();
  const unread = useUnreadCount();

  const [profile, setProfile] = useState<PublicProfileView | null>(null);
  const [tab, setTab] = useState<Tab>('stories');
  const [stories, setStories] = useState<StorySummary[]>([]);
  const [posts, setPosts] = useState<PostView[]>([]);
  const [people, setPeople] = useState<FollowListUser[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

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
        if (which === 'posts') {
          setPosts(await api.posts(20, id));
        } else if (which === 'stories') {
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
    setPosts([]);
    void loadTab(tab);
  }, [tab, loadTab]);

  /** Follow, unfollow or ask — the server decides which of the three it was. */
  const toggleProfileFollow = async () => {
    if (!profile || busy) return;
    setBusy(true);
    try {
      const body = await api.followUser(profile.id);
      setProfile({
        ...profile,
        isFollowing: body.following,
        isRequested: body.requested,
        followerCount: body.followerCount,
      });
      setNotice(body.requested ? t('requestSent') : '');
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
      const body = await api.followUser(person.id);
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

  const confirmBlock = () => {
    Alert.alert(t('block'), t('blockConfirm'), [
      { text: t('cancel'), style: 'cancel' },
      {
        text: t('block'),
        style: 'destructive',
        onPress: () => {
          void api
            .blockUser(id)
            .then(() => router.back())
            .catch((err) => setError(errorMessage(err)));
        },
      },
    ]);
  };

  const openReport = () => {
    Alert.alert(t('reportProfile'), t('reportReason'), [
      {
        text: t('reportReasonAbuse'),
        onPress: () => void report('ABUSE'),
      },
      { text: t('reportReasonSpam'), onPress: () => void report('SPAM') },
      { text: t('reportReasonAdult'), onPress: () => void report('ADULT') },
      { text: t('reportReasonOther'), onPress: () => void report('OTHER') },
      { text: t('cancel'), style: 'cancel' },
    ]);
  };

  const report = async (reason: string) => {
    try {
      await api.reportProfile(id, reason);
      setNotice(t('reportSent'));
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  if (loading) return <Loading />;
  if (!profile) return <Empty title={t('notFoundTitle')} hint={error || t('notFoundHint')} />;

  const canView = profile.canViewContent;
  const tabs: Tab[] = canView ? ['stories', 'posts', 'followers', 'following'] : ['stories'];
  const rows: Array<StorySummary | PostView | FollowListUser> =
    tab === 'stories' ? stories : tab === 'posts' ? posts : people;

  return (
    <Page unread={unread} scroll={false}>
      <BackBar title={t('viewProfile')} />
      <FlatList<StorySummary | PostView | FollowListUser>
        data={rows}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        onEndReached={() => {
          if (cursor && (tab === 'stories' || tab === 'followers' || tab === 'following')) {
            void loadTab(tab, cursor);
          }
        }}
        onEndReachedThreshold={0.4}
        ListHeaderComponent={
          <View style={{ gap: space(3) }}>
            <View style={styles.coverWrap}>
              {profile.coverUrl ? (
                <Image source={{ uri: profile.coverUrl }} style={styles.cover} />
              ) : (
                <View style={[styles.cover, { backgroundColor: colors.saffronSoft }]} />
              )}
              <View style={styles.coverAvatar}>
                <Avatar name={profile.displayName} size={64} />
              </View>
            </View>

            <View style={{ gap: space(0.5) }}>
              <Text style={styles.name}>
                {profile.displayName} {profile.verified ? '✓' : ''}
              </Text>
              {profile.username ? (
                <Text style={type.caption}>@{profile.username}</Text>
              ) : null}
              <Text style={type.caption}>
                {roleLabel(locale, profile.role)}
                {profile.writerBadge ? ` · ${t('writerBatch')}` : ''}
                {profile.country ? ` · ${countryFlag(profile.country)} ${profile.country}` : ''}
                {profile.profileVisibility === 'PRIVATE' ? ` · 🔒 ${t('privateAccount')}` : ''}
              </Text>
              {profile.bio ? <Text style={styles.bio}>{profile.bio}</Text> : null}
              <Text style={type.caption}>
                {compactNumber(profile.followerCount)} {t('followers', { count: profile.followerCount })} ·{' '}
                {compactNumber(profile.followingCount)} {t('following')}
              </Text>
              <Text style={type.caption}>
                {t('readsCount', { count: compactNumber(profile.totalReads) })} ·{' '}
                {t('likesCount', { count: compactNumber(profile.totalLikes) })}
              </Text>
              <Text style={type.caption}>
                {t('joinedOn', { date: profile.joinedAt.slice(0, 10) })}
              </Text>
            </View>

            {!profile.isSelf && (
              <Pressable
                onPress={() => void toggleProfileFollow()}
                disabled={busy}
                accessibilityState={{ selected: profile.isFollowing }}
                style={[
                  styles.follow,
                  (profile.isFollowing || profile.isRequested) && styles.followOn,
                  busy && { opacity: 0.6 },
                ]}
              >
                <Text
                  style={[
                    styles.followText,
                    (profile.isFollowing || profile.isRequested) && styles.followTextOn,
                  ]}
                >
                  {profile.isFollowing
                    ? t('following')
                    : profile.isRequested
                      ? t('requested')
                      : profile.profileVisibility === 'PRIVATE'
                        ? t('requestFollow')
                        : `+ ${t('follow')}`}
                </Text>
              </Pressable>
            )}

            {!profile.isSelf && user ? (
              <View style={{ flexDirection: 'row', gap: space(2) }}>
                <Chip label={t('reportProfile')} onPress={openReport} />
                <Chip label={t('block')} onPress={confirmBlock} />
              </View>
            ) : null}

            {notice ? <Text style={type.caption}>{notice}</Text> : null}

            {canView ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space(2) }}>
                {tabs.map((item) => (
                  <Chip
                    key={item}
                    label={
                      item === 'stories'
                        ? t('tabWorks')
                        : item === 'posts'
                          ? t('tabPosts')
                          : item === 'followers'
                            ? t('followers')
                            : t('following')
                    }
                    active={tab === item}
                    onPress={() => setTab(item)}
                  />
                ))}
              </View>
            ) : (
              <Card>
                <Text style={styles.title}>🔒 {t('profilePrivate')}</Text>
                <Text style={type.caption}>{t('privateProfileHint')}</Text>
                {profile.isRequested ? (
                  <Text style={type.caption}>{t('requested')}</Text>
                ) : null}
              </Card>
            )}
            {error ? <ErrorNote message={error} /> : null}
          </View>
        }
        ListEmptyComponent={
          !canView ? null : tab === 'stories' ? (
            <Empty title={t('noStoriesYet')} hint={t('noStoriesYetHint')} />
          ) : tab === 'posts' ? (
            <Empty title={t('noPostsYet')} hint={t('privateFollowerHint')} />
          ) : (
            <Empty
              title={tab === 'followers' ? t('noFollowersYet') : t('noFollowingYet')}
              hint={t('followListHint')}
            />
          )
        }
        renderItem={({ item }) => {
          if (tab === 'posts') {
            const post = item as PostView;
            return (
              <View style={styles.card}>
                <Text style={styles.postBody}>{post.body}</Text>
                <Text style={type.caption}>
                  {post.createdAt.slice(0, 10)} · {t('likesCount', { count: post.likeCount })}
                </Text>
              </View>
            );
          }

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
  coverWrap: { marginHorizontal: -space(4), marginTop: -space(3) },
  cover: { width: '100%', height: 128 },
  coverAvatar: { marginTop: -32, marginLeft: space(4) },
  bio: { ...type.body, color: colors.ink },
  postBody: { fontSize: 14, lineHeight: 21, color: colors.ink },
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

import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Share } from 'react-native';
import { WRITER_BADGE, hasRole, isStoryReadable, roleLabel } from '@qisso/shared';
import type { MyProfileView, PostView, StorySummary } from '@qisso/shared';
import { api, errorMessage } from '../src/api';
import { useAuth } from '../src/auth';
import { usePrefs } from '../src/prefs';
import { categoryLabel, coinRupees, compactNumber, relativeDate } from '../src/format';
import { Page, useUnreadCount, useBreakpoint } from '../src/shell';
import { Avatar, Button, Card, Cover, Empty, ErrorNote, Loading, SegTabs, Tick } from '../src/ui';
import { colors, radius, serif, space } from '../src/theme';

const WEEKLY_GOAL = 3;

type Tab = 'works' | 'posts' | 'library';
type LibraryRow = StorySummary & { lastReadAt: string; lastChapter: { index: number; title: string } };

export default function ProfileScreen() {
  const router = useRouter();
  const { user, signOut } = useAuth();
  const { t, locale } = usePrefs();
  const unread = useUnreadCount();
  const { phone } = useBreakpoint();

  const [profile, setProfile] = useState<MyProfileView | null>(null);
  const [stories, setStories] = useState<StorySummary[]>([]);
  const [posts, setPosts] = useState<PostView[]>([]);
  const [library, setLibrary] = useState<LibraryRow[]>([]);
  const [tab, setTab] = useState<Tab>('works');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError('');
    try {
      const [nextProfile, nextStories, nextPosts, nextLibrary] = await Promise.all([
        api.myProfile().catch(() => null),
        api.myStories().catch(() => [] as StorySummary[]),
        api.posts(20, user.id).catch(() => [] as PostView[]),
        api.library().catch(() => [] as LibraryRow[]),
      ]);
      setProfile(nextProfile);
      setStories(nextStories);
      setPosts(nextPosts);
      setLibrary(nextLibrary);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!user) {
    return (
      <Page unread={unread}>
        <Empty title={t('profileSignIn')} hint={t('signInCoinsBanner')} />
      </Page>
    );
  }

  const published = stories.filter((story) => isStoryReadable(story.status));
  const isWriter = hasRole(user.role, ['WRITER', 'ADMIN']);
  const reads = isWriter ? (profile?.totalReads ?? 0) : (profile?.readStoryCount ?? 0);
  const coverWidth = phone ? 96 : 118;

  return (
    <Page unread={unread}>
      <Card style={styles.head}>
        <View style={styles.identity}>
          <Avatar name={user.displayName} size={64} />
          <View style={{ flex: 1, gap: space(1) }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space(1.5) }}>
              <Text style={styles.name} numberOfLines={1}>
                {user.displayName}
              </Text>
              {user.verified ? <Tick tier={user.verifiedTier ?? 'SILVER'} size={14} /> : null}
            </View>
            <Text style={styles.role}>
              {roleLabel(locale, user.role)}
              {user.profileVisibility === 'PRIVATE' ? ` · 🔒 ${t('privateAccount')}` : ''}
            </Text>
            {user.username ? <Text style={styles.role}>@{user.username}</Text> : null}
          </View>
        </View>

        <View style={styles.statRow}>
          {[
            { label: t('followers'), value: compactNumber(profile?.followerCount ?? 0) },
            { label: t('following'), value: compactNumber(profile?.followingCount ?? 0) },
            { label: isWriter ? t('readsLabel') : t('storiesReadLabel'), value: compactNumber(reads) },
            { label: t('coins'), value: compactNumber(profile?.coinBalance ?? 0) },
          ].map((stat) => (
            <View key={stat.label} style={styles.stat}>
              <Text style={styles.statValue}>{stat.value}</Text>
              <Text style={styles.statLabel} numberOfLines={1}>
                {stat.label}
              </Text>
            </View>
          ))}
        </View>

        {user.bio ? <Text style={styles.bio}>{user.bio}</Text> : null}

        <View style={styles.headActions}>
          <Button
            label={t('editProfile')}
            variant="ghost"
            compact
            onPress={() => router.push('/edit-profile')}
          />
          <Button label={t('settings')} variant="ghost" compact onPress={() => router.push('/settings')} />
          <Button label={t('wallet')} variant="ghost" compact onPress={() => router.push('/wallet')} />
          <Button label={t('signOut')} variant="quiet" compact onPress={() => void signOut()} />
        </View>
      </Card>

      {error ? <ErrorNote message={error} /> : null}

      {isWriter && profile?.writerStanding ? (
        <View style={[styles.badgeCard, profile.writerStanding.writerBadge && styles.badgeEarned]}>
          <View style={styles.badgeHead}>
            <Text style={styles.badgeTitle}>{t('writerBatch')}</Text>
            {profile.writerStanding.writerBadge ? <Text style={styles.badgeTick}>✓</Text> : null}
          </View>
          <Text style={styles.badgeBody}>
            {profile.writerStanding.writerBadge
              ? t('writerBatchEarned')
              : t('writerBatchProgress', {
                  followers: profile.writerStanding.followers,
                  minFollowers: WRITER_BADGE.minFollowers,
                  views: profile.writerStanding.views,
                  minViews: WRITER_BADGE.minViews,
                })}
          </Text>
          {!profile.writerStanding.writerBadge ? (
            <Text style={styles.badgeRule}>{t('writerBatchRule')}</Text>
          ) : null}
        </View>
      ) : null}

      <View style={styles.menu}>
        {[
          {
            label: t('readerDashboard'),
            value: '',
            go: () => router.push('/dashboard'),
          },
          {
            label: t('myEarnings'),
            value: coinRupees(profile?.lifetimeEarned ?? 0),
            go: () => router.push('/wallet'),
          },
          {
            label: t('activeSubscription'),
            value: profile?.membership.tier
              ? t('daysLeft', {
                  tier: profile.membership.tier,
                  days: profile.membership.daysRemaining ?? 0,
                })
              : t('none'),
            go: () => router.push('/membership'),
          },
          {
            label: t('viewSupporters'),
            value: profile?.supportCoins ? coinRupees(profile.supportCoins) : '',
            go: () => router.push({ pathname: '/user/[id]', params: { id: user.id } }),
          },
          {
            label: t('readingChallenge'),
            value: `${profile?.weekReads ?? 0}/${WEEKLY_GOAL}`,
            go: () => router.push({ pathname: '/user/[id]', params: { id: user.id } }),
          },
          {
            label: t('shareQisso'),
            value: '',
            go: () =>
              void Share.share({
                title: 'Qisso',
                message: t('shareAppText'),
                url: 'https://qisso.app',
              }),
          },
        ].map((row) => (
          <Pressable key={row.label} onPress={row.go} style={styles.menuRow}>
            <Text style={styles.menuLabel}>{row.label}</Text>
            <Text style={styles.menuValue}>{row.value}</Text>
            <Text style={styles.menuChevron}>›</Text>
          </Pressable>
        ))}
      </View>

      <SegTabs
        value={tab}
        onChange={(id) => setTab(id as Tab)}
        tabs={[
          { id: 'works', label: t('tabWorks') },
          { id: 'posts', label: t('tabPosts') },
          { id: 'library', label: t('tabLibrary') },
        ]}
      />

      {loading ? <Loading /> : null}

      {!loading && tab === 'works' ? (
        published.length === 0 ? (
          <Empty title={t('noWorks')} hint={t('noWorksHint')} />
        ) : (
          <View style={styles.grid}>
            {published.map((story) => (
              <Pressable
                key={story.id}
                style={{ width: coverWidth }}
                onPress={() => router.push({ pathname: '/story/[slug]', params: { slug: story.slug } })}
              >
                <Cover story={story} width={coverWidth} />
                <Text style={styles.tileTitle} numberOfLines={2}>
                  {story.title}
                </Text>
                <Text style={styles.tileMeta} numberOfLines={1}>
                  {t('readsCount', { count: compactNumber(story.readCount) })}
                </Text>
              </Pressable>
            ))}
          </View>
        )
      ) : null}

      {!loading && tab === 'posts' ? (
        posts.length === 0 ? (
          <Empty title={t('noPosts')} hint={t('noPostsHint')} />
        ) : (
          <View style={{ gap: space(3) }}>
            {posts.map((post) => (
              <Card key={post.id} style={{ gap: space(2) }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: space(2) }}>
                  <Avatar name={post.author.displayName} size={28} />
                  <Text style={styles.postAuthor}>{post.author.displayName}</Text>
                  <Text style={styles.postWhen}>{relativeDate(post.createdAt)}</Text>
                </View>
                <Text style={styles.postBody}>{post.body}</Text>
              </Card>
            ))}
          </View>
        )
      ) : null}

      {!loading && tab === 'library' ? (
        library.length === 0 ? (
          <Empty title={t('libraryEmpty')} hint={t('libraryEmptyHint')} />
        ) : (
          <View style={{ gap: space(3) }}>
            {library.map((row) => (
              <Pressable
                key={row.id}
                onPress={() => router.push({ pathname: '/story/[slug]', params: { slug: row.slug } })}
                style={styles.row}
              >
                <Cover story={row} width={56} title={false} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.tileTitle} numberOfLines={1}>
                    {row.title}
                  </Text>
                  <Text style={styles.tileMeta} numberOfLines={1}>
                    {categoryLabel(row.categories[0] ?? '')} · {relativeDate(row.lastReadAt)}
                  </Text>
                </View>
              </Pressable>
            ))}
          </View>
        )
      ) : null}
    </Page>
  );
}

const styles = StyleSheet.create({
  badgeCard: {
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    padding: space(3.5),
    gap: space(1.5),
  },
  badgeEarned: { borderColor: colors.gold, backgroundColor: 'rgba(245,179,1,0.10)' },
  badgeHead: { flexDirection: 'row', alignItems: 'center', gap: space(2) },
  badgeTitle: { flex: 1, fontSize: 13, fontWeight: '700', color: colors.text },
  badgeTick: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.bg,
    backgroundColor: colors.gold,
    borderRadius: 999,
    paddingHorizontal: space(1.5),
    paddingVertical: 1,
  },
  badgeBody: { fontSize: 11, color: colors.textSoft, lineHeight: 17 },
  badgeRule: { fontSize: 11, color: colors.dim },
  menu: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    backgroundColor: colors.card,
    overflow: 'hidden',
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space(2),
    paddingHorizontal: space(3.5),
    paddingVertical: space(3),
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  menuLabel: { flex: 1, fontSize: 13, color: colors.text },
  menuValue: { fontSize: 12, color: colors.dim },
  menuChevron: { fontSize: 15, color: colors.dim },
  head: { gap: space(4) },
  identity: { flexDirection: 'row', alignItems: 'center', gap: space(3.5) },
  name: { fontFamily: serif, fontSize: 20, fontWeight: '700', color: colors.text },
  role: { fontSize: 11, color: colors.dim, letterSpacing: 0.6, textTransform: 'uppercase' },
  bio: { fontSize: 13, lineHeight: 19, color: colors.text },
  statRow: { flexDirection: 'row', gap: space(2) },
  stat: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
    paddingVertical: space(2.5),
    borderRadius: radius.md,
    backgroundColor: colors.surfaceAlt,
  },
  statValue: { fontSize: 15, fontWeight: '700', color: colors.text },
  statLabel: { fontSize: 9, color: colors.dim, textTransform: 'uppercase', letterSpacing: 0.6 },
  headActions: { flexDirection: 'row', gap: space(2), flexWrap: 'wrap' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space(3.5) },
  tileTitle: { marginTop: space(1.5), fontSize: 12, fontWeight: '600', color: colors.text },
  tileMeta: { fontSize: 10, color: colors.dim },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space(3),
    padding: space(2.5),
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
  },
  postAuthor: { fontSize: 12, fontWeight: '700', color: colors.text },
  postWhen: { marginLeft: 'auto', fontSize: 10, color: colors.dim },
  postBody: { fontSize: 13, lineHeight: 20, color: colors.textSoft },
});

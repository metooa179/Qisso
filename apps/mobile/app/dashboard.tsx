import { useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Link, useFocusEffect, useRouter } from 'expo-router';
import type { ReaderDashboard } from '@qisso/shared';
import { api, errorMessage } from '../src/api';
import { Page, useUnreadCount } from '../src/shell';
import { useAuth } from '../src/auth';
import { usePrefs } from '../src/prefs';
import { relativeDate } from '../src/format';
import { Cover, Empty, ErrorNote, Loading, SectionHeader } from '../src/ui';
import { colors, radius, serif, space, type } from '../src/theme';

type Dashboard = ReaderDashboard;

function Tile({
  label,
  value,
  hint,
  onPress,
}: {
  label: string;
  value: string;
  hint?: string;
  onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} style={styles.tile}>
      <Text style={styles.tileLabel}>{label}</Text>
      <Text style={styles.tileValue}>{value}</Text>
      {hint ? (
        <Text style={styles.tileHint} numberOfLines={1}>
          {hint}
        </Text>
      ) : null}
    </Pressable>
  );
}

export default function ReaderDashboardScreen() {
  const { user, loading: authLoading } = useAuth();
  const { t } = usePrefs();
  const unread = useUnreadCount();
  const router = useRouter();
  const [data, setData] = useState<Dashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!user) {
      setLoading(false);
      return;
    }
    try {
      setData(await api.readerDashboard());
      setError('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [user]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  function openNotification(href: string | null) {
    if (href === '/membership') router.push('/membership');
    else if (href === '/feed') router.push('/feed');
    else if (href === '/wallet') router.push('/wallet');
    else router.push('/notifications');
  }

  if (loading || authLoading) return <Loading />;

  if (!user) {
    return (
      <View style={styles.center}>
        <Empty title={t('librarySignInTitle')} hint={t('librarySignInHint')} />
      </View>
    );
  }

  const chapters = data?.continueReading ?? [];

  return (
    <Page unread={unread}>
      <View style={styles.head}>
        <Text style={styles.eyebrow}>{t('readerDashboard')}</Text>
        <Text style={styles.headTitle}>
          {t('dashboardGreeting', { name: user.displayName })}
        </Text>
        <Text style={type.caption}>{t('dashboardSubtitle')}</Text>
      </View>

      <View style={{ gap: space(3) }}>
        <ErrorNote message={error} />

        {data ? (
          <>
            <View style={styles.tiles}>
              <Tile
                label={t('dashboardCoins')}
                value={String(data.wallet.coinBalance)}
                hint={t('dashboardCoinsSpent', { coins: data.wallet.lifetimeSpent })}
                onPress={() => router.push('/wallet')}
              />
              <Tile
                label={t('dashboardSubscription')}
                value={data.subscription.tier ?? '—'}
                hint={
                  data.subscription.daysRemaining === null
                    ? t('dashboardNoSubscription')
                    : t('dashboardDaysLeft', { days: data.subscription.daysRemaining })
                }
                onPress={() => router.push('/membership')}
              />
              <Tile
                label={t('library')}
                value={String(data.library.count)}
                onPress={() => router.push('/library')}
              />
              <Tile
                label={t('dashboardPurchased')}
                value={String(data.purchasedChapters.count)}
                hint={t('dashboardCoinsSpent', { coins: data.purchasedChapters.coinsSpent })}
                onPress={() => router.push('/library')}
              />
            </View>

            <View style={{ gap: space(2) }}>
              <SectionHeader
                title={t('continueReading')}
                action={chapters.length > 0 ? t('dashboardSeeAll') : undefined}
                onAction={() => router.push('/library')}
              />
              {chapters.length === 0 ? (
                <Text style={type.caption}>{t('dashboardNothingYet')}</Text>
              ) : (
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <View style={styles.strip}>
                    {chapters.map((item) => (
                      <Link
                        key={item.id}
                        href={{
                          pathname: '/read/[storyId]/[index]',
                          params: { storyId: item.id, index: String(item.lastChapter.index) },
                        }}
                        asChild
                      >
                        <Pressable style={styles.stripCard}>
                          <Cover story={item} width={84} />
                          <Text style={styles.stripTitle} numberOfLines={2}>
                            {item.title}
                          </Text>
                          <Text style={styles.stripMeta}>
                            {t('chapter')} {item.lastChapter.index} · {item.percent}%
                          </Text>
                        </Pressable>
                      </Link>
                    ))}
                  </View>
                </ScrollView>
              )}
            </View>

            <View style={{ gap: space(2) }}>
              <SectionHeader
                title={t('library')}
                action={t('dashboardSeeAll')}
                onAction={() => router.push('/library')}
              />
              {data.library.items.length === 0 ? (
                <Text style={type.caption}>{t('dashboardNothingYet')}</Text>
              ) : (
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <View style={styles.strip}>
                    {data.library.items.map((story) => (
                      <Link
                        key={story.id}
                        href={{ pathname: '/story/[slug]', params: { slug: story.slug } }}
                        asChild
                      >
                        <Pressable style={styles.stripCard}>
                          <Cover story={story} width={84} />
                        </Pressable>
                      </Link>
                    ))}
                  </View>
                </ScrollView>
              )}
            </View>

            <View style={{ gap: space(2) }}>
              <SectionHeader
                title={t('favoritesTitle')}
                action={t('dashboardSeeAll')}
                onAction={() => router.push('/library')}
              />
              {data.favorites.items.length === 0 ? (
                <Text style={type.caption}>{t('dashboardNothingYet')}</Text>
              ) : (
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <View style={styles.strip}>
                    {data.favorites.items.map((story) => (
                      <Link
                        key={story.id}
                        href={{ pathname: '/story/[slug]', params: { slug: story.slug } }}
                        asChild
                      >
                        <Pressable style={styles.stripCard}>
                          <Cover story={story} width={84} />
                        </Pressable>
                      </Link>
                    ))}
                  </View>
                </ScrollView>
              )}
            </View>

            <View style={{ gap: space(2) }}>
              <SectionHeader
                title={t('readingHistory')}
                action={t('dashboardSeeAll')}
                onAction={() => router.push('/library')}
              />
              {data.history.items.length === 0 ? (
                <Text style={type.caption}>{t('dashboardNothingYet')}</Text>
              ) : (
                data.history.items.map((row) => (
                  <Link
                    key={row.chapterId}
                    href={{
                      pathname: '/read/[storyId]/[index]',
                      params: { storyId: row.storyId, index: String(row.chapterIndex) },
                    }}
                    asChild
                  >
                    <Pressable style={styles.row}>
                      <Text style={styles.glyph}>◷</Text>
                      <View style={{ flex: 1, flexBasis: 0 }}>
                        <Text style={styles.rowTitle} numberOfLines={1}>
                          {row.storyTitle}
                        </Text>
                        <Text style={type.caption} numberOfLines={1}>
                          {t('chapter')} {row.chapterIndex} · {row.chapterTitle}
                        </Text>
                      </View>
                      <Text style={styles.rowMeta}>{relativeDate(row.readAt)}</Text>
                    </Pressable>
                  </Link>
                ))
              )}
            </View>

            <View style={{ gap: space(2) }}>
              <SectionHeader title={t('dashboardPurchased')} />
              {data.purchasedChapters.items.length === 0 ? (
                <Text style={type.caption}>{t('dashboardNothingYet')}</Text>
              ) : (
                data.purchasedChapters.items.map((row) => (
                  <Link
                    key={row.chapterId}
                    href={{
                      pathname: '/read/[storyId]/[index]',
                      params: { storyId: row.storyId, index: String(row.chapterIndex) },
                    }}
                    asChild
                  >
                    <Pressable style={styles.row}>
                      <Text style={styles.glyph}>◆</Text>
                      <View style={{ flex: 1, flexBasis: 0 }}>
                        <Text style={styles.rowTitle} numberOfLines={1}>
                          {row.storyTitle}
                        </Text>
                        <Text style={type.caption} numberOfLines={1}>
                          {t('chapter')} {row.chapterIndex} · {row.chapterTitle}
                        </Text>
                      </View>
                      <Text style={styles.rowMeta}>{row.coinsSpent} 🪙</Text>
                    </Pressable>
                  </Link>
                ))
              )}
            </View>

            <View style={styles.card}>
              <View style={styles.walletHead}>
                <View>
                  <Text style={styles.tileLabel}>{t('wallet')}</Text>
                  <Text style={styles.walletBalance}>{data.wallet.coinBalance}</Text>
                  <Text style={type.caption}>{t('dashboardCoins')}</Text>
                </View>
                <View style={{ alignItems: 'flex-end', gap: space(1) }}>
                  <Text style={type.caption}>
                    {t('coinsPurchased')}: {data.wallet.lifetimePurchased}
                  </Text>
                  <Text style={type.caption}>
                    {t('coinsSpent')}: {data.wallet.lifetimeSpent}
                  </Text>
                </View>
              </View>
              {data.coins.items.length === 0 ? (
                <Text style={type.caption}>{t('dashboardNothingYet')}</Text>
              ) : (
                data.coins.items.map((row) => (
                  <View key={row.id} style={styles.ledgerRow}>
                    <Text style={styles.ledgerMeta} numberOfLines={1}>
                      {row.type} · {relativeDate(row.createdAt)}
                    </Text>
                    <Text
                      style={[
                        styles.ledgerAmount,
                        { color: row.delta >= 0 ? colors.leaf : colors.danger },
                      ]}
                    >
                      {row.delta >= 0 ? '+' : ''}
                      {row.delta}
                    </Text>
                  </View>
                ))
              )}
            </View>

            <View style={{ gap: space(2) }}>
              <SectionHeader
                title={t('notifications')}
                action={t('dashboardSeeAll')}
                onAction={() => router.push('/notifications')}
                right={
                  data.notifications.unread > 0 ? (
                    <Text style={styles.unread}>{data.notifications.unread}</Text>
                  ) : undefined
                }
              />
              {data.notifications.items.length === 0 ? (
                <Text style={type.caption}>{t('dashboardNothingYet')}</Text>
              ) : (
                data.notifications.items.map((row) => (
                  <Pressable
                    key={row.id}
                    onPress={() => openNotification(row.href)}
                    style={styles.row}
                  >
                    <Text style={styles.glyph}>✦</Text>
                    <View style={{ flex: 1, flexBasis: 0 }}>
                      <Text style={styles.rowTitle} numberOfLines={1}>
                        {row.title}
                      </Text>
                      {row.body ? (
                        <Text style={type.caption} numberOfLines={1}>
                          {row.body}
                        </Text>
                      ) : null}
                    </View>
                    {row.readAt ? null : <Text style={styles.dot}>•</Text>}
                  </Pressable>
                ))
              )}
            </View>

            <View style={{ gap: space(2) }}>
              <SectionHeader title={t('dashboardFollowing')} />
              {data.followingWriters.items.length === 0 ? (
                <Text style={type.caption}>{t('dashboardNothingYet')}</Text>
              ) : (
                data.followingWriters.items.map((writer) => (
                  <View key={writer.id} style={styles.row}>
                    <Text style={styles.glyph}>✎</Text>
                    <View style={{ flex: 1, flexBasis: 0 }}>
                      <Text style={styles.rowTitle} numberOfLines={1}>
                        {writer.displayName}
                      </Text>
                      <Text style={type.caption} numberOfLines={1}>
                        {writer.latestChapter
                          ? t('dashboardFollowingLatest', {
                              title: writer.latestChapter.storyTitle,
                            })
                          : t('dashboardNoChapterYet')}
                      </Text>
                    </View>
                    {writer.latestChapter ? (
                      <Pressable
                        hitSlop={8}
                        onPress={() =>
                          router.push(
                            `/read/${writer.latestChapter!.storyId}/${writer.latestChapter!.index}`,
                          )
                        }
                      >
                        <Text style={styles.link}>{t('read')}</Text>
                      </Pressable>
                    ) : null}
                  </View>
                ))
              )}
            </View>

            <View style={{ gap: space(2) }}>
              <SectionHeader
                title={t('dashboardRecommended')}
                action={t('dashboardSeeAll')}
                onAction={() => router.push('/for-you')}
              />
              {data.recommendedStories.length === 0 ? (
                <Text style={type.caption}>{t('dashboardNothingYet')}</Text>
              ) : (
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <View style={styles.strip}>
                    {data.recommendedStories.map((item) => (
                      <Link
                        key={item.story.id}
                        href={{ pathname: '/story/[slug]', params: { slug: item.story.slug } }}
                        asChild
                      >
                        <Pressable style={styles.stripCard}>
                          <Cover story={item.story} width={84} />
                        </Pressable>
                      </Link>
                    ))}
                  </View>
                </ScrollView>
              )}
            </View>
          </>
        ) : null}
      </View>
    </Page>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg },
  head: { paddingHorizontal: space(4), paddingTop: space(4), gap: space(1) },
  eyebrow: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.8,
    color: colors.accent,
    textTransform: 'uppercase',
  },
  headTitle: { fontFamily: serif, fontSize: 24, fontWeight: '700', color: colors.text },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
  tile: {
    flexGrow: 1,
    flexBasis: '45%',
    gap: space(1),
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    padding: space(3),
  },
  tileLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1.4,
    color: colors.dim,
    textTransform: 'uppercase',
  },
  tileValue: { fontFamily: serif, fontSize: 22, fontWeight: '700', color: colors.text },
  tileHint: { fontSize: 11, color: colors.faint },
  strip: { flexDirection: 'row', gap: space(2), paddingVertical: space(1) },
  stripCard: { width: 84, gap: space(1) },
  stripTitle: { fontSize: 11, fontWeight: '600', color: colors.text },
  stripMeta: { fontSize: 10, color: colors.dim },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space(3),
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    padding: space(3),
  },
  rowTitle: { fontSize: 14, fontWeight: '600', color: colors.text },
  rowMeta: { fontSize: 11, color: colors.dim },
  glyph: { fontSize: 14, color: colors.accent },
  dot: { fontSize: 14, color: colors.accent },
  link: { fontSize: 12, fontWeight: '700', color: colors.accent },
  unread: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.accentInk,
    backgroundColor: colors.accent,
    borderRadius: radius.pill,
    paddingHorizontal: space(2),
    paddingVertical: 2,
    overflow: 'hidden',
  },
  card: {
    gap: space(2),
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    padding: space(3),
  },
  walletHead: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
  walletBalance: { fontFamily: serif, fontSize: 24, fontWeight: '700', color: colors.gold },
  ledgerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  ledgerMeta: { flex: 1, fontSize: 11, color: colors.muted },
  ledgerAmount: { fontSize: 12, fontWeight: '700' },
});

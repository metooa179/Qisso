import { useCallback, useEffect, useRef, useState } from 'react';
import {
  FlatList,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { ResizeMode, Video } from 'expo-av';
import * as ImagePicker from 'expo-image-picker';
import { Link, useRouter } from 'expo-router';
import { hasRole } from '@qisso/shared';
import type {
  ChatRoomView,
  PostView,
  StorySummary,
  StringKey,
  StringVars,
} from '@qisso/shared';
import { api, errorMessage } from '../src/api';
import { AdBanner } from '../src/ads';
import { useAdRules } from '../src/adConfig';
import { Page } from '../src/shell';
import { useAuth } from '../src/auth';
import { usePrefs } from '../src/prefs';
import { Button, Empty, ErrorNote, Loading, Tick } from '../src/ui';
import { colors, radius, serif, space, type } from '../src/theme';

type Tab = 'posts' | 'works' | 'messages';



/** Short stamps on a feed card: now, 12m, 3h, 2d. */
function relative(
  iso: string,
  t: (key: StringKey, vars?: StringVars) => string,
): string {
  const diff = Date.now() - new Date(iso).getTime();
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return t('justNow');
  if (minutes < 60) return t('minutesShort', { n: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t('hoursShort', { n: hours });
  return t('daysShort', { n: Math.floor(hours / 24) });
}

/** Verified writers get their tier colour; everyone else the brand pair. */
function ringTint(author: { verified?: boolean; verifiedTier?: string | null }) {
  if (!author.verified) return colors.accent;
  if (author.verifiedTier === 'DIAMOND') return '#2aa8e0';
  if (author.verifiedTier === 'GOLD') return '#d9a017';
  return '#9fb0c4';
}

export default function FeedScreen() {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const { t } = usePrefs();
  const feedAdEvery = useAdRules('home-feed').everyN;
  const [tab, setTab] = useState<Tab>('posts');
  const [posts, setPosts] = useState<PostView[]>([]);
  const [rooms, setRooms] = useState<ChatRoomView[]>([]);
  const [communityName, setCommunityName] = useState('');
  const [communityOpen, setCommunityOpen] = useState(false);
  const [communityBusy, setCommunityBusy] = useState(false);
  const [groupOpen, setGroupOpen] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [groupAbout, setGroupAbout] = useState('');
  const [groupRules, setGroupRules] = useState('');
  const [groupBusy, setGroupBusy] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [works, setWorks] = useState<StorySummary[]>([]);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [media, setMedia] = useState<{ url: string; kind: 'image' | 'video' } | null>(null);
  const composerRef = useRef<TextInput | null>(null);
  const [uploading, setUploading] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try {
      const [nextPosts, nextRooms, mine] = await Promise.all([
        api.posts(20),
        api.chatRooms(),
        user ? api.myStories() : Promise.resolve([] as StorySummary[]),
      ]);
      setPosts(nextPosts);
      setRooms(nextRooms);
      setWorks(mine);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [user]);

  // Wait for the stored token before the first request, otherwise the feed 401s.
  useEffect(() => {
    if (authLoading) return;
    void load();
  }, [authLoading, load, user?.id]);

  async function attach(kind: 'image' | 'video') {
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes:
        kind === 'image' ? ImagePicker.MediaTypeOptions.Images : ImagePicker.MediaTypeOptions.Videos,
      quality: 0.7,
      base64: true,
    });
    const asset = picked.canceled ? null : picked.assets[0];
    if (!asset?.base64) return;

    setUploading(true);
    setError('');
    try {
      const uploaded = await api.uploadMedia(
        `data:${asset.mimeType ?? (kind === 'image' ? 'image/jpeg' : 'video/mp4')};base64,${asset.base64}`,
      );
      setMedia({ url: uploaded.url, kind: uploaded.kind });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setUploading(false);
    }
  }

  async function publish() {
    if (!draft.trim() || busy) return;
    setBusy(true);
    try {
      const post = await api.createPost({
        body: draft.trim(),
        ...(media?.kind === 'image' ? { imageUrl: media.url } : {}),
        ...(media?.kind === 'video' ? { videoUrl: media.url } : {}),
      });
      setPosts((current) => [post, ...current]);
      setDraft('');
      setMedia(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function toggleLike(postId: string) {
    try {
      const result = await api.likePost(postId);
      setPosts((current) =>
        current.map((post) =>
          post.id === postId ? { ...post, likedByMe: result.liked, likeCount: result.likeCount } : post,
        ),
      );
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  if (loading) return <Loading />;

  const unread = rooms.reduce((sum, room) => sum + room.unreadCount, 0);
  const canCreateCommunity = hasRole(user?.role, ['CREATOR', 'WRITER', 'ADMIN']);

  async function createCommunity() {
    const name = communityName.trim();
    if (name.length < 3) return;
    setCommunityBusy(true);
    try {
      const room = await api.createRoom({ name });
      setRooms((current) => [room, ...current]);
      setCommunityName('');
      setCommunityOpen(false);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setCommunityBusy(false);
    }
  }
  async function createGroup() {
    const name = groupName.trim();
    if (name.length < 3) return;
    setGroupBusy(true);
    try {
      const room = await api.createRoom({
        name,
        kind: 'GROUP',
        ...(groupAbout.trim() ? { description: groupAbout.trim() } : {}),
        ...(groupRules.trim() ? { rules: groupRules.trim() } : {}),
      });
      setRooms((current) => [room, ...current]);
      setGroupName('');
      setGroupAbout('');
      setGroupRules('');
      setGroupOpen(false);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setGroupBusy(false);
    }
  }

  async function joinByCode() {
    const raw = joinCode.trim();
    if (!raw) return;
    // A pasted link and a bare code both work: take the last path segment.
    const code = raw.split('/').filter(Boolean).pop() ?? raw;
    setGroupBusy(true);
    try {
      const room = await api.joinChatInvite(code);
      setRooms((current) => [room, ...current.filter((row) => row.id !== room.id)]);
      setJoinCode('');
      router.push({ pathname: '/chat/[roomId]', params: { roomId: room.id } });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setGroupBusy(false);
    }
  }

  // One bubble per writer, in feed order, like the web rail.
  const circleAuthors = posts
    .filter(
      (post, index, all) => all.findIndex((other) => other.author.id === post.author.id) === index,
    )
    .slice(0, 8)
    .map((post) => post.author);

  return (
    <Page unread={unread}>
      <View style={styles.head}>
        <Text style={styles.headTitle}>{t('updates')}</Text>
      </View>
      <View style={styles.tabs}>
        {[
          { id: 'posts' as Tab, label: t('feed') },
          { id: 'works' as Tab, label: t('myWorks') },
          { id: 'messages' as Tab, label: t('messages') },
        ].map((item) => (
          <Pressable key={item.id} onPress={() => setTab(item.id)} style={styles.tab}>
            <Text style={[styles.tabText, tab === item.id && styles.tabActive]}>
              {item.label}
              {item.id === 'messages' && unread > 0 ? ` (${unread})` : ''}
            </Text>
            {tab === item.id ? <View style={styles.tabLine} /> : null}
          </Pressable>
        ))}
      </View>

      {tab === 'works' ? (
        <View style={styles.worksPane}>
          <Button label={t('writeNewStory')} onPress={() => router.push('/write')} />
          {works.length === 0 ? (
            <Empty title={t('noWorks')} hint={t('noWorksHint')} />
          ) : (
            <View style={styles.worksGrid}>
              {works.map((story) => (
                <Pressable
                  key={story.id}
                  style={styles.workCard}
                  onPress={() => router.push('/write')}
                >
                  <View style={styles.workCover} />
                  <View style={{ padding: space(2.5) }}>
                    <Text style={styles.workTitle} numberOfLines={1}>
                      {story.title}
                    </Text>
                    <Text style={styles.workMeta}>
                      {t('partsViews', { parts: story.chapterCount, views: story.readCount })}
                    </Text>
                  </View>
                </Pressable>
              ))}
            </View>
          )}
        </View>
      ) : tab === 'posts' ? (
        <FlatList
          data={posts}
          keyExtractor={(post) => post.id}
          contentContainerStyle={styles.list}
          refreshControl={<RefreshControl refreshing={false} onRefresh={load} tintColor={colors.saffron} />}
          ListHeaderComponent={
            <View style={{ gap: space(3) }}>
              {error ? <ErrorNote message={error} /> : null}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.rail}
              >
                <Pressable style={styles.railItem} onPress={() => composerRef.current?.focus()}>
                  <View style={[styles.ring, { backgroundColor: colors.line }]}>
                    <View style={styles.ringInner}>
                      <Text style={styles.ringPlus}>+</Text>
                    </View>
                  </View>
                  <Text style={styles.railLabel} numberOfLines={1}>
                    {t('addPost')}
                  </Text>
                </Pressable>
                {circleAuthors.map((author) => (
                  <Pressable
                    key={author.id}
                    style={styles.railItem}
                    onPress={() =>
                      router.push({ pathname: '/user/[id]', params: { id: author.id } })
                    }
                  >
                    <View style={[styles.ring, { backgroundColor: ringTint(author) }]}>
                      <View style={styles.ringInner}>
                        <Text style={styles.ringLetter}>{author.displayName.slice(0, 1)}</Text>
                      </View>
                    </View>
                    <Text style={styles.railLabel} numberOfLines={1}>
                      {author.displayName.split(' ')[0]}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
              <View style={styles.composer}>
                <TextInput
                  ref={composerRef}
                  value={draft}
                  onChangeText={setDraft}
                  placeholder={t('composerPlaceholder')}
                  placeholderTextColor={colors.inkMuted}
                  multiline
                  style={styles.input}
                />
                {media ? (
                  <View style={styles.mediaPreview}>
                    {media.kind === 'image' ? (
                      <Image source={{ uri: media.url }} style={styles.mediaImage} resizeMode="cover" />
                    ) : (
                      <Video
                        source={{ uri: media.url }}
                        style={styles.mediaImage}
                        useNativeControls
                        resizeMode={ResizeMode.CONTAIN}
                      />
                    )}
                    <Pressable onPress={() => setMedia(null)} style={styles.mediaRemove}>
                      <Text style={styles.mediaRemoveText}>✕</Text>
                    </Pressable>
                  </View>
                ) : null}
                <View style={styles.composerActions}>
                  <Pressable
                    onPress={() => void attach('image')}
                    disabled={uploading || busy}
                    style={styles.attach}
                  >
                    <Text style={styles.attachText}>🖼 {t('photo')}</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => void attach('video')}
                    disabled={uploading || busy}
                    style={styles.attach}
                  >
                    <Text style={styles.attachText}>🎬 {t('video')}</Text>
                  </Pressable>
                  {uploading ? <Text style={type.caption}>{t('uploading')}</Text> : null}
                  <View style={{ flex: 1 }} />
                  <Button
                    label={t('postCta')}
                    onPress={() => void publish()}
                    busy={busy}
                    disabled={!draft.trim() || uploading}
                  />
                </View>
              </View>
            </View>
          }
          ListEmptyComponent={<Empty title={t('noPosts')} hint={t('noPostsHint')} />}
          renderItem={({ item, index }) => (
            <View style={{ gap: space(3) }}>
            <View style={styles.card}>
              <View style={styles.row}>
                <View style={styles.avatar}>
                  <Text style={styles.avatarLetter}>{item.author.displayName.slice(0, 1)}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <View style={styles.row}>
                    <Text style={styles.name}>{item.author.displayName}</Text>
                    {item.author.verified ? <Tick tier={item.author.verifiedTier} size={12} /> : null}
                  </View>
                  <Text style={type.caption}>{relative(item.createdAt, t)}</Text>
                </View>
              </View>
              <Text style={styles.body}>{item.body}</Text>
              {item.videoUrl ? (
                <Video
                  source={{ uri: item.videoUrl }}
                  style={styles.postMedia}
                  useNativeControls
                  resizeMode={ResizeMode.CONTAIN}
                />
              ) : item.imageUrl ? (
                <Image source={{ uri: item.imageUrl }} style={styles.postMedia} resizeMode="cover" />
              ) : null}
              <View style={styles.row}>
                <Pressable onPress={() => void toggleLike(item.id)} style={styles.action}>
                  <Text style={[styles.actionText, item.likedByMe && { color: colors.danger }]}>
                    ♥ {item.likeCount}
                  </Text>
                </Pressable>
                <Text style={styles.actionText}>💬 {item.commentCount}</Text>
              </View>
            </View>
            {(index + 1) % feedAdEvery === 0 ? <AdBanner placement="home-feed" /> : null}
            </View>
          )}
        />
      ) : (
        <ScrollView contentContainerStyle={styles.list}>
          {error ? <ErrorNote message={error} /> : null}
          {groupOpen ? (
            <View style={styles.card}>
              <Text style={styles.name}>{t('groupNew')}</Text>
              <TextInput
                value={groupName}
                onChangeText={setGroupName}
                placeholder={t('groupNamePlaceholder')}
                placeholderTextColor={colors.muted}
                maxLength={60}
                style={styles.input}
              />
              <TextInput
                value={groupAbout}
                onChangeText={setGroupAbout}
                placeholder={t('groupDescription')}
                placeholderTextColor={colors.muted}
                maxLength={300}
                style={styles.input}
              />
              <TextInput
                value={groupRules}
                onChangeText={setGroupRules}
                placeholder={t('groupRulesPlaceholder')}
                placeholderTextColor={colors.muted}
                maxLength={1500}
                multiline
                style={[styles.input, { minHeight: 70, textAlignVertical: 'top' }]}
              />
              <View style={styles.row}>
                <Button
                  label={t('groupCreate')}
                  onPress={() => void createGroup()}
                  disabled={groupBusy || groupName.trim().length < 3}
                />
                <Button label={t('cancel')} onPress={() => setGroupOpen(false)} />
              </View>
            </View>
          ) : (
            <Pressable onPress={() => setGroupOpen(true)} style={styles.card}>
              <Text style={styles.name}>＋ {t('groupNew')}</Text>
            </Pressable>
          )}

          <View style={styles.card}>
            <Text style={styles.name}>{t('groupJoinByLink')}</Text>
            <TextInput
              value={joinCode}
              onChangeText={setJoinCode}
              placeholder={t('groupJoinPlaceholder')}
              placeholderTextColor={colors.muted}
              autoCapitalize="none"
              style={styles.input}
            />
            <Button
              label={t('groupJoin')}
              onPress={() => void joinByCode()}
              disabled={groupBusy || !joinCode.trim()}
            />
          </View>

          {canCreateCommunity ? (
            communityOpen ? (
              <View style={styles.card}>
                <Text style={styles.name}>{t('communityNew')}</Text>
                <TextInput
                  value={communityName}
                  onChangeText={setCommunityName}
                  placeholder={t('communityName')}
                  placeholderTextColor={colors.muted}
                  maxLength={60}
                  style={styles.input}
                />
                <View style={styles.row}>
                  <Button
                    label={t('communityCreate')}
                    onPress={() => void createCommunity()}
                    disabled={communityBusy || communityName.trim().length < 3}
                  />
                  <Button label={t('cancel')} onPress={() => setCommunityOpen(false)} />
                </View>
              </View>
            ) : (
              <Pressable onPress={() => setCommunityOpen(true)} style={styles.card}>
                <Text style={styles.name}>＋ {t('communityNew')}</Text>
              </Pressable>
            )
          ) : null}
          {rooms
            .filter((room) => room.kind === 'SUPERFAN')
            .map((room) => (
              <Pressable
                key={room.id}
                onPress={() => router.push({ pathname: '/chat/[roomId]', params: { roomId: room.id } })}
                style={styles.superfan}
              >
                <Text style={styles.superfanTitle}>👑 {room.name}</Text>
                <Text style={styles.superfanHint}>{t('superfanSubscribed')}</Text>
              </Pressable>
            ))}
          {rooms
            .filter((room) => room.kind !== 'SUPERFAN')
            .map((room) => (
              <Pressable
                key={room.id}
                onPress={() => router.push({ pathname: '/chat/[roomId]', params: { roomId: room.id } })}
                style={styles.card}
              >
                <View style={styles.row}>
                  {room.avatarUrl ? (
                    <Image source={{ uri: room.avatarUrl }} style={styles.avatar} />
                  ) : (
                    <View style={styles.avatar}>
                      <Text style={styles.avatarLetter}>{room.name.slice(0, 1)}</Text>
                    </View>
                  )}
                  <View style={{ flex: 1 }}>
                    <Text style={styles.name}>{room.name}</Text>
                    <Text style={type.caption} numberOfLines={1}>
                      {room.lastMessage?.body ?? room.description ?? t('startConversation')}
                    </Text>
                  </View>
                  {room.unreadCount > 0 ? (
                    <View style={styles.badge}>
                      <Text style={styles.badgeText}>{room.unreadCount}</Text>
                    </View>
                  ) : null}
                </View>
              </Pressable>
            ))}
          {rooms.length === 0 ? <Empty title={t('noChats')} /> : null}
          <Link href="/membership" asChild>
            <Pressable style={styles.superfan}>
              <Text style={styles.superfanTitle}>💎 {t('getMembership')}</Text>
              <Text style={styles.superfanHint}>{t('membershipCtaHint')}</Text>
            </Pressable>
          </Link>
          <Pressable onPress={() => router.push('/calls')} style={styles.callsLink}>
            <Text style={styles.callsLinkText}>📞 {t('callHistory')}</Text>
          </Pressable>
          <Text style={type.caption}>{t('messagesPrivacyNote')}</Text>
          {user ? null : null}
        </ScrollView>
      )}
    </Page>
  );
}

const styles = StyleSheet.create({
  callsLink: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.pill,
    paddingHorizontal: space(3),
    paddingVertical: space(1.5),
  },
  callsLinkText: { color: colors.inkSoft, fontSize: 11 },
  mediaPreview: { marginTop: space(2), borderRadius: radius.md, overflow: 'hidden' },
  mediaImage: { width: '100%', height: 180, backgroundColor: '#000' },
  mediaRemove: {
    position: 'absolute',
    top: space(1),
    right: space(1),
    backgroundColor: 'rgba(0,0,0,0.65)',
    borderRadius: 999,
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mediaRemoveText: { color: '#fff', fontSize: 12 },
  composerActions: { flexDirection: 'row', alignItems: 'center', gap: space(2), marginTop: space(2) },
  attach: { paddingVertical: space(1), paddingHorizontal: space(2), borderRadius: radius.sm },
  attachText: { color: colors.inkMuted, fontSize: 12 },
  postMedia: { width: '100%', height: 200, borderRadius: radius.md, marginTop: space(2) },
  screen: { flex: 1, backgroundColor: colors.paper },
  head: { paddingTop: space(4) },
  headTitle: { fontFamily: serif, fontSize: 26, fontWeight: '700', color: colors.text },
  rail: { gap: space(3), paddingVertical: space(1) },
  railItem: { width: 64, alignItems: 'center', gap: space(1.5) },
  ring: { width: 58, height: 58, borderRadius: 29, padding: 3 },
  ringInner: {
    flex: 1,
    borderRadius: 26,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringPlus: { fontSize: 22, color: colors.accent },
  ringLetter: { fontSize: 18, fontWeight: '600', color: colors.text },
  railLabel: { fontSize: 10, color: colors.textSoft, maxWidth: 62 },
  worksPane: { gap: space(3), paddingTop: space(2) },
  worksGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space(3) },
  workCard: {
    width: '47%',
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    backgroundColor: colors.card,
    overflow: 'hidden',
  },
  workCover: { height: 90, backgroundColor: colors.surfaceAlt },
  workTitle: { fontSize: 13, fontWeight: '600', color: colors.text },
  workMeta: { fontSize: 11, color: colors.dim, marginTop: 2 },
  tabs: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: colors.line },
  tab: { flex: 1, alignItems: 'center', paddingVertical: space(3) },
  tabText: { color: colors.inkMuted, fontSize: 14, fontWeight: '600' },
  tabActive: { color: colors.saffron },
  tabLine: { height: 2, backgroundColor: colors.saffron, alignSelf: 'stretch', marginTop: space(2) },
  list: { padding: space(4), gap: space(3) },
  composer: { backgroundColor: colors.card, borderRadius: radius.md, padding: space(3), gap: space(2) },
  input: { color: colors.ink, fontSize: 14, minHeight: 64, textAlignVertical: 'top' },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    padding: space(3.5),
    gap: space(2),
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: space(2) },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.saffron,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarLetter: { color: '#04191d', fontWeight: '700', fontSize: 15 },
  name: { color: colors.ink, fontWeight: '700', fontSize: 14 },
  body: { color: colors.inkSoft, fontSize: 14, lineHeight: 21 },
  action: { paddingVertical: space(1) },
  actionText: { color: colors.inkMuted, fontSize: 12 },
  superfan: {
    backgroundColor: colors.saffron,
    borderRadius: radius.md,
    padding: space(4),
    gap: space(1),
  },
  superfanTitle: { color: '#04191d', fontWeight: '700', fontSize: 15 },
  superfanHint: { color: '#04191d', fontSize: 12, opacity: 0.8 },
  badge: {
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: colors.danger,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 5,
  },
  badgeText: { color: '#fff', fontSize: 10, fontWeight: '700' },
});

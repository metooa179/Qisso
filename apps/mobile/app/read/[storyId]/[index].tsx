import { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ChapterContent } from '@qisso/shared';
import { api, errorMessage } from '../../../src/api';
import { cacheChapter, cachedChapter } from '../../../src/offline';
import { useAuth } from '../../../src/auth';
import { Button, ErrorNote, Loading } from '../../../src/ui';
import { colors, radius, space } from '../../../src/theme';

/** Remaining wait as hh:mm:ss. */
function countdown(freeAt: string, now: number): string {
  const total = Math.max(0, Math.ceil((new Date(freeAt).getTime() - now) / 1000));
  const parts = [Math.floor(total / 3600), Math.floor((total % 3600) / 60), total % 60];
  return parts.map((part) => String(part).padStart(2, '0')).join(':');
}

export default function ReaderScreen() {
  const { storyId, index } = useLocalSearchParams<{ storyId: string; index: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();

  const [chapter, setChapter] = useState<ChapterContent | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [adBusy, setAdBusy] = useState(false);
  const [fontSize, setFontSize] = useState(17);
  const [now, setNow] = useState(() => Date.now());
  const [offlineCopy, setOfflineCopy] = useState(false);

  const load = useCallback(async () => {
    try {
      const content = await api.getChapter(String(storyId), Number(index));
      setChapter(content);
      if (!content.locked) void cacheChapter(String(storyId), Number(index), content);
    } catch (err) {
      // No network: fall back to the copy this phone saved the last time.
      const cached = await cachedChapter(String(storyId), Number(index));
      if (cached) {
        setChapter(cached);
        setOfflineCopy(true);
      } else {
        setError(errorMessage(err));
      }
    }
  }, [storyId, index]);

  useEffect(() => {
    setChapter(null);
    setError('');
    void load();
  }, [load]);

  useEffect(() => {
    if (!chapter?.locked || !chapter.freeAt) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [chapter?.locked, chapter?.freeAt]);

  // A phone scroll has no cheap percentage; opening the chapter is the signal.
  useEffect(() => {
    if (!chapter || chapter.locked) return;
    void api.saveProgress(String(storyId), { chapterId: chapter.id, percent: 1 }).catch(() => {
      // Offline: the local shelf still has the text, and the server will catch up.
    });
  }, [chapter, storyId]);

  function goToChapter(target: number) {
    router.replace({
      pathname: '/read/[storyId]/[index]',
      params: { storyId: String(storyId), index: String(target) },
    });
  }

  async function unlock() {
    if (!chapter) return;
    if (!user) {
      router.push('/login');
      return;
    }
    setBusy(true);
    try {
      await api.unlockChapter(chapter.id);
      await load();
    } catch (err) {
      Alert.alert('अनलॉक नहीं हो सका', errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function unlockWithAd() {
    if (!chapter) return;
    if (!user) {
      router.push('/login');
      return;
    }
    setAdBusy(true);
    // House rewarded ad: five seconds of attention, same deal as the web reader.
    setTimeout(async () => {
      try {
        await api.unlockChapterWithAd(chapter.id);
        await load();
      } catch (err) {
        Alert.alert('विज्ञापन से अनलॉक नहीं हुआ', errorMessage(err));
      } finally {
        setAdBusy(false);
      }
    }, 5000);
  }

  if (error) return <ErrorNote message={error} />;
  if (!chapter) return <Loading />;

  return (
    <View style={styles.screen}>
      <View style={[styles.topBar, { paddingTop: insets.top + space(2) }]}>
        <Pressable onPress={() => router.back()} hitSlop={12}>
          <Text style={styles.topAction}>← पीछे</Text>
        </Pressable>
        {offlineCopy && <Text style={styles.topMuted}>ऑफ़लाइन कॉपी</Text>}
        <View style={{ flexDirection: 'row', gap: space(2), alignItems: 'center' }}>
          <Pressable onPress={() => setFontSize((size) => Math.max(14, size - 1))} hitSlop={8}>
            <Text style={styles.topAction}>A−</Text>
          </Pressable>
          <Text style={styles.topMuted}>{fontSize}</Text>
          <Pressable onPress={() => setFontSize((size) => Math.min(26, size + 1))} hitSlop={8}>
            <Text style={styles.topAction}>A+</Text>
          </Pressable>
        </View>
      </View>

      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space(12) }]}>
        <Text style={styles.eyebrow}>अध्याय {chapter.index}</Text>
        <Text style={styles.title}>{chapter.title}</Text>
        <View style={styles.rule} />

        {chapter.locked ? (
          <View style={styles.lockBox}>
            <Text style={styles.lockTitle}>यह अध्याय लॉक है</Text>
            <Text style={styles.lockText}>
              {chapter.coinPrice} कॉइन में खोलें और आगे पढ़ें। आपके कॉइन सीधे लेखक की कमाई में जाते हैं।
            </Text>
            <Button
              label={`${chapter.coinPrice} कॉइन में अनलॉक करें`}
              variant="accent"
              onPress={unlock}
              busy={busy}
            />
            {chapter.unlockMethods.includes('AD') ? (
              <Button
                label={adBusy ? 'विज्ञापन चल रहा है…' : 'विज्ञापन देखकर अनलॉक करें'}
                variant="ghost"
                onPress={unlockWithAd}
                busy={adBusy}
              />
            ) : (
              <Text style={styles.lockText}>
                इस लेखक को लेखक बैच मिला है — कहानियाँ विज्ञापन से नहीं खुलतीं।
              </Text>
            )}
            <Text style={styles.lockText}>
              {chapter.freeAt
                ? `या रुकिए — यह अध्याय ${countdown(chapter.freeAt, now)} बाद मुफ़्त खुल जाएगा।`
                : '24 घंटे बाद मुफ़्त पढ़ना है? साइन इन करें।'}
            </Text>
          </View>
        ) : (
          chapter.body
            .split(/\n{2,}/)
            .filter(Boolean)
            .map((paragraph, position) => (
              <Text
                key={position}
                style={[styles.paragraph, { fontSize, lineHeight: fontSize * 1.75 }]}
              >
                {paragraph.trim()}
              </Text>
            ))
        )}

        <View style={styles.nav}>
          {chapter.previousChapterIndex !== null ? (
            <Button
              label="← पिछला"
              variant="ghost"
              onPress={() => goToChapter(chapter.previousChapterIndex as number)}
            />
          ) : (
            <View />
          )}
          {chapter.nextChapterIndex !== null && (
            <Button
              label="अगला अध्याय →"
              onPress={() => goToChapter(chapter.nextChapterIndex as number)}
            />
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#fbf8f3' },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space(4),
    paddingBottom: space(2),
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  topAction: { color: colors.inkSoft, fontSize: 13, fontWeight: '600' },
  topMuted: { color: colors.inkMuted, fontSize: 12 },
  content: { padding: space(5), gap: space(3) },
  eyebrow: { fontSize: 11, letterSpacing: 2, color: colors.inkMuted, textAlign: 'center' },
  title: { fontSize: 24, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  rule: { height: 1, backgroundColor: colors.line, marginVertical: space(2) },
  paragraph: { color: '#241d16' },
  lockBox: {
    backgroundColor: colors.card,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    padding: space(5),
    gap: space(3),
    alignItems: 'center',
  },
  lockTitle: { fontSize: 17, fontWeight: '700', color: colors.ink },
  lockText: { fontSize: 13, color: colors.inkSoft, textAlign: 'center', lineHeight: 20 },
  nav: { flexDirection: 'row', justifyContent: 'space-between', marginTop: space(6) },
});

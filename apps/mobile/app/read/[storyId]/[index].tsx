import { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ChapterContent } from '@qisso/shared';
import { api, errorMessage } from '../../../src/api';
import { useAuth } from '../../../src/auth';
import { Button, ErrorNote, Loading } from '../../../src/ui';
import { colors, radius, space } from '../../../src/theme';

export default function ReaderScreen() {
  const { storyId, index } = useLocalSearchParams<{ storyId: string; index: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();

  const [chapter, setChapter] = useState<ChapterContent | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [fontSize, setFontSize] = useState(17);

  const load = useCallback(async () => {
    try {
      setChapter(await api.getChapter(String(storyId), Number(index)));
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [storyId, index]);

  useEffect(() => {
    setChapter(null);
    setError('');
    void load();
  }, [load]);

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

  if (error) return <ErrorNote message={error} />;
  if (!chapter) return <Loading />;

  return (
    <View style={styles.screen}>
      <View style={[styles.topBar, { paddingTop: insets.top + space(2) }]}>
        <Pressable onPress={() => router.back()} hitSlop={12}>
          <Text style={styles.topAction}>← पीछे</Text>
        </Pressable>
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

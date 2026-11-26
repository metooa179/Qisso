import { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { CATEGORIES, DEFAULT_LOCALE, LANGUAGES, type StorySummary } from '@qisso/shared';
import { api, errorMessage } from '../src/api';
import { useAuth } from '../src/auth';
import { categoryLabel, relativeDate } from '../src/format';
import { Button, Card, Chip, Empty, ErrorNote, Loading } from '../src/ui';
import { colors, radius, space, type } from '../src/theme';

export default function WriteScreen() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();
  const [stories, setStories] = useState<StorySummary[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<{ title: string; description: string; language: string; category: string }>({
    title: '',
    description: '',
    language: DEFAULT_LOCALE,
    category: 'drama',
  });
  const [chapterFor, setChapterFor] = useState<string | null>(null);
  const [chapter, setChapter] = useState({ title: '', body: '', coinPrice: '0' });

  const load = useCallback(async () => {
    if (!user) return;
    try {
      setStories(await api.myStories());
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [user]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  useEffect(() => {
    if (!authLoading && !user) setError('');
  }, [authLoading, user]);

  if (authLoading) return <Loading />;

  if (!user) {
    return (
      <View style={styles.center}>
        <Empty title="लेखक डेस्क के लिए साइन इन करें" hint="अपनी कहानियाँ लिखें और कमाई देखें।" />
        <Button label="साइन इन" onPress={() => router.push('/login')} />
      </View>
    );
  }

  async function createStory() {
    setBusy(true);
    try {
      await api.createStory({ ...form });
      setForm({ title: '', description: '', language: DEFAULT_LOCALE, category: 'drama' });
      setCreating(false);
      await load();
      Alert.alert('कहानी बन गई', 'अब अध्याय जोड़ें।');
    } catch (err) {
      Alert.alert('नहीं बन सकी', errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function addChapter(storyId: string) {
    setBusy(true);
    try {
      await api.createChapter(storyId, {
        title: chapter.title,
        body: chapter.body,
        coinPrice: Number(chapter.coinPrice) || 0,
      });
      setChapter({ title: '', body: '', coinPrice: '0' });
      setChapterFor(null);
      Alert.alert('अध्याय जुड़ गया', 'प्रकाशित करने के लिए वेब डैशबोर्ड खोलें।');
    } catch (err) {
      Alert.alert('नहीं जुड़ा', errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      {error ? <ErrorNote message={error} /> : null}

      <View style={styles.header}>
        <Text style={styles.heading}>आपकी कहानियाँ</Text>
        <Button label={creating ? 'रद्द करें' : '+ नई कहानी'} variant="accent" onPress={() => setCreating(!creating)} />
      </View>

      {creating && (
        <Card style={{ gap: space(2) }}>
          <TextInput
            value={form.title}
            onChangeText={(title) => setForm({ ...form, title })}
            placeholder="शीर्षक"
            placeholderTextColor={colors.inkMuted}
            style={styles.input}
          />
          <TextInput
            value={form.description}
            onChangeText={(description) => setForm({ ...form, description })}
            placeholder="परिचय (10–2000 अक्षर)"
            placeholderTextColor={colors.inkMuted}
            multiline
            style={[styles.input, { minHeight: 80, textAlignVertical: 'top' }]}
          />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space(2) }}>
            {LANGUAGES.map((language) => (
              <Chip
                key={language.code}
                label={language.label}
                active={form.language === language.code}
                onPress={() => setForm({ ...form, language: language.code })}
              />
            ))}
          </ScrollView>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space(2) }}>
            {CATEGORIES.map((category) => (
              <Chip
                key={category.slug}
                label={category.label}
                active={form.category === category.slug}
                onPress={() => setForm({ ...form, category: category.slug })}
              />
            ))}
          </ScrollView>
          <Button
            label="कहानी बनाएँ"
            onPress={createStory}
            busy={busy}
            disabled={form.title.trim().length < 2 || form.description.trim().length < 10}
          />
        </Card>
      )}

      {stories.length === 0 && !creating ? (
        <Empty title="अभी कोई कहानी नहीं" hint="पहली कहानी लिखकर शुरुआत करें।" />
      ) : (
        stories.map((story) => (
          <Card key={story.id} style={{ gap: space(2) }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space(2) }}>
              <View style={{ flex: 1 }}>
                <Text style={styles.storyTitle}>{story.title}</Text>
                <Text style={type.caption}>
                  {categoryLabel(story.category)} · {story.chapterCount} अध्याय ·{' '}
                  {relativeDate(story.publishedAt ?? story.updatedAt)}
                </Text>
              </View>
              <Text style={[styles.badge, story.status === 'PUBLISHED' ? styles.badgeLive : styles.badgeDraft]}>
                {story.status === 'PUBLISHED' ? 'लाइव' : 'ड्राफ़्ट'}
              </Text>
            </View>

            {chapterFor === story.id ? (
              <View style={{ gap: space(2) }}>
                <TextInput
                  value={chapter.title}
                  onChangeText={(title) => setChapter({ ...chapter, title })}
                  placeholder="अध्याय का शीर्षक"
                  placeholderTextColor={colors.inkMuted}
                  style={styles.input}
                />
                <TextInput
                  value={chapter.body}
                  onChangeText={(body) => setChapter({ ...chapter, body })}
                  placeholder="पाठ…"
                  placeholderTextColor={colors.inkMuted}
                  multiline
                  style={[styles.input, { minHeight: 110, textAlignVertical: 'top' }]}
                />
                <TextInput
                  value={chapter.coinPrice}
                  onChangeText={(coinPrice) => setChapter({ ...chapter, coinPrice })}
                  placeholder="कॉइन कीमत (0 = मुफ़्त)"
                  placeholderTextColor={colors.inkMuted}
                  keyboardType="number-pad"
                  style={styles.input}
                />
                <Button
                  label="अध्याय जोड़ें"
                  onPress={() => addChapter(story.id)}
                  busy={busy}
                  disabled={chapter.title.trim().length < 1 || chapter.body.trim().length < 20}
                />
              </View>
            ) : (
              <Pressable onPress={() => setChapterFor(story.id)}>
                <Text style={styles.link}>+ अध्याय जोड़ें</Text>
              </Pressable>
            )}
          </Card>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.paper },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.paper },
  content: { padding: space(4), gap: space(3), paddingBottom: space(10) },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  heading: { fontSize: 20, fontWeight: '700', color: colors.ink },
  input: {
    backgroundColor: colors.paper,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.sm,
    paddingHorizontal: space(3),
    paddingVertical: space(2.5),
    fontSize: 14,
    color: colors.ink,
  },
  storyTitle: { fontSize: 16, fontWeight: '600', color: colors.ink },
  badge: { fontSize: 10, fontWeight: '700', paddingHorizontal: space(2), paddingVertical: 2, borderRadius: 999, overflow: 'hidden', height: 20 },
  badgeLive: { backgroundColor: '#e3f2e8', color: colors.leaf },
  badgeDraft: { backgroundColor: '#efe9e0', color: colors.inkMuted },
  link: { color: colors.saffron, fontSize: 13, fontWeight: '600' },
});

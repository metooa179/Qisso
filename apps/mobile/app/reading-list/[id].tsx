import { useCallback, useEffect, useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { Link, useLocalSearchParams, useRouter } from 'expo-router';
import { storyStatusLabel } from '@qisso/shared';
import { api, errorMessage } from '../../src/api';
import { Page, useUnreadCount } from '../../src/shell';
import { usePrefs } from '../../src/prefs';
import { relativeDate } from '../../src/format';
import { Button, Cover, Empty, ErrorNote, Field, Loading } from '../../src/ui';
import { colors, radius, serif, space, type } from '../../src/theme';

type ListView = Awaited<ReturnType<typeof api.readingList>>;

export default function ReadingListScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const { t, locale } = usePrefs();
  const router = useRouter();
  const unread = useUnreadCount();
  const [view, setView] = useState<ListView | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const data = await api.readingList(id);
      setView(data);
      setName(data.list.name);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function rename() {
    const next = name.trim();
    if (!view || !next || next === view.list.name) return;
    setBusy('rename');
    try {
      const list = await api.updateReadingList(view.list.id, { name: next });
      setView((current) => (current ? { ...current, list } : current));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  function removeList() {
    if (!view) return;
    Alert.alert(t('readingListDelete'), t('readingListDeleteConfirm'), [
      { text: t('cancel'), style: 'cancel' },
      {
        text: t('readingListDelete'),
        style: 'destructive',
        onPress: () => {
          void (async () => {
            try {
              await api.deleteReadingList(view.list.id);
              router.back();
            } catch (err) {
              setError(errorMessage(err));
            }
          })();
        },
      },
    ]);
  }

  async function removeStory(storyId: string) {
    if (!view) return;
    setBusy(storyId);
    try {
      const { itemCount } = await api.removeFromReadingList(view.list.id, storyId);
      setView((current) =>
        current
          ? {
              list: { ...current.list, itemCount },
              items: current.items.filter((item) => item.story.id !== storyId),
            }
          : current,
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  if (loading) return <Loading />;

  return (
    <Page unread={unread}>
      <View style={styles.head}>
        <Text style={styles.eyebrow}>{t('readingListsTitle')}</Text>
        <Text style={styles.headTitle} numberOfLines={1}>
          {view?.list.name ?? t('readingListEmpty')}
        </Text>
        {view ? (
          <Text style={type.caption}>
            {t('readingListCount', { count: view.list.itemCount })}
            {view.list.description ? ` · ${view.list.description}` : ''}
          </Text>
        ) : null}
      </View>

      <View style={styles.tools}>
        <Field
          value={name}
          onChangeText={setName}
          placeholder={t('readingListName')}
          maxLength={60}
          style={{ flex: 1 }}
        />
        <Button
          label={t('save')}
          onPress={() => void rename()}
          busy={busy === 'rename'}
          compact
        />
        <Button label={t('remove')} onPress={removeList} variant="danger" compact />
      </View>

      {error ? <ErrorNote message={error} /> : null}

      <FlatList
        data={view?.items ?? []}
        keyExtractor={(item) => item.story.id}
        contentContainerStyle={styles.list}
        ListEmptyComponent={<Empty title={t('readingListEmpty')} hint={t('readingListsHint')} />}
        renderItem={({ item }) => (
          <Pressable style={styles.row}>
            <Link
              href={{
                pathname: '/read/[storyId]/[index]',
                params: {
                  storyId: item.story.id,
                  index: String(item.lastChapter?.index ?? 1),
                },
              }}
              asChild
            >
              <Pressable style={styles.rowMain}>
                <Cover story={item.story} width={48} radius={radius.sm} title={false} />
                <View style={{ flex: 1, flexBasis: 0, gap: 2 }}>
                  <Text style={styles.title} numberOfLines={1}>
                    {item.story.title}
                  </Text>
                  <Text style={type.caption} numberOfLines={1}>
                    {storyStatusLabel(locale, item.story.status)}
                    {item.lastChapter
                      ? ` · ${t('libraryProgress', { percent: item.percent })}`
                      : ` · ${t('storyStartReading')}`}
                  </Text>
                  <Text style={styles.meta} numberOfLines={1}>
                    {item.newChapters > 0
                      ? t('libraryNewChapters', { count: item.newChapters })
                      : t('libraryUpToDate')}{' '}
                    · {relativeDate(item.addedAt)}
                  </Text>
                </View>
              </Pressable>
            </Link>
            <Pressable
              onPress={() => void removeStory(item.story.id)}
              disabled={busy === item.story.id}
              hitSlop={10}
            >
              <Text style={styles.removeText}>{t('remove')}</Text>
            </Pressable>
          </Pressable>
        )}
      />
    </Page>
  );
}

const styles = StyleSheet.create({
  head: { paddingHorizontal: space(4), paddingTop: space(4), gap: 2 },
  eyebrow: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.8,
    color: colors.accent,
    textTransform: 'uppercase',
  },
  headTitle: { fontFamily: serif, fontSize: 22, fontWeight: '700', color: colors.text },
  tools: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: space(2),
    paddingHorizontal: space(4),
    paddingTop: space(3),
  },
  list: { padding: space(4), gap: space(2) },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space(3),
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    padding: space(3),
  },
  rowMain: { flexDirection: 'row', alignItems: 'center', gap: space(3), flex: 1, flexBasis: 0 },
  title: { fontSize: 15, fontWeight: '600', color: colors.text },
  meta: { fontSize: 11, color: colors.dim },
  removeText: { fontSize: 12, color: colors.dim },
});

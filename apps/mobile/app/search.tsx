import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import type {
  SearchCategoryHit,
  SearchHistoryEntry,
  SearchPersonHit,
  SearchResponse,
  SearchStoryHit,
  SearchSuggestion,
  SearchTagHit,
  SearchTrendingTerm,
} from '@qisso/shared';
import { api, errorMessage } from '../src/api';
import { useAuth } from '../src/auth';
import { usePrefs } from '../src/prefs';
import { useContentLanguages } from '../src/languages';
import { Page, useUnreadCount } from '../src/shell';
import { Avatar, Card, Chip, Cover, Empty, ErrorNote, Field, Loading, SegTabs } from '../src/ui';
import { colors, radius, serif, space, type } from '../src/theme';

type Tab = 'all' | 'story' | 'writer' | 'user' | 'category' | 'tag';

const SUGGESTION_KEYS = {
  history: 'searchRecent',
  story: 'searchStories',
  writer: 'searchWriters',
  category: 'searchCategories',
  tag: 'searchTags',
  trending: 'searchTrending',
} as const satisfies Record<SearchSuggestion['kind'], string>;

const MATCH_KEYS = {
  title: 'searchMatchedTitle',
  tags: 'searchMatchedTags',
  description: 'searchMatchedDescription',
  author: 'searchMatchedAuthor',
} as const satisfies Record<SearchStoryHit['matchedOn'], string>;

export default function SearchScreen() {
  const { t } = usePrefs();
  const { user } = useAuth();
  const router = useRouter();
  const unread = useUnreadCount();
  const languages = useContentLanguages();

  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<Tab>('all');
  const [language, setLanguage] = useState('');
  const [result, setResult] = useState<SearchResponse | null>(null);
  const [stories, setStories] = useState<SearchStoryHit[]>([]);
  const [people, setPeople] = useState<SearchPersonHit[]>([]);
  const [categories, setCategories] = useState<SearchCategoryHit[]>([]);
  const [tags, setTags] = useState<SearchTagHit[]>([]);
  const [suggestions, setSuggestions] = useState<SearchSuggestion[]>([]);
  const [trending, setTrending] = useState<SearchTrendingTerm[]>([]);
  const [history, setHistory] = useState<SearchHistoryEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // A short pause is enough on a phone; every keystroke would be a request.
  useEffect(() => {
    const handle = setTimeout(() => setQuery(draft.trim()), 400);
    return () => clearTimeout(handle);
  }, [draft]);

  useEffect(() => {
    api
      .searchTrending({ window: 'week', limit: 10 })
      .then(setTrending)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!draft.trim()) {
      setSuggestions([]);
      return;
    }
    let live = true;
    const handle = setTimeout(() => {
      api
        .searchSuggestions({ q: draft, language: language || undefined })
        .then((rows) => live && setSuggestions(rows))
        .catch(() => undefined);
    }, 250);
    return () => {
      live = false;
      clearTimeout(handle);
    };
  }, [draft, language]);

  const loadHistory = useCallback(async () => {
    if (!user) {
      setHistory([]);
      return;
    }
    try {
      setHistory(await api.searchHistory(10));
    } catch {
      setHistory([]);
    }
  }, [user]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory, query]);

  useEffect(() => {
    if (!query) {
      setResult(null);
      setStories([]);
      setPeople([]);
      setCategories([]);
      setTags([]);
      return;
    }
    let live = true;
    setLoading(true);
    setError('');
    const run = async () => {
      if (tab === 'all') {
        const body = await api.search({ q: query, language: language || undefined });
        if (!live) return;
        setResult(body);
        setStories(body.stories.items);
        setPeople([...body.writers.items, ...body.users.items]);
        setCategories(body.categories.items);
        setTags(body.tags.items);
      } else if (tab === 'story') {
        const page = await api.searchStories({ q: query, language: language || undefined, limit: 20 });
        if (!live) return;
        setStories(page.items);
        setPeople([]);
        setCategories([]);
        setTags([]);
      } else if (tab === 'writer' || tab === 'user') {
        const rows = await api.searchPeople({ q: query, kind: tab, limit: 20 });
        if (!live) return;
        setPeople(rows);
        setStories([]);
        setCategories([]);
        setTags([]);
      } else if (tab === 'category') {
        const rows = await api.searchCategories({ q: query, limit: 20 });
        if (!live) return;
        setCategories(rows);
        setStories([]);
        setPeople([]);
        setTags([]);
      } else {
        const rows = await api.searchTags({ q: query, limit: 20 });
        if (!live) return;
        setTags(rows);
        setStories([]);
        setPeople([]);
        setCategories([]);
      }
    };
    run()
      .catch((err: unknown) => live && setError(errorMessage(err)))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [query, tab, language]);

  const tabs = useMemo(
    () => [
      { id: 'all', label: t('searchAll') },
      { id: 'story', label: t('searchStories') },
      { id: 'writer', label: t('searchWriters') },
      { id: 'user', label: t('searchUsers') },
      { id: 'category', label: t('searchCategories') },
      { id: 'tag', label: t('searchTags') },
    ],
    [t],
  );

  const total =
    stories.length + people.length + categories.length + tags.length;

  const pick = (text: string) => {
    setDraft(text);
    setQuery(text.trim());
  };

  const removeHistory = async (id: string) => {
    setHistory((rows) => rows.filter((row) => row.id !== id));
    await api.deleteSearchHistory(id).catch(() => undefined);
  };

  const clearHistory = async () => {
    setHistory([]);
    await api.clearSearchHistory().catch(() => undefined);
  };

  return (
    <Page unread={unread}>
      <Text style={styles.title}>{t('searchTitle')}</Text>
      <Field
        value={draft}
        onChangeText={setDraft}
        placeholder={t('searchPlaceholder')}
        autoCapitalize="none"
        maxLength={120}
      />

      {draft.trim().length > 0 && suggestions.length > 0 && (
        <Card style={styles.suggestCard}>
          <Text style={styles.suggestLabel}>{t('searchSuggestions')}</Text>
          {suggestions.map((row) => (
            <Pressable
              key={`${row.kind}-${row.text}`}
              onPress={() => {
                if (row.href) router.push(row.href as Parameters<typeof router.push>[0]);
                else pick(row.text);
              }}
              style={styles.suggestRow}
            >
              <Text style={styles.suggestText} numberOfLines={1}>
                {row.text}
              </Text>
              <Text style={styles.suggestKind}>{t(SUGGESTION_KEYS[row.kind])}</Text>
            </Pressable>
          ))}
        </Card>
      )}

      <SegTabs tabs={tabs} value={tab} onChange={(id) => setTab(id as Tab)} />

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
        <Chip label={t('searchAllLanguages')} active={!language} onPress={() => setLanguage('')} />
        {languages.map((row) => (
          <Chip
            key={row.code}
            label={row.label}
            active={language === row.code}
            onPress={() => setLanguage(row.code)}
          />
        ))}
      </ScrollView>

      {error ? <ErrorNote message={error} /> : null}
      {query && loading ? <Loading /> : null}

      {!query && (
        <View style={styles.block}>
          {history.length > 0 && (
            <View style={styles.block}>
              <View style={styles.rowBetween}>
                <Text style={styles.section}>{t('searchRecent')}</Text>
                <Pressable onPress={clearHistory}>
                  <Text style={styles.link}>{t('searchHistoryClear')}</Text>
                </Pressable>
              </View>
              {history.map((row) => (
                <View key={row.id} style={styles.historyRow}>
                  <Pressable style={{ flex: 1 }} onPress={() => pick(row.query)}>
                    <Text style={styles.historyText} numberOfLines={1}>
                      {row.query}
                    </Text>
                  </Pressable>
                  <Pressable onPress={() => removeHistory(row.id)} hitSlop={8}>
                    <Text style={styles.remove}>✕</Text>
                  </Pressable>
                </View>
              ))}
            </View>
          )}

          {trending.length > 0 && (
            <View style={styles.block}>
              <Text style={styles.section}>{t('searchTrending')}</Text>
              <View style={styles.wrap}>
                {trending.map((row) => (
                  <Chip key={row.query} label={row.query} onPress={() => pick(row.query)} />
                ))}
              </View>
            </View>
          )}

          <Empty title={t('searchStartTitle')} hint={t('searchStartHint')} />
        </View>
      )}

      {query && !loading && total === 0 && !error ? (
        <Empty title={t('searchNoResults')} hint={t('searchNoResultsHint')} />
      ) : null}

      {stories.length > 0 && (
        <View style={styles.block}>
          <Text style={styles.section}>{t('searchStories')}</Text>
          <View style={styles.wrap}>
            {stories.map((hit) => (
              <Pressable
                key={hit.story.id}
                onPress={() =>
                  router.push({ pathname: '/story/[slug]', params: { slug: hit.story.slug } })
                }
                style={styles.storyCol}
              >
                <Cover story={hit.story} width={104} />
                <Text style={styles.match} numberOfLines={2}>
                  {t(MATCH_KEYS[hit.matchedOn])}
                  {hit.matchedVia ? ` · ${t('searchViaTerm', { term: hit.matchedVia })}` : ''}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      )}

      {people.length > 0 && (
        <View style={styles.block}>
          <Text style={styles.section}>
            {tab === 'user' ? t('searchUsers') : t('searchWriters')}
          </Text>
          {people.map((row) => (
            <Pressable
              key={row.id}
              onPress={() => router.push({ pathname: '/user/[id]', params: { id: row.id } })}
              style={styles.personRow}
            >
              <Avatar name={row.displayName} size={36} />
              <View style={{ flex: 1 }}>
                <Text style={styles.personName} numberOfLines={1}>
                  {row.displayName}
                </Text>
                <Text style={styles.personMeta} numberOfLines={1}>
                  {row.username ? `@${row.username}` : t(row.role === 'WRITER' ? 'searchWriters' : 'searchUsers')}
                  {row.role === 'WRITER'
                    ? ` · ${t('searchStoriesFound', { count: row.storyCount })}`
                    : ''}
                </Text>
              </View>
            </Pressable>
          ))}
        </View>
      )}

      {categories.length > 0 && (
        <View style={styles.block}>
          <Text style={styles.section}>{t('searchCategories')}</Text>
          <View style={styles.wrap}>
            {categories.map((row) => (
              <Chip key={row.slug} label={`${row.label} · ${row.storyCount}`} onPress={() => pick(row.label)} />
            ))}
          </View>
        </View>
      )}

      {tags.length > 0 && (
        <View style={styles.block}>
          <Text style={styles.section}>{t('searchTags')}</Text>
          <View style={styles.wrap}>
            {tags.map((row) => (
              <Chip key={row.tag} label={`#${row.tag} · ${row.storyCount}`} onPress={() => pick(row.tag)} />
            ))}
          </View>
        </View>
      )}
    </Page>
  );
}

const styles = StyleSheet.create({
  title: { ...type.title, color: colors.text, fontFamily: serif, marginBottom: space(3) },
  block: { gap: space(2), marginTop: space(3) },
  section: { fontSize: 15, fontWeight: '700' as const, color: colors.text, fontFamily: serif },
  rowBetween: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  link: { color: colors.accent, fontSize: 12 },
  chipRow: { gap: space(2), paddingVertical: space(2) },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
  storyCol: { width: 104, gap: space(1) },
  match: { color: colors.dim, fontSize: 10 },
  personRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space(2.5),
    paddingVertical: space(2),
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  personName: { color: colors.text, fontSize: 14, fontWeight: '600' },
  personMeta: { color: colors.dim, fontSize: 11, marginTop: 2 },
  suggestCard: { gap: space(1), paddingVertical: space(2), marginTop: space(2) },
  suggestLabel: { color: colors.dim, fontSize: 10, letterSpacing: 0.6, textTransform: 'uppercase' },
  suggestRow: { flexDirection: 'row', alignItems: 'center', gap: space(2), paddingVertical: space(1.5) },
  suggestText: { flex: 1, color: colors.text, fontSize: 13 },
  suggestKind: { color: colors.faint, fontSize: 10 },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space(2),
    paddingVertical: space(2),
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
    borderRadius: radius.sm,
  },
  historyText: { color: colors.textSoft, fontSize: 13 },
  remove: { color: colors.faint, fontSize: 12 },
});

import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import type {
  RecommendationFeedView,
  RecommendationRailId,
  RecommendationReason,
  StorySummary,
} from '@qisso/shared';
import { api, errorMessage } from '../src/api';
import { usePrefs } from '../src/prefs';
import { Page, useUnreadCount } from '../src/shell';
import { Button, Card, Cover, Empty, ErrorNote, Loading } from '../src/ui';
import { colors, radius, serif, space, type } from '../src/theme';

const RAIL_TITLES = {
  forYou: 'forYouRailForYou',
  fromHistory: 'forYouRailHistory',
  favoriteCategories: 'forYouRailCategories',
  preferredLanguages: 'forYouRailLanguages',
  trending: 'forYouRailTrending',
  newWriters: 'forYouRailNewWriters',
} as const satisfies Record<RecommendationRailId, string>;

const REASON_LABELS = {
  HISTORY: 'forYouReasonHistory',
  CATEGORY: 'forYouReasonCategory',
  LANGUAGE: 'forYouReasonLanguage',
  TRENDING: 'forYouReasonTrending',
  NEW_WRITER: 'forYouReasonNewWriter',
  POPULAR: 'forYouReasonPopular',
} as const satisfies Record<RecommendationReason, string>;

/** PRD §29: every rail arrives in one call, so the reasons always match the shelf. */
export default function ForYouScreen() {
  const { t } = usePrefs();
  const router = useRouter();
  const unread = useUnreadCount();
  const [view, setView] = useState<RecommendationFeedView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setView(await api.recommendations());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const open = (story: StorySummary) => router.push(`/story/${story.slug}`);

  return (
    <Page unread={unread}>
      <View style={{ gap: space(2) }}>
        <Text style={styles.title}>{t('forYou')}</Text>
        <Text style={styles.hint}>{t('forYouHint')}</Text>
      </View>

      {error ? <ErrorNote message={error} /> : null}
      {loading && !view ? <Loading /> : null}

      {view && view.rails.length === 0 ? (
        <Empty title={t('forYouEmpty')} hint={t('forYouEmptyHint')} />
      ) : null}

      {view?.rails.map((rail) => (
        <View key={rail.id} style={{ gap: space(2.5) }}>
          <Text style={styles.railTitle}>{t(RAIL_TITLES[rail.id])}</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: space(3) }}
          >
            {rail.items.map((item) => (
              <Pressable key={item.story.id} onPress={() => open(item.story)} style={styles.tile}>
                <Cover story={item.story} width={104} />
                <Text style={styles.storyTitle} numberOfLines={2}>
                  {item.story.title}
                </Text>
                <View style={styles.badges}>
                  <Text style={styles.reason}>{t(REASON_LABELS[item.reason])}</Text>
                  {item.newWriter ? <Text style={styles.newWriter}>{t('forYouNewBadge')}</Text> : null}
                </View>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      ))}

      {view && view.disabledRails.length > 0 ? (
        <Text style={styles.disabled}>{t('forYouDisabled')}</Text>
      ) : null}

      <Card>
        <Button label={t('forYouRefresh')} variant="ghost" onPress={() => void load()} busy={loading} />
      </Card>
    </Page>
  );
}

const styles = StyleSheet.create({
  title: { ...type.display, fontFamily: serif },
  hint: { ...type.body },
  railTitle: { ...type.title, fontFamily: serif },
  tile: { width: 104, gap: space(1) },
  storyTitle: { ...type.caption, color: colors.text },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  reason: {
    fontSize: 10,
    color: colors.accent,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.sm,
    paddingHorizontal: 5,
    paddingVertical: 1,
    overflow: 'hidden',
  },
  newWriter: {
    fontSize: 10,
    color: colors.gold,
    borderColor: colors.gold,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.sm,
    paddingHorizontal: 5,
    paddingVertical: 1,
    overflow: 'hidden',
  },
  disabled: { fontSize: 11, color: colors.muted },
});

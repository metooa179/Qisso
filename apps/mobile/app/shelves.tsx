import { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { api, errorMessage } from '../src/api';
import { BackBar, Page, useUnreadCount } from '../src/shell';
import { useShelves } from '../src/categories';
import { usePrefs } from '../src/prefs';
import { categoryLabel } from '../src/format';
import { ErrorNote, Loading } from '../src/ui';
import { colors, radius, space, type } from '../src/theme';

/** Every shelf with its follow state; following is what the ranked feed reads. */
export default function ShelvesScreen() {
  const { t } = usePrefs();
  const shelves = useShelves();
  const unread = useUnreadCount();
  const [followed, setFollowed] = useState<string[]>([]);
  const [busy, setBusy] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const body = await api.followingCategories();
      setFollowed(body.slugs);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toggle = async (slug: string) => {
    if (busy) return;
    setBusy(slug);
    try {
      const body = await api.followCategory(slug);
      setFollowed((current) =>
        body.following ? [...current, slug] : current.filter((item) => item !== slug),
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  };

  if (loading) return <Loading />;

  return (
    <Page unread={unread}>
      <BackBar title={t('yourShelves')} />
      <FlatList
        data={shelves}
        keyExtractor={(item) => item.slug}
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl refreshing={false} onRefresh={load} tintColor={colors.saffron} />
        }
        ListHeaderComponent={
          <View style={{ gap: space(2) }}>
            <Text style={styles.hint}>{t('shelvesFollowHint')}</Text>
            {error ? <ErrorNote message={error} /> : null}
          </View>
        }
        renderItem={({ item }) => {
          const on = followed.includes(item.slug);
          return (
            <View style={styles.row}>
              <Text style={styles.label}>{categoryLabel(item.slug)}</Text>
              <Pressable
                onPress={() => void toggle(item.slug)}
                disabled={busy === item.slug}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                style={[styles.follow, on && styles.followOn, busy === item.slug && { opacity: 0.5 }]}
              >
                <Text style={[styles.followText, on && styles.followTextOn]}>
                  {on ? `✓ ${t('followingShelf')}` : `+ ${t('followShelf')}`}
                </Text>
              </Pressable>
            </View>
          );
        }}
      />
    </Page>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.paper },
  list: { padding: space(4), gap: space(2) },
  hint: { ...type.caption, lineHeight: 18 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space(3),
    paddingVertical: space(2.5),
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  label: { color: colors.ink, fontSize: 15, flexShrink: 1 },
  follow: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.lg,
    paddingHorizontal: space(3),
    paddingVertical: space(1.5),
  },
  followOn: { borderColor: colors.saffron, backgroundColor: colors.saffronSoft },
  followText: { color: colors.ink, fontSize: 12, fontWeight: '600' },
  followTextOn: { color: colors.saffron },
});

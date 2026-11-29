import { useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { api, errorMessage } from '../src/api';
import { BackBar, Page, useUnreadCount } from '../src/shell';
import { useCategories } from '../src/categories';
import { usePrefs } from '../src/prefs';
import { categoryLabel } from '../src/format';
import { ErrorNote, Loading } from '../src/ui';
import { colors, radius, space, type } from '../src/theme';

/** Every shelf with its follow state; following is what the ranked feed reads. */
export default function ShelvesScreen() {
  const { t } = usePrefs();
  const catalogue = useCategories();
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

  const rows = useMemo(
    () =>
      catalogue.groups.flatMap((group) => [
        { kind: 'group' as const, slug: group.slug, label: group.label },
        ...group.categories.map((category) => ({ kind: 'shelf' as const, category })),
      ]),
    [catalogue],
  );

  if (loading) return <Loading />;

  return (
    <Page unread={unread}>
      <BackBar title={t('yourShelves')} />
      <FlatList
        data={rows}
        keyExtractor={(item) => (item.kind === 'group' ? `group:${item.slug}` : item.category.slug)}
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
          if (item.kind === 'group') {
            return <Text style={styles.group}>{item.label}</Text>;
          }
          const on = followed.includes(item.category.slug);
          return (
            <View style={styles.row}>
              <Text style={styles.label}>{categoryLabel(item.category.slug)}</Text>
              <Pressable
                onPress={() => void toggle(item.category.slug)}
                disabled={busy === item.category.slug}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                style={[
                  styles.follow,
                  on && styles.followOn,
                  busy === item.category.slug && { opacity: 0.5 },
                ]}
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
  group: {
    ...type.caption,
    marginTop: space(2),
    letterSpacing: 1,
    textTransform: 'uppercase',
    color: colors.dim,
    fontWeight: '700',
  },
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

import { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import type { CallView } from '@qisso/shared';
import { api, errorMessage } from '../src/api';
import { useCall } from '../src/call';
import { usePrefs } from '../src/prefs';
import { Empty, ErrorNote, Loading } from '../src/ui';
import { colors, radius, space, type } from '../src/theme';
import { relativeDate } from '../src/format';

function duration(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

export default function CallsScreen() {
  const { t } = usePrefs();
  const router = useRouter();
  const { start, phase } = useCall();
  const [items, setItems] = useState<CallView[] | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setItems((await api.callHistory()).items);
    } catch (err) {
      setError(errorMessage(err));
      setItems([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (!items) return <Loading />;

  return (
    <View style={styles.screen}>
      <View style={styles.head}>
        <Pressable onPress={() => router.back()} hitSlop={8}>
          <Text style={styles.back}>←</Text>
        </Pressable>
        <Text style={styles.title}>{t('callHistory')}</Text>
      </View>

      {error ? <ErrorNote message={error} /> : null}

      {items.length === 0 ? (
        <Empty title={t('callNoHistory')} />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          contentContainerStyle={{ gap: space(2), paddingVertical: space(3) }}
          renderItem={({ item }) => (
            <View style={styles.row}>
              <View style={{ flex: 1 }}>
                <Text style={styles.name}>{item.peer.displayName}</Text>
                <Text style={type.caption}>
                  {item.kind === 'VIDEO' ? t('callVideo') : t('callAudio')} ·{' '}
                  {item.status === 'MISSED'
                    ? t('callMissed')
                    : item.status === 'DECLINED'
                      ? t('callDeclinedByPeer')
                      : item.durationSec > 0
                        ? duration(item.durationSec)
                        : t('callEnded')}{' '}
                  · {relativeDate(item.createdAt)}
                </Text>
              </View>
              <Pressable
                disabled={phase !== 'idle'}
                onPress={() => void start(item.peer.id, item.kind, item.roomId ?? undefined)}
                style={styles.callBack}
              >
                <Text style={styles.callBackText}>
                  {item.kind === 'VIDEO' ? '🎥' : '📞'} {t('callBack')}
                </Text>
              </Pressable>
            </View>
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.paper, padding: space(4) },
  head: { flexDirection: 'row', alignItems: 'center', gap: space(3), paddingBottom: space(2) },
  back: { fontSize: 22, color: colors.ink },
  title: { ...type.title },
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
  name: { fontSize: 15, fontWeight: '600', color: colors.ink },
  callBack: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.pill,
    paddingHorizontal: space(3),
    paddingVertical: space(1.5),
  },
  callBackText: { color: colors.inkSoft, fontSize: 11 },
});

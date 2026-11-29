import { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Link, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { isRtlLanguage, type ChapterContent } from '@qisso/shared';
import { api, errorMessage } from '../../../src/api';
import { AdBanner, useInterstitial, useRewardedAd } from '../../../src/ads';
import { adReason } from '../../../src/adReason';
import { cacheChapter, cachedChapter } from '../../../src/offline';
import { useAuth } from '../../../src/auth';
import { usePrefs } from '../../../src/prefs';
import { Button, Cover, ErrorNote, Loading } from '../../../src/ui';
import { colors, radius, serif, space } from '../../../src/theme';

type ReaderTheme = 'light' | 'sepia' | 'dark';

/** Same papers as the web reader (`.reader-shell[data-reader-theme]`). */
const PAPERS: Record<ReaderTheme, { bg: string; fg: string; muted: string; rule: string }> = {
  light: { bg: '#fdfbf7', fg: '#241c14', muted: '#7b6a58', rule: 'rgba(36,28,20,0.1)' },
  sepia: { bg: '#f3e7d0', fg: '#46331d', muted: '#8a7251', rule: 'rgba(70,51,29,0.14)' },
  dark: { bg: '#0a0b0d', fg: '#e6e9ee', muted: '#8b929d', rule: 'rgba(230,233,238,0.14)' },
};

const THEMES: ReaderTheme[] = ['light', 'sepia', 'dark'];
const SETTINGS_KEY = 'qisso.reader';
const RATING_KEYS = ['ratingWorst', 'ratingOkay', 'ratingFine', 'ratingGood', 'ratingBest'] as const;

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
  const { t } = usePrefs();

  const [chapter, setChapter] = useState<ChapterContent | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [adBusy, setAdBusy] = useState(false);
  const [theme, setTheme] = useState<ReaderTheme>('light');
  const [fontSize, setFontSize] = useState(19);
  const [rating, setRating] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [offlineCopy, setOfflineCopy] = useState(false);

  const paper = PAPERS[theme];

  useEffect(() => {
    void AsyncStorage.getItem(SETTINGS_KEY).then((raw) => {
      if (!raw) return;
      try {
        const saved = JSON.parse(raw) as { theme?: ReaderTheme; fontSize?: number };
        if (saved.theme && THEMES.includes(saved.theme)) setTheme(saved.theme);
        if (typeof saved.fontSize === 'number') setFontSize(Math.min(30, Math.max(15, saved.fontSize)));
      } catch {
        // Corrupt settings fall back to the defaults above.
      }
    });
  }, []);

  useEffect(() => {
    void AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify({ theme, fontSize }));
  }, [theme, fontSize]);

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
    setRating(0);
    void load();
  }, [load]);

  const interstitial = useInterstitial();
  const rewarded = useRewardedAd();

  useEffect(() => {
    if (!chapter || chapter.locked) return;
    void interstitial.maybeShow('chapter-end', String(storyId));
  }, [chapter?.id]);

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
      Alert.alert(t('unlockFailed'), errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function unlockWithAd() {
    if (!chapter) return;
    if (!user) {
      router.push('/login');
      return;
    }
    setAdBusy(true);
    try {
      // The Ad Manager decides whether this reader may unlock with an ad at all.
      const eligibility = await api.adRewardEligibility(chapter.id);
      if (!eligibility.allowed) {
        Alert.alert(t('adUnlockFailed'), adReason(eligibility.reason, t));
        return;
      }
      const completed = await rewarded.show();
      if (!completed) return;
      await api.unlockChapterWithAd(chapter.id);
      await load();
    } catch (err) {
      Alert.alert(t('adUnlockFailed'), errorMessage(err));
    } finally {
      setAdBusy(false);
    }
  }

  async function rate(stars: number) {
    if (!chapter) return;
    if (!user) {
      router.push('/login');
      return;
    }
    setRating(stars);
    try {
      await api.rateStory(chapter.storyId, stars);
    } catch (err) {
      Alert.alert(t('error'), errorMessage(err));
    }
  }

  if (error) return <ErrorNote message={error} />;
  if (!chapter) return <Loading />;

  const isOwnStory = Boolean(user && chapter.author.id === user.id);

  return (
    <View style={[styles.screen, { backgroundColor: paper.bg }]}>
      <View
        style={[
          styles.topBar,
          { paddingTop: insets.top + space(2), borderBottomColor: paper.rule },
        ]}
      >
        <Pressable onPress={() => router.back()} hitSlop={12}>
          <Text style={[styles.topAction, { color: paper.fg }]}>← {t('back')}</Text>
        </Pressable>
        <View style={styles.topRight}>
          <Pressable onPress={() => setFontSize((size) => Math.max(15, size - 1))} hitSlop={8}>
            <Text style={[styles.topAction, { color: paper.fg }]}>A−</Text>
          </Pressable>
          <Text style={[styles.topMuted, { color: paper.muted }]}>{fontSize}</Text>
          <Pressable onPress={() => setFontSize((size) => Math.min(30, size + 1))} hitSlop={8}>
            <Text style={[styles.topAction, { color: paper.fg }]}>A+</Text>
          </Pressable>
          {THEMES.map((value) => (
            <Pressable
              key={value}
              onPress={() => setTheme(value)}
              style={[styles.themePill, theme === value && styles.themePillActive]}
            >
              <Text
                style={[
                  styles.themeText,
                  { color: theme === value ? colors.accentInk : paper.muted },
                ]}
              >
                {t(value)}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space(12) }]}>
        {offlineCopy ? (
          <Text style={[styles.eyebrow, { color: paper.muted }]}>{t('offlineCopy')}</Text>
        ) : null}
        <Text style={[styles.eyebrow, { color: paper.muted }]}>
          {t('chapterEyebrow', { n: chapter.index })}
        </Text>
        <Text style={[styles.title, { color: paper.fg }]}>{chapter.title}</Text>
        <View style={[styles.rule, { backgroundColor: paper.rule }]} />

        {chapter.locked ? (
          <View style={[styles.lockBox, { borderColor: paper.rule }]}>
            <Text style={[styles.lockTitle, { color: paper.fg }]}>{t('chapterLocked')}</Text>
            <Text style={[styles.lockText, { color: paper.muted }]}>
              {t('chapterLockedHint', { n: chapter.coinPrice })}
            </Text>
            <Button
              label={t('unlockForPrice', { n: chapter.coinPrice })}
              variant="accent"
              onPress={unlock}
              busy={busy}
            />
            {chapter.unlockMethods.includes('AD') ? (
              <Button
                label={adBusy ? t('adPlaying') : t('unlockWithAd')}
                variant="ghost"
                onPress={unlockWithAd}
                busy={adBusy}
              />
            ) : (
              <Text style={[styles.lockText, { color: paper.muted }]}>{t('writerBadgeNoAds')}</Text>
            )}
            <Text style={[styles.lockText, { color: paper.muted }]}>
              {chapter.freeAt
                ? t('freeInCountdown', { time: countdown(chapter.freeAt, now) })
                : t('freeAfterSignIn')}
            </Text>
          </View>
        ) : (
          chapter.body
            .split(/\n{2,}/)
            .filter(Boolean)
            .map((paragraph, position) => (
              <Text
                key={position}
                style={[
                  styles.paragraph,
                  {
                    color: paper.fg,
                    fontSize,
                    lineHeight: fontSize * 1.85,
                    textAlign: isRtlLanguage(chapter.language) ? 'right' : 'left',
                    writingDirection: isRtlLanguage(chapter.language) ? 'rtl' : 'ltr',
                  },
                ]}
              >
                {paragraph.trim()}
              </Text>
            ))
        )}

        <AdBanner placement="chapter-end" storyId={String(storyId)} />

        {chapter.nextChapterIndex !== null ? (
          <View style={[styles.endCard, { borderColor: paper.rule }]}>
            <Text style={[styles.endHint, { color: paper.muted }]}>{t('nextChapterHere')}</Text>
            <View style={styles.endRow}>
              <Cover
                story={{ id: chapter.storyId, title: chapter.storyTitle, coverUrl: null, isPremium: false }}
                width={64}
              />
              <View style={{ flex: 1 }}>
                <Text style={[styles.endTitle, { color: paper.fg }]}>{chapter.storyTitle}</Text>
                <Text style={[styles.endAuthor, { color: paper.muted }]}>
                  {chapter.author.displayName}
                </Text>
                <Text style={[styles.endHint, { color: paper.muted }]}>
                  {t('chapter')} {chapter.nextChapterIndex} · {t('nextChapterReady')}
                </Text>
              </View>
            </View>
            <Pressable
              style={styles.endButton}
              onPress={() => goToChapter(chapter.nextChapterIndex as number)}
            >
              <Text style={styles.endButtonText}>{t('readNextChapter')}</Text>
            </Pressable>
          </View>
        ) : (
          <View style={[styles.endCard, { borderColor: paper.rule, alignItems: 'center' }]}>
            <Text style={[styles.endTitle, { color: paper.fg }]}>{t('storyComplete')}</Text>
            <Link href={`/story/${chapter.storySlug}`} asChild>
              <Pressable style={styles.endButton}>
                <Text style={styles.endButtonText}>{t('readMoreStories')}</Text>
              </Pressable>
            </Link>
          </View>
        )}

        {!isOwnStory ? (
          <View style={[styles.endCard, { borderColor: paper.rule }]}>
            <Text style={[styles.endTitle, { color: paper.fg }]}>{t('rateQuestion')}</Text>
            <View style={styles.starsRow}>
              {RATING_KEYS.map((key, position) => (
                <Pressable key={key} onPress={() => void rate(position + 1)} style={styles.starCol}>
                  <Text style={[styles.star, { color: position < rating ? colors.gold : paper.muted }]}>
                    ★
                  </Text>
                  <Text style={[styles.starLabel, { color: paper.muted }]}>{t(key)}</Text>
                </Pressable>
              ))}
            </View>
            <View style={styles.reviewRow}>
              <Link href={`/story/${chapter.storySlug}`} asChild>
                <Pressable>
                  <Text style={[styles.link, { color: colors.accent }]}>{t('seeAllReviews')}</Text>
                </Pressable>
              </Link>
              <Link href={`/story/${chapter.storySlug}`} asChild>
                <Pressable>
                  <Text style={[styles.link, { color: colors.accent }]}>{t('writeReview')}</Text>
                </Pressable>
              </Link>
            </View>
          </View>
        ) : null}

        <View style={styles.nav}>
          {chapter.previousChapterIndex !== null ? (
            <Button
              label={`← ${t('previous')}`}
              variant="ghost"
              onPress={() => goToChapter(chapter.previousChapterIndex as number)}
            />
          ) : (
            <View />
          )}
          {chapter.nextChapterIndex !== null && (
            <Button
              label={`${t('nextChapter')} →`}
              onPress={() => goToChapter(chapter.nextChapterIndex as number)}
            />
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space(2),
    paddingHorizontal: space(4),
    paddingBottom: space(2),
    borderBottomWidth: 1,
  },
  topRight: { flexDirection: 'row', alignItems: 'center', gap: space(1.5) },
  topAction: { fontSize: 13, fontWeight: '600' },
  topMuted: { fontSize: 12 },
  themePill: { paddingHorizontal: space(2), paddingVertical: space(1), borderRadius: 999 },
  themePillActive: { backgroundColor: colors.accent },
  themeText: { fontSize: 11, fontWeight: '600' },
  content: { padding: space(5), gap: space(3) },
  eyebrow: { fontSize: 11, letterSpacing: 2, textAlign: 'center' },
  title: { fontFamily: serif, fontSize: 26, fontWeight: '700', textAlign: 'center' },
  rule: { height: 1, marginVertical: space(2) },
  paragraph: { fontFamily: serif },
  lockBox: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: space(5),
    gap: space(3),
    alignItems: 'center',
  },
  lockTitle: { fontSize: 17, fontWeight: '700' },
  lockText: { fontSize: 13, textAlign: 'center', lineHeight: 20 },
  endCard: { borderRadius: radius.lg, borderWidth: 1, padding: space(4), gap: space(3) },
  endHint: { fontSize: 12 },
  endRow: { flexDirection: 'row', gap: space(3) },
  endTitle: { fontFamily: serif, fontSize: 16, fontWeight: '700' },
  endAuthor: { fontSize: 13, marginTop: space(0.5) },
  endButton: {
    backgroundColor: colors.accent,
    borderRadius: radius.md,
    paddingVertical: space(3),
    alignItems: 'center',
  },
  endButtonText: { fontSize: 14, fontWeight: '700', color: colors.accentInk },
  starsRow: { flexDirection: 'row', justifyContent: 'space-between' },
  starCol: { alignItems: 'center', gap: space(1) },
  star: { fontSize: 26 },
  starLabel: { fontSize: 10 },
  reviewRow: { flexDirection: 'row', gap: space(4) },
  link: { fontSize: 13, fontWeight: '600' },
  nav: { flexDirection: 'row', justifyContent: 'space-between', marginTop: space(6) },
});

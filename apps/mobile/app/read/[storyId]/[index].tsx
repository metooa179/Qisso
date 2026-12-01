import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Link, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  CHAPTER_FEEDBACK_KINDS,
  READER,
  isRtlLanguage,
  type ChapterContent,
  type ChapterFeedbackCounts,
  type ChapterFeedbackKind,
  type ReaderAlign,
  type ReaderBackground,
  type ReaderPolicy,
} from '@qisso/shared';
import { api, errorMessage } from '../../../src/api';
import { AdBanner, useInterstitial, useRewardedAd } from '../../../src/ads';
import { adReason } from '../../../src/adReason';
import { cacheChapter, cachedChapter } from '../../../src/offline';
import { useAuth } from '../../../src/auth';
import { usePrefs } from '../../../src/prefs';
import { Button, Cover, ErrorNote, Loading } from '../../../src/ui';
import { colors, radius, serif, space } from '../../../src/theme';

type ReaderMode = 'light' | 'dark';

/** Same papers as the web reader (`.reader-shell[data-reader-bg]`). */
const PAPERS: Record<ReaderBackground, { bg: string; fg: string; muted: string; rule: string }> = {
  paper: { bg: '#fdfbf7', fg: '#241c14', muted: '#7b6a58', rule: 'rgba(36,28,20,0.1)' },
  cream: { bg: '#f7efe2', fg: '#33261a', muted: '#7c6750', rule: 'rgba(51,38,26,0.12)' },
  sepia: { bg: '#f3e7d0', fg: '#46331d', muted: '#8a7251', rule: 'rgba(70,51,29,0.14)' },
  grey: { bg: '#eef0f2', fg: '#23272b', muted: '#5f6771', rule: 'rgba(35,39,43,0.12)' },
  night: { bg: '#0a0b0d', fg: '#e6e9ee', muted: '#8b929d', rule: 'rgba(230,233,238,0.14)' },
};

const SETTINGS_KEY = 'qisso.reader';
const RATING_KEYS = ['ratingWorst', 'ratingOkay', 'ratingFine', 'ratingGood', 'ratingBest'] as const;
const FEEDBACK_LABELS: Record<ChapterFeedbackKind, 'feedbackLoved' | 'feedbackConfused' | 'feedbackTypo'> = {
  LOVED: 'feedbackLoved',
  CONFUSED: 'feedbackConfused',
  TYPO: 'feedbackTypo',
};
const BACKGROUND_LABELS: Record<ReaderBackground, 'bgPaper' | 'bgCream' | 'bgSepia' | 'bgGrey' | 'bgNight'> = {
  paper: 'bgPaper',
  cream: 'bgCream',
  sepia: 'bgSepia',
  grey: 'bgGrey',
  night: 'bgNight',
};
const SPACING_LABELS: Record<string, 'spacingCompact' | 'spacingNormal' | 'spacingRelaxed'> = {
  '1.6': 'spacingCompact',
  '1.85': 'spacingNormal',
  '2.1': 'spacingRelaxed',
};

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
  const [mode, setMode] = useState<ReaderMode>('light');
  const [background, setBackground] = useState<ReaderBackground>('paper');
  const [fontSize, setFontSize] = useState(19);
  const [lineHeight, setLineHeight] = useState<number>(1.85);
  const [align, setAlign] = useState<ReaderAlign>('left');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [bookmarked, setBookmarked] = useState(false);
  const [feedbackKind, setFeedbackKind] = useState<ChapterFeedbackKind | null>(null);
  const [feedbackBody, setFeedbackBody] = useState('');
  const [feedbackCounts, setFeedbackCounts] = useState<ChapterFeedbackCounts>({
    LOVED: 0,
    CONFUSED: 0,
    TYPO: 0,
  });
  const [feedbackSaved, setFeedbackSaved] = useState(false);
  const [resumePercent, setResumePercent] = useState(0);
  const [rating, setRating] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [offlineCopy, setOfflineCopy] = useState(false);
  const [policy, setPolicy] = useState<ReaderPolicy | null>(null);
  const scrollRef = useRef<ScrollView>(null);
  const viewport = useRef({ height: 0, content: 0 });
  const restoredFor = useRef<string | null>(null);
  const savedPercent = useRef(1);
  // When the previous beat was sent, so the server can report real reading time (§36).
  const lastBeatAt = useRef(Date.now());

  const paper = PAPERS[background];

  useEffect(() => {
    void api.readerPolicy().then(setPolicy).catch(() => {
      // The chapter payload already says whether a copy is allowed.
    });
  }, []);

  useEffect(() => {
    void AsyncStorage.getItem(SETTINGS_KEY).then((raw) => {
      if (!raw) return;
      try {
        const saved = JSON.parse(raw) as {
          theme?: string;
          background?: ReaderBackground;
          fontSize?: number;
          lineHeight?: number;
          align?: ReaderAlign;
        };
        // Pre-§12 saves held a single `theme`; map it onto a paper.
        if (saved.theme === 'dark') {
          setMode('dark');
          setBackground('night');
        } else if (saved.theme === 'sepia') {
          setBackground('sepia');
        }
        if (saved.background && saved.background in PAPERS) {
          setBackground(saved.background);
          setMode(saved.background === 'night' ? 'dark' : 'light');
        }
        if (typeof saved.fontSize === 'number') {
          setFontSize(Math.min(READER.fontMax, Math.max(READER.fontMin, saved.fontSize)));
        }
        if (typeof saved.lineHeight === 'number' && READER.lineHeights.includes(saved.lineHeight as never)) {
          setLineHeight(saved.lineHeight);
        }
        if (saved.align === 'justify' || saved.align === 'left') setAlign(saved.align);
      } catch {
        // Corrupt settings fall back to the defaults above.
      }
    });
  }, []);

  useEffect(() => {
    void AsyncStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ theme: mode, background, fontSize, lineHeight, align }),
    );
  }, [mode, background, fontSize, lineHeight, align]);

  /** The mode switch parks the reader on night paper, and back on the light one. */
  function chooseMode(next: ReaderMode) {
    setMode(next);
    setBackground(next === 'dark' ? 'night' : background === 'night' ? 'paper' : background);
  }

  function chooseBackground(next: ReaderBackground) {
    setBackground(next);
    setMode(next === 'night' ? 'dark' : 'light');
  }

  const load = useCallback(async () => {
    try {
      const content = await api.getChapter(String(storyId), Number(index));
      setChapter(content);
      if (!content.locked) void cacheChapter(String(storyId), Number(index), content);
      setBookmarked(content.isBookmarked);
      setFeedbackKind(content.myFeedback?.kind ?? null);
      setFeedbackBody(content.myFeedback?.body ?? '');
      setFeedbackCounts(content.feedbackCounts);
      setFeedbackSaved(false);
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
    // A new chapter starts at its own top, not where the last one ended.
    scrollRef.current?.scrollTo({ y: 0, animated: false });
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

  /** Scroll position as a percentage, sent at most once per 5% step. */
  function onScroll(event: NativeSyntheticEvent<NativeScrollEvent>) {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    viewport.current = { height: layoutMeasurement.height, content: contentSize.height };
    const scrollable = contentSize.height - layoutMeasurement.height;
    if (scrollable <= 0 || !chapter || chapter.locked) return;
    const percent = Math.min(100, Math.max(1, Math.round((contentOffset.y / scrollable) * 100)));
    if (Math.abs(percent - savedPercent.current) < 5) return;
    savedPercent.current = percent;
    const seconds = Math.max(0, Math.min(600, Math.round((Date.now() - lastBeatAt.current) / 1000)));
    lastBeatAt.current = Date.now();
    void api.saveProgress(String(storyId), { chapterId: chapter.id, percent, seconds }).catch(() => {
      // Offline: the local shelf still has the text, and the server will catch up.
    });
  }

  /** Land the reader back where they stopped, unless they were at the top. */
  useEffect(() => {
    if (!chapter || chapter.locked) return;
    const percent = chapter.progressPercent;
    savedPercent.current = Math.max(1, percent);
    setResumePercent(percent >= 5 ? percent : 0);
    if (percent < 5 || restoredFor.current === chapter.id) return;
    restoredFor.current = chapter.id;
    const timer = setTimeout(() => {
      const scrollable = viewport.current.content - viewport.current.height;
      if (scrollable <= 0) return;
      scrollRef.current?.scrollTo({ y: (percent / 100) * scrollable, animated: false });
    }, 350);
    return () => clearTimeout(timer);
  }, [chapter]);

  async function toggleBookmark() {
    if (!chapter) return;
    if (!user) {
      router.push('/login');
      return;
    }
    try {
      const result = await api.toggleBookmark(chapter.id);
      setBookmarked(result.bookmarked);
    } catch (err) {
      Alert.alert(t('error'), errorMessage(err));
    }
  }

  /** The share sheet is the phone's copy: it can copy, paste into notes, send. */
  async function copyChapter() {
    if (!chapter || !chapter.copyAllowed) return;
    const limit = policy?.copy.maxChars ?? 600;
    try {
      await Share.share({ message: chapter.body.slice(0, limit), title: chapter.title });
    } catch {
      Alert.alert(t('error'), t('copyBlocked'));
    }
  }

  async function saveFeedback() {
    if (!chapter || !feedbackKind) return;
    if (!user) {
      router.push('/login');
      return;
    }
    try {
      const state = await api.sendChapterFeedback(chapter.id, {
        kind: feedbackKind,
        body: feedbackBody.trim() || undefined,
      });
      setFeedbackCounts(state.counts);
      setFeedbackSaved(true);
    } catch (err) {
      Alert.alert(t('error'), errorMessage(err));
    }
  }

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

  /** The network's callback usually lands within a second; give it a few. */
  async function unlockAfterAd(chapterId: string) {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        await api.unlockChapterWithAd(chapterId);
        return;
      } catch (err) {
        const code = (err as { code?: string }).code;
        if (code !== 'ad_verification_pending') throw err;
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
    throw new Error('ad_verification_pending');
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
      // The claim is what AdMob echoes back in its signed callback; without it
      // the reward cannot be tied to this reader and this chapter.
      let ssv: { customData: string; userId: string } | undefined;
      try {
        const claim = await api.adRewardClaim(chapter.id);
        ssv = { customData: claim.nonce, userId: user.id };
      } catch {
        ssv = undefined;
      }
      const completed = await rewarded.show(ssv);
      if (!completed) return;
      await unlockAfterAd(chapter.id);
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
          <Pressable onPress={() => void toggleBookmark()} hitSlop={8}>
            <Text style={[styles.topAction, { color: bookmarked ? colors.accent : paper.muted }]}>
              {bookmarked ? '★' : '☆'}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setSettingsOpen((open) => !open)}
            hitSlop={8}
            accessibilityLabel={t('readerSettings')}
          >
            <Text style={[styles.topAction, { color: paper.fg }]}>Aa</Text>
          </Pressable>
        </View>
      </View>

      {settingsOpen && (
        <View style={[styles.settings, { borderBottomColor: paper.rule }]}>
          <View style={styles.settingsRow}>
            <Text style={[styles.settingsLabel, { color: paper.muted }]}>{t('readerFont')}</Text>
            <View style={styles.settingsGroup}>
              <Pressable
                onPress={() => setFontSize((size) => Math.max(READER.fontMin, size - READER.fontStep))}
                hitSlop={8}
              >
                <Text style={[styles.topAction, { color: paper.fg }]}>A−</Text>
              </Pressable>
              <Text style={[styles.topMuted, { color: paper.muted }]}>{fontSize}</Text>
              <Pressable
                onPress={() => setFontSize((size) => Math.min(READER.fontMax, size + READER.fontStep))}
                hitSlop={8}
              >
                <Text style={[styles.topAction, { color: paper.fg }]}>A+</Text>
              </Pressable>
            </View>
          </View>

          <View style={styles.settingsRow}>
            <Text style={[styles.settingsLabel, { color: paper.muted }]}>{t('readerBackground')}</Text>
            <View style={styles.settingsGroup}>
              {READER.backgrounds.map((value) => (
                <Pressable
                  key={value}
                  onPress={() => chooseBackground(value)}
                  style={[
                    styles.swatch,
                    { backgroundColor: PAPERS[value].bg },
                    background === value && styles.swatchActive,
                  ]}
                  accessibilityLabel={t(BACKGROUND_LABELS[value])}
                />
              ))}
            </View>
          </View>

          <View style={styles.settingsRow}>
            <Text style={[styles.settingsLabel, { color: paper.muted }]}>{t('readerLineSpacing')}</Text>
            <View style={styles.settingsGroup}>
              {READER.lineHeights.map((value) => (
                <Pressable
                  key={value}
                  onPress={() => setLineHeight(value)}
                  style={[styles.themePill, lineHeight === value && styles.themePillActive]}
                >
                  <Text
                    style={[
                      styles.themeText,
                      { color: lineHeight === value ? colors.accentInk : paper.muted },
                    ]}
                  >
                    {t(SPACING_LABELS[String(value)]!)}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>

          <View style={styles.settingsRow}>
            <Text style={[styles.settingsLabel, { color: paper.muted }]}>{t('readerAlign')}</Text>
            <View style={styles.settingsGroup}>
              {(['left', 'justify'] as const).map((value) => (
                <Pressable
                  key={value}
                  onPress={() => setAlign(value)}
                  style={[styles.themePill, align === value && styles.themePillActive]}
                >
                  <Text
                    style={[
                      styles.themeText,
                      { color: align === value ? colors.accentInk : paper.muted },
                    ]}
                  >
                    {t(value === 'left' ? 'alignLeft' : 'alignJustify')}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>

          <View style={styles.settingsRow}>
            <Text style={[styles.settingsLabel, { color: paper.muted }]}>{t('theme')}</Text>
            <View style={styles.settingsGroup}>
              {(['light', 'dark'] as const).map((value) => (
                <Pressable
                  key={value}
                  onPress={() => chooseMode(value)}
                  style={[styles.themePill, mode === value && styles.themePillActive]}
                >
                  <Text
                    style={[
                      styles.themeText,
                      { color: mode === value ? colors.accentInk : paper.muted },
                    ]}
                  >
                    {t(value)}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        </View>
      )}

      <ScrollView
        ref={scrollRef}
        onScroll={onScroll}
        scrollEventThrottle={200}
        onContentSizeChange={(_width, height) => {
          viewport.current.content = height;
        }}
        onLayout={(event) => {
          viewport.current.height = event.nativeEvent.layout.height;
        }}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space(12) }]}
      >
        {offlineCopy ? (
          <Text style={[styles.eyebrow, { color: paper.muted }]}>{t('offlineCopy')}</Text>
        ) : null}
        <Text style={[styles.eyebrow, { color: paper.muted }]}>
          {t('chapterEyebrow', { n: chapter.index })}
        </Text>
        {resumePercent > 0 && (
          <Pressable
            onPress={() => {
              setResumePercent(0);
              scrollRef.current?.scrollTo({ y: 0, animated: true });
            }}
          >
            <Text style={[styles.resumeNote, { color: paper.muted }]}>
              {t('resumeHere')} · {resumePercent}% · {t('startOver')}
            </Text>
          </Pressable>
        )}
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
            {chapter.unlockMethods.includes('AD') && rewarded.available ? (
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
                    lineHeight: fontSize * lineHeight,
                    textAlign: isRtlLanguage(chapter.language)
                      ? 'right'
                      : align === 'justify'
                        ? 'justify'
                        : 'left',
                    writingDirection: isRtlLanguage(chapter.language) ? 'rtl' : 'ltr',
                  },
                ]}
              >
                {paragraph.trim()}
              </Text>
            ))
        )}

        {!chapter.locked ? (
          <Pressable onPress={() => void copyChapter()} style={styles.copyRow}>
            <Text style={[styles.copyText, { color: paper.muted }]}>
              {chapter.copyAllowed ? t('copyChapter') : t('copyOff')}
            </Text>
          </Pressable>
        ) : null}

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

        {!chapter.locked ? (
          <View style={[styles.endCard, { borderColor: paper.rule }]}>
            <Text style={[styles.endTitle, { color: paper.fg }]}>{t('chapterFeedbackTitle')}</Text>
            <Text style={[styles.endHint, { color: paper.muted }]}>{t('chapterFeedbackHint')}</Text>
            <View style={styles.feedbackRow}>
              {CHAPTER_FEEDBACK_KINDS.map((kind) => (
                <Pressable
                  key={kind}
                  onPress={() => setFeedbackKind(kind)}
                  style={[styles.themePill, feedbackKind === kind && styles.themePillActive]}
                >
                  <Text
                    style={[
                      styles.themeText,
                      { color: feedbackKind === kind ? colors.accentInk : paper.muted },
                    ]}
                  >
                    {t(FEEDBACK_LABELS[kind])}
                    {feedbackCounts[kind] > 0 ? ` ${feedbackCounts[kind]}` : ''}
                  </Text>
                </Pressable>
              ))}
            </View>
            {feedbackKind ? (
              <>
                <TextInput
                  value={feedbackBody}
                  onChangeText={setFeedbackBody}
                  placeholder={t('feedbackNotePlaceholder')}
                  placeholderTextColor={paper.muted}
                  maxLength={500}
                  multiline
                  style={[styles.feedbackInput, { color: paper.fg, borderColor: paper.rule }]}
                />
                <Button
                  label={feedbackSaved ? t('feedbackSaved') : t('post')}
                  variant="accent"
                  onPress={() => void saveFeedback()}
                />
              </>
            ) : null}
          </View>
        ) : null}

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
  settings: {
    paddingHorizontal: space(4),
    paddingVertical: space(3),
    gap: space(2),
    borderBottomWidth: 1,
  },
  settingsRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  settingsLabel: { fontSize: 12 },
  settingsGroup: { flexDirection: 'row', alignItems: 'center', gap: space(1.5) },
  swatch: { width: 26, height: 26, borderRadius: 13, borderWidth: 2, borderColor: 'transparent' },
  swatchActive: { borderColor: colors.accent },
  resumeNote: { fontSize: 11, textAlign: 'center' },
  copyRow: { alignItems: 'center', paddingVertical: space(2) },
  copyText: { fontSize: 12, fontWeight: '600' },
  feedbackRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space(1.5) },
  feedbackInput: {
    borderWidth: 1,
    borderRadius: radius.md,
    padding: space(3),
    minHeight: 64,
    fontSize: 13,
    textAlignVertical: 'top',
  },
});

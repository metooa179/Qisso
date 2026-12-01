import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { ADS, type AdPlacement } from '@qisso/shared';
import mobileAds, {
  AdEventType,
  BannerAd,
  BannerAdSize,
  InterstitialAd,
  RewardedAd,
  RewardedAdEventType,
  TestIds,
} from 'react-native-google-mobile-ads';
import { adUnitFor, useAdConfig, useAdRules } from './adConfig';
import { api } from './api';
import { useAuth } from './auth';
import { colors, radius, space } from './theme';

export interface AdBannerProps {
  placement: AdPlacement;
  storyId?: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * Real unit IDs come from the build environment; until they exist the SDK's
 * Google test units are used, which render real ads in test mode and never
 * bill the account. Set EXPO_PUBLIC_ADMOB_* to go live.
 */
/** Build-time fallbacks; an admin-entered unit in the Ad Manager wins. */
const FALLBACK_UNITS: Record<AdPlacement, string> = {
  'home-feed': process.env.EXPO_PUBLIC_ADMOB_HOME_FEED ?? TestIds.BANNER,
  explore: process.env.EXPO_PUBLIC_ADMOB_EXPLORE ?? TestIds.BANNER,
  category: process.env.EXPO_PUBLIC_ADMOB_CATEGORY ?? TestIds.BANNER,
  'story-details': process.env.EXPO_PUBLIC_ADMOB_STORY_DETAILS ?? TestIds.BANNER,
  'chapter-end': process.env.EXPO_PUBLIC_ADMOB_CHAPTER_END ?? TestIds.BANNER,
  rewarded: process.env.EXPO_PUBLIC_ADMOB_REWARDED ?? TestIds.REWARDED,
  'app-open': process.env.EXPO_PUBLIC_ADMOB_APP_OPEN ?? TestIds.INTERSTITIAL,
};

let initialized = false;

function ensureAds() {
  if (initialized) return;
  initialized = true;
  void mobileAds()
    .initialize()
    .catch(() => {
      initialized = false;
    });
}

export function AdBanner({ placement, storyId, style }: AdBannerProps) {
  const { user } = useAuth();
  const config = useAdConfig();
  const rule = useAdRules(placement);
  const adFree = Boolean(user?.adFree) && (config?.settings.premiumExcluded ?? true);
  const reported = useRef(false);
  const [failed, setFailed] = useState(false);
  const unitId = adUnitFor(config, 'admob', placement, 'banner') ?? FALLBACK_UNITS[placement];

  useEffect(() => {
    ensureAds();
  }, []);

  if (adFree || failed || !rule.enabled) return null;

  return (
    <View style={[styles.shell, style]}>
      <Text style={styles.tag}>AD</Text>
      <BannerAd
        unitId={unitId}
        size={BannerAdSize.ANCHORED_ADAPTIVE_BANNER}
        requestOptions={{ requestNonPersonalizedAdsOnly: false }}
        onAdLoaded={() => {
          if (reported.current) return;
          reported.current = true;
          void api
            .recordAdEvent({ placement, storyId, network: 'admob', format: 'banner' })
            .catch(() => undefined);
        }}
        onAdFailedToLoad={() => setFailed(true)}
      />
    </View>
  );
}

let interstitial: InterstitialAd | null = null;
let interstitialReady = false;
let lastShownAt = 0;
let chaptersSinceInterstitial = 0;

function interstitialUnit(config: ReturnType<typeof useAdConfig>) {
  return (
    adUnitFor(config, 'admob', 'chapter-end', 'interstitial') ?? FALLBACK_UNITS['app-open']
  );
}

function loadInterstitial(unitId: string) {
  if (interstitial || interstitialReady) return;
  interstitial = InterstitialAd.createForAdRequest(unitId, {
    requestNonPersonalizedAdsOnly: false,
  });
  interstitial.addAdEventListener(AdEventType.LOADED, () => {
    interstitialReady = true;
  });
  interstitial.addAdEventListener(AdEventType.CLOSED, () => {
    interstitialReady = false;
    interstitial = null;
    loadInterstitial(unitId);
  });
  interstitial.addAdEventListener(AdEventType.ERROR, () => {
    interstitialReady = false;
    interstitial = null;
  });
  interstitial.load();
}

/**
 * Reader-side interstitial gate: one ad every `interstitialEveryNChapters`
 * chapters, never closer together than `interstitialMinGapMs`, and never for
 * readers on the ad-free plan. A miss is silent — the chapter opens anyway.
 */
export function useInterstitial() {
  const { user } = useAuth();
  const config = useAdConfig();
  const rule = useAdRules('chapter-end');
  const adFree = Boolean(user?.adFree) && (config?.settings.premiumExcluded ?? true);
  const cadence = config?.settings.interstitialEveryNChapters ?? ADS.interstitialEveryNChapters;

  useEffect(() => {
    if (!adFree) ensureAds();
  }, [adFree]);

  return {
    ready: interstitialReady,
    async maybeShow(placement: AdPlacement, storyId?: string) {
      if (adFree || !rule.enabled) return false;
      chaptersSinceInterstitial += 1;
      if (chaptersSinceInterstitial < cadence) return false;
      if (Date.now() - lastShownAt < ADS.interstitialMinGapMs) return false;

      chaptersSinceInterstitial = 0;
      lastShownAt = Date.now();
      loadInterstitial(interstitialUnit(config));
      void api
        .recordAdEvent({ placement, storyId, network: 'admob', format: 'interstitial' })
        .catch(() => undefined);

      if (interstitialReady && interstitial) {
        interstitialReady = false;
        await interstitial.show().catch(() => undefined);
        return true;
      }
      // Not cached yet: the chapter opens anyway, the next slot gets the ad.
      return false;
    },
  };
}

/**
 * App-open ad: at most once per launch, and only while the admin keeps the
 * placement on. A failed load is silent so the app never waits on a network.
 */
let appOpenShown = false;

export function useAppOpenAd() {
  const { user } = useAuth();
  const config = useAdConfig();
  const rule = useAdRules('app-open');
  const adFree = Boolean(user?.adFree) && (config?.settings.premiumExcluded ?? true);

  return {
    async show(): Promise<boolean> {
      if (appOpenShown || adFree || !rule.enabled) return false;
      appOpenShown = true;
      ensureAds();
      const unitId = adUnitFor(config, 'admob', 'app-open', 'app_open') ?? FALLBACK_UNITS['app-open'];
      const ad = InterstitialAd.createForAdRequest(unitId, {
        requestNonPersonalizedAdsOnly: false,
      });
      return new Promise<boolean>((resolve) => {
        let settled = false;
        const done = (value: boolean) => {
          if (settled) return;
          settled = true;
          resolve(value);
        };
        ad.addAdEventListener(AdEventType.LOADED, () => {
          void api
            .recordAdEvent({ placement: 'app-open', network: 'admob', format: 'app_open' })
            .catch(() => undefined);
          void ad.show().then(() => done(true)).catch(() => done(false));
        });
        ad.addAdEventListener(AdEventType.CLOSED, () => done(true));
        ad.addAdEventListener(AdEventType.ERROR, () => done(false));
        ad.load();
      });
    },
  };
}

/**
 * Rewarded ad for the "watch an ad, open the chapter" path. Resolves true only
 * when the network actually paid out the reward; a close before that resolves
 * false and the chapter stays locked.
 */
export function useRewardedAd() {
  const { user } = useAuth();
  const config = useAdConfig();
  const rule = useAdRules('rewarded');
  const adFree = Boolean(user?.adFree) && (config?.settings.premiumExcluded ?? true);

  return {
    available: !adFree && rule.enabled,
    async show(ssv?: { customData: string; userId: string }): Promise<boolean> {
      if (adFree || !rule.enabled) return false;
      ensureAds();
      const unitId = adUnitFor(config, 'admob', 'rewarded', 'rewarded') ?? FALLBACK_UNITS.rewarded;
      const ad = RewardedAd.createForAdRequest(unitId, {
        requestNonPersonalizedAdsOnly: false,
        // The claim token travels to AdMob and comes back inside its signed
        // verification callback, which is what actually opens the chapter.
        ...(ssv ? { serverSideVerificationOptions: ssv } : {}),
      });

      return new Promise<boolean>((resolve) => {
        let earned = false;
        const done = (value: boolean) => {
          resolve(value);
        };
        ad.addAdEventListener(RewardedAdEventType.LOADED, () => {
          void ad.show().catch(() => done(false));
        });
        ad.addAdEventListener(RewardedAdEventType.EARNED_REWARD, () => {
          earned = true;
        });
        ad.addAdEventListener(AdEventType.CLOSED, () => done(earned));
        ad.addAdEventListener(AdEventType.ERROR, () => done(false));
        ad.load();
      });
    },
  };
}

const styles = StyleSheet.create({
  shell: {
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    overflow: 'hidden',
    paddingTop: space(1),
    gap: space(1),
  },
  tag: {
    fontSize: 10,
    letterSpacing: 1.2,
    color: colors.muted,
    paddingHorizontal: space(2),
  },
});

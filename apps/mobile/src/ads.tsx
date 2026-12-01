import { useEffect, useRef } from 'react';
import { Pressable, StyleSheet, Text, type StyleProp, type ViewStyle } from 'react-native';
import type { AdPlacement } from '@qisso/shared';
import { useAdConfig, useAdRules } from './adConfig';
import { api } from './api';
import { useAuth } from './auth';
import { usePrefs } from './prefs';
import { colors, radius, space } from './theme';

export interface AdBannerProps {
  placement: AdPlacement;
  storyId?: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * House creative used on web (and anywhere the native AdMob SDK is absent).
 * It keeps the same box, copy and impression tracking as the native banner so
 * layout and reporting behave identically on every platform.
 */
export function AdBanner({ placement, storyId, style }: AdBannerProps) {
  const { t } = usePrefs();
  const { user } = useAuth();
  const config = useAdConfig();
  const rule = useAdRules(placement);
  const adFree = Boolean(user?.adFree) && (config?.settings.premiumExcluded ?? true);
  const reported = useRef(false);

  useEffect(() => {
    if (adFree || reported.current || !rule.enabled) return;
    reported.current = true;
    void api
      .recordAdEvent({ placement, storyId, network: 'adsense', format: 'banner' })
      .catch(() => undefined);
  }, [placement, storyId, adFree, rule.enabled]);

  if (adFree || !rule.enabled) return null;

  return (
    <Pressable
      onPress={() => undefined}
      style={[styles.shell, style]}
      accessibilityRole="none"
      accessibilityLabel={t('ad')}
    >
      <Text style={styles.tag}>{t('ad')}</Text>
      <Text style={styles.copy} numberOfLines={2}>
        {t('adFree')} · Qisso Premium
      </Text>
    </Pressable>
  );
}

/**
 * Interstitials are native-only. Web keeps the reader flow uninterrupted, so the
 * hook is a no-op there and callers stay platform agnostic.
 */
export function useInterstitial() {
  return { ready: false, maybeShow: async (_placement: AdPlacement, _storyId?: string) => false };
}

/** App-open is native-only; the web build opens straight into the feed. */
export function useAppOpenAd() {
  return { show: async () => false };
}

/**
 * House rewarded ad: the reader gives five seconds of attention and the server
 * decides whether that earns the chapter. Native builds use AdMob instead.
 */
/**
 * No ad network runs on web or desktop, so there is nothing to verify and
 * nothing to grant: the rewarded option is hidden and the reader pays in coins,
 * waits for the chapter to free up, or reads it in the native app.
 */
export function useRewardedAd() {
  return {
    available: false,
    show: (_ssv?: { customData: string; userId: string }) => Promise.resolve(false),
  };
}

const styles = StyleSheet.create({
  shell: {
    minHeight: 88,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.line,
    backgroundColor: colors.surface,
    padding: space(3),
    gap: space(1),
    justifyContent: 'center',
  },
  tag: { fontSize: 10, letterSpacing: 1.2, textTransform: 'uppercase', color: colors.muted },
  copy: { fontSize: 13, color: colors.textSoft },
});

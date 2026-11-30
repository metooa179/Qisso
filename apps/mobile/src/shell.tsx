import { useCallback, useEffect, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, usePathname, useRouter, type Href } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { api } from './api';
import { SupportBot } from './SupportBot';
import { useAuth } from './auth';
import { usePrefs } from './prefs';
import { Avatar } from './ui';
import { colors, layout, radius, serif, space } from './theme';

export type Breakpoint = { width: number; phone: boolean; wide: boolean };

/** One source of truth for responsive decisions, mirroring the web tailwind breakpoints. */
export function useBreakpoint(): Breakpoint {
  const { width } = useWindowDimensions();
  return { width, phone: width < layout.breakpoints.sm, wide: width >= layout.breakpoints.md };
}

const TABS: Array<{ path: Href; label: 'home' | 'library' | 'write' | 'updates' | 'profile'; icon: IconName }> = [
  { path: '/', label: 'home', icon: 'home' },
  { path: '/library', label: 'library', icon: 'book' },
  { path: '/write', label: 'write', icon: 'pen' },
  { path: '/feed', label: 'updates', icon: 'bell' },
  { path: '/profile', label: 'profile', icon: 'user' },
];

type IconName = 'home' | 'book' | 'pen' | 'bell' | 'user' | 'search' | 'coin' | 'globe' | 'back';

/** Geometry-drawn icons so the app ships no icon font and stays crisp at any scale. */
function Icon({ name, size = 18, color = colors.muted }: { name: IconName; size?: number; color?: string }) {
  const unit = size / 18;
  const bar = (style: object) => <View style={[{ backgroundColor: color, borderRadius: size }, style]} />;

  if (name === 'home') {
    return (
      <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'flex-end' }}>
        {bar({
          position: 'absolute',
          top: 0.5 * unit,
          width: 11 * unit,
          height: 11 * unit,
          transform: [{ rotate: '45deg' }],
          backgroundColor: 'transparent',
          borderColor: color,
          borderWidth: 1.8 * unit,
          borderBottomWidth: 0,
          borderRightWidth: 0,
        })}
        {bar({ width: 13 * unit, height: 9 * unit, backgroundColor: 'transparent', borderColor: color, borderWidth: 1.8 * unit, borderTopWidth: 0 })}
      </View>
    );
  }
  if (name === 'book') {
    return (
      <View style={{ width: size, height: size, justifyContent: 'center' }}>
        {bar({ width: 13 * unit, height: 12 * unit, backgroundColor: 'transparent', borderColor: color, borderWidth: 1.8 * unit, marginLeft: 2.5 * unit })}
        {bar({ position: 'absolute', left: 2.5 * unit, top: 4 * unit, width: 1.8 * unit, height: 12 * unit })}
      </View>
    );
  }
  if (name === 'pen') {
    return (
      <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        {bar({ width: 3 * unit, height: 14 * unit, transform: [{ rotate: '32deg' }] })}
        {bar({ position: 'absolute', right: 1 * unit, bottom: 1 * unit, width: 3 * unit, height: 3 * unit, borderRadius: 1 })}
      </View>
    );
  }
  if (name === 'bell') {
    return (
      <View style={{ width: size, height: size, alignItems: 'center', paddingTop: 2 * unit }}>
        {bar({ width: 11 * unit, height: 10 * unit, borderTopLeftRadius: 6 * unit, borderTopRightRadius: 6 * unit, borderBottomLeftRadius: 2 * unit, borderBottomRightRadius: 2 * unit, backgroundColor: 'transparent', borderColor: color, borderWidth: 1.7 * unit })}
        {bar({ width: 15 * unit, height: 1.7 * unit, marginTop: 1 * unit })}
        {bar({ width: 3.4 * unit, height: 2 * unit, marginTop: 1.4 * unit, borderBottomLeftRadius: 3, borderBottomRightRadius: 3 })}
      </View>
    );
  }
  if (name === 'user') {
    return (
      <View style={{ width: size, height: size, alignItems: 'center', paddingTop: 2 * unit, gap: 1.4 * unit }}>
        {bar({ width: 6.6 * unit, height: 6.6 * unit, borderRadius: 99 })}
        {bar({ width: 12 * unit, height: 6.4 * unit, borderTopLeftRadius: 8 * unit, borderTopRightRadius: 8 * unit })}
      </View>
    );
  }
  if (name === 'search') {
    return (
      <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        {bar({ width: 10 * unit, height: 10 * unit, borderRadius: 99, backgroundColor: 'transparent', borderColor: color, borderWidth: 1.8 * unit, marginRight: 3 * unit, marginTop: -2 * unit })}
        {bar({ position: 'absolute', right: 2 * unit, bottom: 2.5 * unit, width: 5 * unit, height: 1.8 * unit, transform: [{ rotate: '45deg' }] })}
      </View>
    );
  }
  if (name === 'coin') {
    return (
      <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        {bar({ width: 12 * unit, height: 12 * unit, borderRadius: 99, backgroundColor: 'transparent', borderColor: color, borderWidth: 1.8 * unit })}
        {bar({ width: 1.8 * unit, height: 5 * unit })}
      </View>
    );
  }
  if (name === 'globe') {
    return (
      <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        {bar({ width: 12 * unit, height: 12 * unit, borderRadius: 99, backgroundColor: 'transparent', borderColor: color, borderWidth: 1.7 * unit })}
        {bar({ width: 12 * unit, height: 1.6 * unit, backgroundColor: color })}
        {bar({ width: 5 * unit, height: 12 * unit, borderRadius: 99, backgroundColor: 'transparent', borderColor: color, borderWidth: 1.4 * unit })}
      </View>
    );
  }
  return (
    <View style={{ width: size, height: size, justifyContent: 'center' }}>
      {bar({ width: 8 * unit, height: 1.8 * unit, transform: [{ rotate: '-45deg' }], marginLeft: 2 * unit })}
      {bar({ width: 1.8 * unit, height: 8 * unit, position: 'absolute', left: 3 * unit, top: 4.6 * unit })}
    </View>
  );
}

function round(size: number) {
  return { width: size, height: size, borderRadius: size / 2, alignItems: 'center' as const, justifyContent: 'center' as const };
}

/** Sticky top bar: brand, count pills, and the web's two-tier navigation. */
export function AppHeader({ unread = 0 }: { unread?: number }) {
  const router = useRouter();
  const { user } = useAuth();
  const { t, locale } = usePrefs();
  const coins = useCoinBalance();
  const { wide, phone } = useBreakpoint();
  const pathname = usePathname();

  const activeTab = TABS.find((tab) =>
    tab.path === '/' ? pathname === '/' || pathname === '' : pathname.startsWith(String(tab.path)),
  );

  return (
    <View style={styles.header}>
      <View style={[styles.headerRow, { maxWidth: layout.maxWidth }]}>
        <Pressable onPress={() => router.push('/')} hitSlop={6}>
          <Text style={styles.brand}>{t('appName')}</Text>
        </Pressable>

        {wide ? (
          <Pressable onPress={() => router.push('/membership')} style={styles.adFree} hitSlop={4}>
            <Text style={styles.adFreeText}>✦ {t('adFree')}</Text>
          </Pressable>
        ) : null}

        <View style={styles.headerActions}>
          <Pressable onPress={() => router.push('/notifications')} style={round(phone ? 30 : 34)} hitSlop={4}>
            <Icon name="bell" size={16} />
            {unread > 0 ? (
              <View style={styles.badge}>
                <Text style={styles.badgeText}>{unread > 9 ? '9+' : unread}</Text>
              </View>
            ) : null}
          </Pressable>
          <Pressable
            onPress={() => router.push('/search')}
            style={[round(phone ? 30 : 34), { backgroundColor: colors.surfaceAlt }]}
            hitSlop={4}
          >
            <Icon name="search" size={16} />
          </Pressable>
          <Pressable onPress={() => router.push('/coins')} style={styles.coinPill} hitSlop={4}>
            <Icon name="coin" size={14} color={colors.gold} />
            <Text style={styles.coinText}>{coins}</Text>
          </Pressable>
          <Pressable onPress={() => router.push('/settings')} style={styles.localePill} hitSlop={4}>
            <Icon name="globe" size={phone ? 13 : 15} />
            <Text style={styles.locale}>{locale}</Text>
          </Pressable>
          <Pressable onPress={() => router.push('/profile')} hitSlop={4}>
            <Avatar name={user?.displayName ?? 'Q'} size={phone ? 30 : 34} />
          </Pressable>
        </View>
      </View>

      {wide ? (
        <View style={[styles.navRow, { maxWidth: layout.maxWidth }]}>
          {TABS.map((tab) => {
            const active = activeTab?.path === tab.path;
            return (
              <Pressable
                key={String(tab.path)}
                onPress={() => router.push(tab.path)}
                style={[styles.navPill, active && styles.navPillActive]}
              >
                <Text style={[styles.navText, active && styles.navTextActive]}>{t(tab.label)}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

/** Back bar for detail screens (story, reader, account, chat). */
export function BackBar({ title, action }: { title?: string; action?: React.ReactNode }) {
  const router = useRouter();
  const { phone } = useBreakpoint();
  return (
    <View style={styles.backBar}>
      <Pressable
        onPress={() => (router.canGoBack() ? router.back() : router.push('/'))}
        hitSlop={10}
        style={styles.backBtn}
      >
        <Icon name="back" size={16} color={colors.text} />
        <Text style={styles.backLabel}>{phone ? '' : ' '}</Text>
      </Pressable>
      {title ? (
        <Text style={styles.backTitle} numberOfLines={1}>
          {title}
        </Text>
      ) : null}
      <View style={{ marginLeft: 'auto' }}>{action}</View>
    </View>
  );
}

/** Phone-only tab bar, same five destinations as the web bottom nav. */
export function TabBar() {
  const router = useRouter();
  const { t } = usePrefs();
  const pathname = usePathname();
  if (pathname === '/login') return null;

  return (
    <View style={styles.tabBarOuter}>
      <View style={styles.tabBar}>
      {TABS.map((tab) => {
        const active = tab.path === '/' ? pathname === '/' : pathname.startsWith(String(tab.path));
        return (
          <Pressable key={String(tab.path)} onPress={() => router.push(tab.path)} style={styles.tabItem}>
            <View style={[round(30), active && styles.tabIconActive]}>
              <Icon name={tab.icon} size={18} color={active ? colors.accent : colors.dim} />
            </View>
            <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>{t(tab.label)}</Text>
          </Pressable>
        );
      })}
      </View>
    </View>
  );
}

/**
 * Screen shell: background wash, header, centred content column and the phone tab bar.
 * Every screen renders inside this so layout never drifts between screens.
 */
export function Page({
  children,
  scroll = true,
  header = true,
  unread,
}: {
  children: React.ReactNode;
  scroll?: boolean;
  header?: boolean;
  unread?: number;
}) {
  const { phone } = useBreakpoint();
  const insets = useSafeAreaInsets();
  const chrome = {
    paddingBottom: (phone ? layout.tabBarHeight : space(4)) + insets.bottom + space(3),
    paddingTop: space(4),
  };
  const column = [
    styles.column,
    { paddingHorizontal: phone ? layout.gutter : space(5) },
  ];

  return (
    <View style={styles.root}>
      <LinearGradient
        colors={['rgba(20,184,208,0.10)', 'rgba(255,95,99,0.06)', 'transparent']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0.4 }}
        style={styles.wash}
        pointerEvents="none"
      />
      {header ? <AppHeader unread={unread} /> : null}
      {scroll ? (
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={[chrome, { alignItems: 'center' }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={column}>{children}</View>
        </ScrollView>
      ) : (
        <View style={{ flex: 1, alignItems: 'center' }}>
          <View style={[column, { flex: 1, width: '100%' }]}>{children}</View>
        </View>
      )}
      <TabBar />
      <SupportBot />
    </View>
  );
}

/**
 * Coin balance for the header pill. The first read can race the stored token, so a
 * failed attempt retries once; a focused screen re-reads, which keeps the pill right
 * after coins are spent or earned elsewhere.
 */
export function useCoinBalance() {
  const { user } = useAuth();
  const pathname = usePathname();
  const [coins, setCoins] = useState(0);
  const [attempt, setAttempt] = useState(0);

  useFocusEffect(
    useCallback(() => {
      setAttempt((n) => n + 1);
    }, []),
  );

  useEffect(() => {
    if (!user) {
      setCoins(0);
      return;
    }
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const read = (isRetry: boolean) => {
      void api
        .wallet()
        .then((wallet) => !cancelled && setCoins(wallet.coinBalance))
        .catch(() => {
          if (!isRetry && !cancelled) retry = setTimeout(() => read(true), 800);
        });
    };
    read(false);
    return () => {
      cancelled = true;
      if (retry) clearTimeout(retry);
    };
  }, [user, pathname, attempt]);
  return coins;
}

/** Header data shared by most screens: unread notifications. */
export function useUnreadCount() {
  const { user } = useAuth();
  const pathname = usePathname();
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    if (!user) {
      setUnread(0);
      return;
    }
    let cancelled = false;
    void api
      .notifications()
      .then((items) => !cancelled && setUnread(items.filter((item) => !item.readAt).length))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [user, pathname]);
  return unread;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  wash: { position: 'absolute', top: 0, left: 0, right: 0, height: 320 },
  header: {
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
    backgroundColor: 'rgba(10,11,13,0.92)',
  },
  headerRow: {
    width: '100%',
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: space(2),
    paddingHorizontal: space(4),
    height: layout.headerHeight,
  },
  brand: { fontFamily: serif, fontSize: 21, fontWeight: '700', color: colors.text, letterSpacing: -0.4 },
  adFree: {
    marginLeft: 'auto',
    marginRight: 'auto',
    borderWidth: 1,
    borderColor: 'rgba(245,179,1,0.4)',
    backgroundColor: 'rgba(245,179,1,0.10)',
    paddingHorizontal: space(3),
    paddingVertical: space(1.5),
    borderRadius: radius.pill,
  },
  adFreeText: { fontSize: 12, fontWeight: '500', color: colors.gold },
  headerActions: { marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: space(1.5) },
  badge: {
    position: 'absolute',
    top: -2,
    right: -2,
    minWidth: 15,
    height: 15,
    borderRadius: 8,
    paddingHorizontal: 3,
    backgroundColor: colors.coral,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { color: '#fff', fontSize: 9, fontWeight: '700' },
  coinPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space(1),
    height: 30,
    paddingHorizontal: space(2),
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: 'rgba(245,179,1,0.4)',
    backgroundColor: 'rgba(245,179,1,0.10)',
  },
  coinText: { color: colors.gold, fontSize: 12, fontWeight: '700' },
  localePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space(1),
    height: 30,
    paddingHorizontal: space(2),
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceAlt,
  },
  locale: { fontSize: 11, fontWeight: '700', color: colors.dim, textTransform: 'uppercase' },
  navRow: {
    width: '100%',
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: space(1),
    paddingHorizontal: space(5),
    paddingBottom: space(2),
  },
  navPill: { paddingHorizontal: space(3.5), paddingVertical: space(1.5), borderRadius: radius.pill },
  navPillActive: { backgroundColor: 'rgba(20,184,208,0.15)' },
  navText: { fontSize: 13, fontWeight: '500', color: colors.muted },
  navTextActive: { color: colors.accent, fontWeight: '600' },
  column: { width: '100%', maxWidth: layout.maxWidth, alignSelf: 'center', gap: space(4) },
  tabBarOuter: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    backgroundColor: 'rgba(21,23,27,0.96)',
  },
  tabBar: {
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
    flexDirection: 'row',
    paddingBottom: 4,
  },
  backBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space(2),
    paddingVertical: space(1),
  },
  backBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backLabel: { color: colors.text },
  backTitle: { fontFamily: serif, fontSize: 16, fontWeight: '700', color: colors.text },
  tabItem: { flex: 1, alignItems: 'center', paddingTop: space(1.5), gap: 2 },
  tabIconActive: { backgroundColor: 'rgba(20,184,208,0.15)' },
  tabLabel: { fontSize: 10, color: colors.dim },
  tabLabelActive: { color: colors.accent, fontWeight: '600' },
});

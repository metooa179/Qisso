import {
  ActivityIndicator,
  Image,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { ImageStyle, StyleProp, ViewStyle } from 'react-native';
import type { StorySummary, TickTier } from '@qisso/shared';
import { usePrefs } from './prefs';
import diamondSource from '../assets/premium-diamond.png';
import { LinearGradient } from 'expo-linear-gradient';
import { colors, radius, serif, shadow, space } from './theme';

const TICK_FILL: Record<TickTier, string> = {
  SILVER: '#c9d4e0',
  GOLD: '#e0ac1c',
  DIAMOND: '#35b6e8',
};

/** Blue tick, three tiers: silver, gold, diamond. */
export function Tick({ tier = 'SILVER', size = 13 }: { tier?: TickTier | null; size?: number }) {
  const { t } = usePrefs();
  return (
    <View
      accessibilityLabel={t('verified')}
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: TICK_FILL[tier ?? 'SILVER'],
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text style={{ color: '#0a0b0d', fontSize: size * 0.62, fontWeight: '900', lineHeight: size }}>
        ✓
      </Text>
    </View>
  );
}

/** Red gem marking a story published under Qisso Premium. */
export function PremiumDiamond({ size = 16, style }: { size?: number; style?: StyleProp<ImageStyle> }) {
  const { t } = usePrefs();
  return (
    <Image
      source={diamondSource}
      accessibilityLabel={t('premiumBadge')}
      style={[{ width: size, height: Math.round(size * (118 / 128)) }, style]}
    />
  );
}

/** Meera, the support helper: a small drawn girl so the bot has a face. */
export function MeeraFace({ size = 34 }: { size?: number }) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: colors.accent,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <View
        style={{
          width: size * 0.52,
          height: size * 0.52,
          borderRadius: size * 0.26,
          backgroundColor: colors.accentInk,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: size * 0.1,
        }}
      >
        <View
          style={{
            width: size * 0.07,
            height: size * 0.07,
            borderRadius: size * 0.035,
            backgroundColor: colors.accent,
          }}
        />
        <View
          style={{
            width: size * 0.07,
            height: size * 0.07,
            borderRadius: size * 0.035,
            backgroundColor: colors.accent,
          }}
        />
      </View>
    </View>
  );
}

const COVER_PALETTES: Array<[string, string]> = [
  ['#08353d', '#14b8d0'],
  ['#4a1f21', '#ff5f63'],
  ['#43310d', '#f5b301'],
  ['#16181c', '#4b525c'],
  ['#071f24', '#38cfe4'],
];

/** Same deterministic duotone the web `coverGradient()` picks, per story id. */
export function coverPalette(seed: string): [string, string] {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) % 360;
  return COVER_PALETTES[hash % COVER_PALETTES.length]!;
}

/**
 * Book cover: real artwork when the story has it, otherwise the web's duotone wash
 * with the title set in the display face. React Native has no CSS gradients, so the
 * second colour is layered as a soft ellipse instead.
 */
export function Cover({
  story,
  width,
  radius: r = radius.md,
  title = true,
  style,
}: {
  story: Pick<StorySummary, 'id' | 'title' | 'coverUrl' | 'isPremium'> & {
    author?: { displayName: string };
  };
  width: number;
  radius?: number;
  title?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const [base, tint] = coverPalette(story.id);
  const height = Math.round((width * 4) / 3);
  return (
    <View
      style={[
        {
          width,
          height,
          borderRadius: r,
          overflow: 'hidden',
          backgroundColor: base,
          borderWidth: 1,
          borderColor: colors.lineStrong,
        },
        style,
      ]}
    >
      {story.coverUrl ? (
        <Image source={{ uri: story.coverUrl }} style={{ width: '100%', height: '100%' }} />
      ) : (
        <>
          <LinearGradient
            colors={[base, tint]}
            start={{ x: 0.1, y: 0 }}
            end={{ x: 0.9, y: 1 }}
            style={{ position: 'absolute', inset: 0 }}
          />
          <LinearGradient
            colors={['rgba(255,255,255,0.16)', 'transparent']}
            start={{ x: 0, y: 0 }}
            end={{ x: 0.6, y: 1 }}
            style={{ position: 'absolute', inset: 0 }}
          />
          {title ? (
            <>
              <Text
                style={{
                  position: 'absolute',
                  right: -4,
                  bottom: -10,
                  fontFamily: serif,
                  fontSize: width * 0.42,
                  lineHeight: width * 0.5,
                  fontWeight: '700',
                  color: 'rgba(255,255,255,0.10)',
                }}
              >
                {story.title.trim().slice(0, 1)}
              </Text>
              <LinearGradient
                colors={['transparent', 'rgba(0,0,0,0.55)', 'rgba(0,0,0,0.9)']}
                style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: '55%' }}
              />
              <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: space(2) }}>
                <Text
                  numberOfLines={2}
                  style={{
                    fontFamily: serif,
                    fontSize: width < 90 ? 11 : 14,
                    fontWeight: '600',
                    lineHeight: width < 90 ? 14 : 17,
                    color: 'rgba(255,255,255,0.95)',
                  }}
                >
                  {story.title}
                </Text>
                {story.author ? (
                  <Text
                    numberOfLines={1}
                    style={{
                      marginTop: 2,
                      fontSize: 9,
                      letterSpacing: 0.6,
                      textTransform: 'uppercase',
                      color: 'rgba(255,255,255,0.7)',
                    }}
                  >
                    {story.author.displayName}
                  </Text>
                ) : null}
              </View>
            </>
          ) : (
            <Text
              style={{
                flex: 1,
                textAlign: 'center',
                textAlignVertical: 'center',
                fontFamily: serif,
                fontSize: width * 0.34,
                fontWeight: '700',
                color: 'rgba(255,255,255,0.85)',
                lineHeight: width,
              }}
            >
              {story.title.trim().slice(0, 1)}
            </Text>
          )}
          {story.isPremium ? (
            <View style={{ position: 'absolute', left: 5, top: 5 }}>
              <PremiumDiamond size={14} />
            </View>
          ) : null}
        </>
      )}
    </View>
  );
}

export function Card({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

/** Pill button; `primary` is the web's teal CTA with dark ink on it. */
export function Button({
  label,
  onPress,
  variant = 'primary',
  disabled,
  busy,
  style,
  compact,
}: {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'accent' | 'ghost' | 'quiet' | 'gold' | 'danger';
  disabled?: boolean;
  busy?: boolean;
  style?: StyleProp<ViewStyle>;
  compact?: boolean;
}) {
  const fill =
    variant === 'ghost'
      ? styles.ghost
      : variant === 'quiet'
        ? styles.quiet
        : variant === 'gold'
          ? styles.gold
          : variant === 'danger'
            ? styles.danger
            : styles.primary;
  const textStyle =
    variant === 'ghost'
      ? styles.ghostText
      : variant === 'quiet'
        ? styles.quietText
        : styles.primaryText;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || busy}
      style={({ pressed }) => [
        fill,
        compact && styles.compact,
        (disabled || busy) && styles.disabled,
        pressed && styles.pressed,
        style,
      ]}
    >
      {busy ? (
        <ActivityIndicator color={variant === 'ghost' || variant === 'quiet' ? colors.text : colors.accentInk} />
      ) : (
        <Text style={textStyle}>{label}</Text>
      )}
    </Pressable>
  );
}

export function Chip({
  label,
  active,
  onPress,
  disabled,
}: {
  label: string;
  active?: boolean;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={[styles.chip, active && styles.chipActive, disabled && { opacity: 0.45 }]}
    >
      <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
    </Pressable>
  );
}

/** Labelled input matching the web `.field` + `.label` pair. */
export function Field({
  label,
  value,
  onChangeText,
  placeholder,
  secureTextEntry,
  keyboardType,
  autoCapitalize,
  maxLength,
  multiline,
  hint,
  style,
}: {
  label?: string;
  value: string;
  onChangeText: (next: string) => void;
  placeholder?: string;
  secureTextEntry?: boolean;
  keyboardType?: 'default' | 'numeric' | 'email-address' | 'phone-pad';
  autoCapitalize?: 'none' | 'sentences' | 'words';
  maxLength?: number;
  multiline?: boolean;
  hint?: string;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[{ gap: space(1.5) }, style]}>
      {label ? <Text style={styles.label}>{label.toUpperCase()}</Text> : null}
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.faint}
        secureTextEntry={secureTextEntry}
        keyboardType={keyboardType}
        autoCapitalize={autoCapitalize}
        maxLength={maxLength}
        multiline={multiline}
        style={[styles.field, multiline && { minHeight: 96, textAlignVertical: 'top' }]}
      />
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

/** Small uppercase kicker, the web `.eyebrow`. */
export function Eyebrow({ children, color = colors.accent }: { children: React.ReactNode; color?: string }) {
  return <Text style={[styles.eyebrow, { color }]}>{children}</Text>;
}

export function SectionHeader({
  title,
  action,
  onAction,
  serifTitle = true,
  right,
}: {
  title: string;
  action?: string;
  onAction?: () => void;
  serifTitle?: boolean;
  right?: React.ReactNode;
}) {
  return (
    <View style={styles.sectionHeader}>
      <Text style={[styles.sectionTitle, serifTitle && { fontFamily: serif }]}>{title}</Text>
      {right ?? null}
      {action && onAction ? (
        <Pressable onPress={onAction} hitSlop={8}>
          <Text style={styles.sectionAction}>{action}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function Avatar({ name, size = 34 }: { name: string; size?: number }) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: colors.coral,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text style={{ color: '#fff', fontWeight: '700', fontSize: size * 0.42 }}>
        {name.trim().slice(0, 1).toUpperCase()}
      </Text>
    </View>
  );
}

export function ErrorNote({ message }: { message: string }) {
  if (!message) return null;
  return (
    <View style={styles.error}>
      <Text style={styles.errorText}>{message}</Text>
    </View>
  );
}

export function Loading() {
  return (
    <View style={styles.loading}>
      <ActivityIndicator color={colors.accent} />
    </View>
  );
}

export function Empty({ title, hint }: { title: string; hint?: string }) {
  return (
    <View style={styles.empty}>
      <Text style={styles.emptyMark}>Q</Text>
      <Text style={styles.emptyTitle}>{title}</Text>
      {hint ? <Text style={styles.emptyHint}>{hint}</Text> : null}
    </View>
  );
}

/** Teal hairline under active tabs, matching the web `For you / Categories` switch. */
export function SegTabs({
  tabs,
  value,
  onChange,
}: {
  tabs: Array<{ id: string; label: string }>;
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <View style={styles.segRow}>
      {tabs.map((tab) => {
        const active = tab.id === value;
        return (
          <Pressable key={tab.id} onPress={() => onChange(tab.id)} style={styles.segItem}>
            <Text style={[styles.segText, active && styles.segTextActive]}>{tab.label}</Text>
            <View style={[styles.segRule, active && styles.segRuleActive]} />
          </Pressable>
        );
      })}
    </View>
  );
}

export const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.line,
    ...shadow.card,
  },
  primary: {
    backgroundColor: colors.accent,
    paddingVertical: space(2.75),
    paddingHorizontal: space(4),
    borderRadius: radius.pill,
    alignItems: 'center',
  },
  danger: {
    backgroundColor: colors.danger,
    paddingVertical: space(2.75),
    paddingHorizontal: space(4),
    borderRadius: radius.pill,
    alignItems: 'center',
  },
  gold: {
    backgroundColor: colors.gold,
    paddingVertical: space(2.75),
    paddingHorizontal: space(4),
    borderRadius: radius.pill,
    alignItems: 'center',
  },
  ghost: {
    paddingVertical: space(2.75),
    paddingHorizontal: space(4),
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.lineStrong,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
  },
  quiet: {
    paddingVertical: space(2),
    paddingHorizontal: space(3),
    borderRadius: radius.pill,
    alignItems: 'center',
  },
  compact: { paddingVertical: space(1.5), paddingHorizontal: space(3) },
  primaryText: { color: colors.accentInk, fontWeight: '700', fontSize: 14 },
  ghostText: { color: colors.text, fontWeight: '600', fontSize: 14 },
  quietText: { color: colors.muted, fontWeight: '600', fontSize: 13 },
  disabled: { opacity: 0.5 },
  pressed: { opacity: 0.85 },
  chip: {
    paddingVertical: space(1.5),
    paddingHorizontal: space(3),
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
  },
  chipActive: { backgroundColor: 'rgba(20,184,208,0.15)', borderColor: 'rgba(20,184,208,0.6)' },
  chipText: { fontSize: 12, color: colors.textSoft, fontWeight: '500' },
  chipTextActive: { color: colors.accent, fontWeight: '600' },
  label: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1,
    color: colors.faint,
  },
  field: {
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingHorizontal: space(3.5),
    paddingVertical: space(2.5),
    fontSize: 14,
    color: colors.text,
  },
  hint: { fontSize: 11, color: colors.dim },
  eyebrow: { fontSize: 10, fontWeight: '700', letterSpacing: 1.8, textTransform: 'uppercase' },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space(2),
  },
  sectionTitle: { fontSize: 17, fontWeight: '700', color: colors.text },
  sectionAction: { fontSize: 12, fontWeight: '700', color: colors.accent },
  error: {
    backgroundColor: 'rgba(255,95,99,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255,95,99,0.35)',
    borderRadius: radius.md,
    padding: space(3),
  },
  errorText: { color: colors.coral, fontSize: 13 },
  loading: { paddingVertical: space(12), alignItems: 'center', justifyContent: 'center' },
  empty: { alignItems: 'center', paddingVertical: space(10), paddingHorizontal: space(6), gap: space(2) },
  emptyMark: { fontFamily: serif, fontSize: 26, color: colors.lineStrong },
  emptyTitle: { fontSize: 15, fontWeight: '700', color: colors.text, textAlign: 'center' },
  emptyHint: { fontSize: 12, color: colors.dim, textAlign: 'center', lineHeight: 18 },
  segRow: { flexDirection: 'row', gap: space(5), borderBottomWidth: 1, borderBottomColor: colors.line },
  segItem: { paddingBottom: space(2), alignItems: 'center' },
  segText: { fontSize: 13, fontWeight: '600', color: colors.muted },
  segTextActive: { color: colors.accent },
  segRule: { height: 2, width: '100%', marginTop: space(2), backgroundColor: 'transparent' },
  segRuleActive: { backgroundColor: colors.accent },
});

import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, radius, space, type } from './theme';

export function Screen({ children }: { children: React.ReactNode }) {
  return <View style={styles.screen}>{children}</View>;
}

export function Card({ children, style }: { children: React.ReactNode; style?: object }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function Button({
  label,
  onPress,
  variant = 'primary',
  disabled,
  busy,
}: {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'accent' | 'ghost';
  disabled?: boolean;
  busy?: boolean;
}) {
  const style = variant === 'primary' ? styles.primary : variant === 'accent' ? styles.accent : styles.ghost;
  const textStyle = variant === 'ghost' ? styles.ghostText : styles.primaryText;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || busy}
      style={({ pressed }) => [style, (disabled || busy) && styles.disabled, pressed && styles.pressed]}
    >
      {busy ? (
        <ActivityIndicator color={variant === 'ghost' ? colors.ink : colors.solidInk} />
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
}: {
  label: string;
  active?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} style={[styles.chip, active && styles.chipActive]}>
      <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
    </Pressable>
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
      <ActivityIndicator color={colors.saffron} />
    </View>
  );
}

export function Empty({ title, hint }: { title: string; hint?: string }) {
  return (
    <View style={styles.empty}>
      <Text style={type.title}>{title}</Text>
      {hint ? <Text style={[type.caption, { marginTop: space(1) }]}>{hint}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.paper },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    padding: space(4),
  },
  primary: {
    backgroundColor: colors.solid,
    paddingVertical: space(3),
    paddingHorizontal: space(5),
    borderRadius: radius.sm,
    alignItems: 'center',
  },
  accent: {
    backgroundColor: colors.saffron,
    paddingVertical: space(3),
    paddingHorizontal: space(5),
    borderRadius: radius.sm,
    alignItems: 'center',
  },
  ghost: {
    paddingVertical: space(2.5),
    paddingHorizontal: space(4),
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
  },
  primaryText: { color: '#fff', fontWeight: '600', fontSize: 14 },
  ghostText: { color: colors.ink, fontWeight: '600', fontSize: 14 },
  disabled: { opacity: 0.5 },
  pressed: { opacity: 0.85 },
  chip: {
    paddingVertical: space(1.5),
    paddingHorizontal: space(3),
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  chipActive: { backgroundColor: colors.solid, borderColor: colors.ink },
  chipText: { fontSize: 12, color: colors.inkSoft, fontWeight: '500' },
  chipTextActive: { color: '#fff' },
  error: {
    backgroundColor: '#fdecea',
    borderRadius: radius.sm,
    padding: space(3),
  },
  errorText: { color: colors.danger, fontSize: 13 },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.paper },
  empty: { alignItems: 'center', paddingVertical: space(12), paddingHorizontal: space(6) },
});

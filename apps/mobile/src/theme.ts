import { Platform } from 'react-native';

/**
 * Night palette shared with the web app. The names follow the web tailwind tokens
 * (`ink-50` page, `ink-100` card, `saffron-500` accent) so a screen reads the same
 * in both codebases.
 */
export const colors = {
  bg: '#0a0b0d',
  surface: '#15171b',
  surfaceAlt: '#1c1f24',
  line: '#2a2d34',
  lineStrong: '#3a3f47',
  text: '#f2f4f7',
  textSoft: '#c3c9d2',
  muted: '#a6adb8',
  dim: '#858c98',
  faint: '#6f7683',
  accent: '#14b8d0',
  accentSoft: '#07282e',
  accentInk: '#042329',
  coral: '#ff5f63',
  gold: '#f5b301',
  goldSoft: '#20180b',
  leaf: '#34d399',
  danger: '#ff5f63',
  white: '#ffffff',

  // Legacy aliases kept while screens migrate to the token names above.
  ink: '#f2f4f7',
  inkSoft: '#a6adb8',
  inkMuted: '#858c98',
  paper: '#0a0b0d',
  card: '#15171b',
  saffron: '#14b8d0',
  saffronSoft: '#07282e',
  solid: '#14b8d0',
  solidInk: '#042329',
};

export const space = (n: number) => n * 4;

export const radius = { sm: 8, md: 14, lg: 18, xl: 22, pill: 999 };

/** Web renders headings in Fraunces; the platform serif is the closest shipped face. */
export const serif = Platform.select({
  ios: 'Georgia',
  android: 'serif',
  default: "'Noto Serif Devanagari', Georgia, serif",
});

export const type = {
  display: { fontSize: 26, fontWeight: '700' as const, color: colors.text, letterSpacing: -0.6 },
  title: { fontSize: 19, fontWeight: '700' as const, color: colors.text },
  body: { fontSize: 15, lineHeight: 23, color: colors.textSoft },
  caption: { fontSize: 12, color: colors.dim },
};

/** Layout constants so every screen lands on the same grid. */
export const layout = {
  maxWidth: 1152,
  gutter: 16,
  headerHeight: 56,
  tabBarHeight: 60,
  breakpoints: { sm: 640, md: 900 },
};

export const shadow = {
  card: {
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 10 },
    elevation: 6,
  },
};

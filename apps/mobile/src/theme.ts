/** Night palette shared with the web app: dark surfaces, teal accent, coral CTA. */
export const colors = {
  ink: '#f2f4f7',
  inkSoft: '#a6adb8',
  inkMuted: '#858c98',
  paper: '#0a0b0d',
  card: '#15171b',
  line: '#2a2d34',
  saffron: '#14b8d0',
  saffronSoft: '#07282e',
  leaf: '#34d399',
  danger: '#ff5f63',
  /** Solid fill used behind light text (primary buttons, active chips). */
  solid: '#ff5f63',
  solidInk: '#0a0b0d',
  gold: '#f5b301',
};

export const space = (n: number) => n * 4;

export const radius = { sm: 8, md: 14, lg: 22 };

export const type = {
  display: { fontSize: 26, fontWeight: '700' as const, color: colors.ink },
  title: { fontSize: 19, fontWeight: '700' as const, color: colors.ink },
  body: { fontSize: 15, lineHeight: 23, color: colors.inkSoft },
  caption: { fontSize: 12, color: colors.inkMuted },
};

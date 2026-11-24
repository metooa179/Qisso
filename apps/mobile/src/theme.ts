export const colors = {
  ink: '#1b1611',
  inkSoft: '#5b5147',
  inkMuted: '#8b8177',
  paper: '#faf7f2',
  card: '#ffffff',
  line: '#e9e1d6',
  saffron: '#d97706',
  saffronSoft: '#fdf3e3',
  leaf: '#2f7d55',
  danger: '#b42318',
};

export const space = (n: number) => n * 4;

export const radius = { sm: 8, md: 14, lg: 22 };

export const type = {
  display: { fontSize: 26, fontWeight: '700' as const, color: colors.ink },
  title: { fontSize: 19, fontWeight: '700' as const, color: colors.ink },
  body: { fontSize: 15, lineHeight: 23, color: colors.inkSoft },
  caption: { fontSize: 12, color: colors.inkMuted },
};

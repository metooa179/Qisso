/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Every token is a CSS variable so the whole app can re-skin at runtime.
        // 50 = page background, 950 = brightest text (dark themes invert the scale).
        ink: {
          50: 'rgb(var(--ink-50) / <alpha-value>)',
          100: 'rgb(var(--ink-100) / <alpha-value>)',
          200: 'rgb(var(--ink-200) / <alpha-value>)',
          300: 'rgb(var(--ink-300) / <alpha-value>)',
          400: 'rgb(var(--ink-400) / <alpha-value>)',
          500: 'rgb(var(--ink-500) / <alpha-value>)',
          600: 'rgb(var(--ink-600) / <alpha-value>)',
          700: 'rgb(var(--ink-700) / <alpha-value>)',
          800: 'rgb(var(--ink-800) / <alpha-value>)',
          900: 'rgb(var(--ink-900) / <alpha-value>)',
          950: 'rgb(var(--ink-950) / <alpha-value>)',
        },
        // Accent: teal by default, shifts with the theme.
        saffron: {
          50: 'rgb(var(--accent-50) / <alpha-value>)',
          100: 'rgb(var(--accent-100) / <alpha-value>)',
          200: 'rgb(var(--accent-200) / <alpha-value>)',
          300: 'rgb(var(--accent-300) / <alpha-value>)',
          400: 'rgb(var(--accent-400) / <alpha-value>)',
          500: 'rgb(var(--accent-500) / <alpha-value>)',
          600: 'rgb(var(--accent-600) / <alpha-value>)',
          700: 'rgb(var(--accent-700) / <alpha-value>)',
          800: 'rgb(var(--accent-800) / <alpha-value>)',
          900: 'rgb(var(--accent-900) / <alpha-value>)',
        },
        coral: {
          400: 'rgb(var(--coral-400) / <alpha-value>)',
          500: 'rgb(var(--coral-500) / <alpha-value>)',
          600: 'rgb(var(--coral-600) / <alpha-value>)',
          700: 'rgb(var(--coral-700) / <alpha-value>)',
        },
        gold: {
          400: 'rgb(var(--gold-400) / <alpha-value>)',
          500: 'rgb(var(--gold-500) / <alpha-value>)',
          600: 'rgb(var(--gold-600) / <alpha-value>)',
        },
        // Status green: live chapters, included perks, verified steps.
        leaf: {
          400: 'rgb(var(--leaf-400) / <alpha-value>)',
          600: 'rgb(var(--leaf-600) / <alpha-value>)',
        },
        night: {
          800: 'rgb(var(--night-800) / <alpha-value>)',
          900: 'rgb(var(--night-900) / <alpha-value>)',
          950: 'rgb(var(--night-950) / <alpha-value>)',
        },
      },
      fontFamily: {
        display: ['"Fraunces"', '"Noto Serif Devanagari"', 'Georgia', 'serif'],
        serif: ['"Noto Serif Devanagari"', '"Tiro Devanagari Hindi"', 'Georgia', 'serif'],
        sans: [
          '"Inter"',
          '"Noto Sans Devanagari"',
          '"Noto Sans Bengali"',
          '"Noto Sans Tamil"',
          '"Noto Sans Telugu"',
          '"Noto Sans Kannada"',
          '"Noto Sans Malayalam"',
          '"Noto Sans Gujarati"',
          '"Noto Sans Gurmukhi"',
          '"Noto Sans Oriya"',
          '"Noto Sans Arabic"',
          'system-ui',
          'sans-serif',
        ],
      },
      boxShadow: {
        card: '0 1px 0 rgb(var(--shadow-line) / .5) inset, 0 10px 30px -18px rgb(0 0 0 / var(--shadow-strength))',
        lift: '0 2px 0 rgb(var(--shadow-line) / .6) inset, 0 24px 48px -24px rgb(0 0 0 / var(--shadow-strength))',
        glow: '0 0 0 1px rgb(var(--coral-500) / .35), 0 18px 40px -22px rgb(var(--coral-500) / .55)',
      },
      maxWidth: { prose: '42rem' },
    },
  },
  plugins: [],
};

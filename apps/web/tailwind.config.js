/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Night scale: 50 is the page background, 950 the brightest text.
        ink: {
          50: '#0a0b0d',
          100: '#121317',
          200: '#1b1d22',
          300: '#2a2d34',
          400: '#5c626d',
          500: '#858c98',
          600: '#a6adb8',
          700: '#c2c8d1',
          800: '#dde1e7',
          900: '#f2f4f7',
          950: '#ffffff',
        },
        // Teal accent used for links, tabs and secondary actions.
        saffron: {
          50: '#07282e',
          100: '#08353d',
          200: '#0b4b56',
          300: '#0d6d7d',
          400: '#1091a6',
          500: '#14b8d0',
          600: '#38cfe4',
          700: '#71dfee',
          800: '#a8edf6',
          900: '#d6f8fc',
        },
        coral: {
          400: '#ff8b8e',
          500: '#ff5f63',
          600: '#f0454a',
          700: '#cf3439',
        },
        gold: {
          400: '#ffd166',
          500: '#f5b301',
          600: '#d99a00',
        },
        night: {
          800: '#15171b',
          900: '#101215',
          950: '#08090b',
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
        card: '0 1px 0 rgba(255,255,255,.03) inset, 0 10px 30px -18px rgba(0,0,0,.9)',
        lift: '0 2px 0 rgba(255,255,255,.04) inset, 0 24px 48px -24px rgba(0,0,0,1)',
        glow: '0 0 0 1px rgba(255,95,99,.35), 0 18px 40px -22px rgba(255,95,99,.55)',
      },
      maxWidth: { prose: '42rem' },
    },
  },
  plugins: [],
};

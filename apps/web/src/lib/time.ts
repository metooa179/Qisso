const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

let whenLocale: 'hi' | 'en' = 'en';

/** Same two interface languages as the rest of the UI; anything else reads as English. */
export function setWhenLocale(locale: string) {
  whenLocale = locale === 'hi' ? 'hi' : 'en';
}

const SHORT_WHEN = {
  hi: {
    now: 'अभी',
    minute: (n: number) => `${n} मि`,
    hour: (n: number) => `${n} घं`,
    day: (n: number) => `${n} दिन`,
    dateLocale: 'hi-IN',
  },
  en: {
    now: 'now',
    minute: (n: number) => `${n} min`,
    hour: (n: number) => `${n} hr`,
    day: (n: number) => `${n} d`,
    dateLocale: 'en-IN',
  },
};

/** Short relative stamp for feeds and chat lists ("now", "2 hr", "23 Nov 2026"). */
export function formatWhen(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const diff = Date.now() - then;
  const words = SHORT_WHEN[whenLocale];

  if (diff < MINUTE) return words.now;
  if (diff < HOUR) return words.minute(Math.floor(diff / MINUTE));
  if (diff < DAY) return words.hour(Math.floor(diff / HOUR));
  if (diff < 7 * DAY) return words.day(Math.floor(diff / DAY));

  return new Date(then).toLocaleDateString(words.dateLocale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function formatClock(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
}

export function formatRupees(paise: number): string {
  return `₹${(paise / 100).toLocaleString('en-IN')}`;
}

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Short relative stamp for feeds and chat lists ("अभी", "2 घं", "Nov 23, 2026"). */
export function formatWhen(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const diff = Date.now() - then;

  if (diff < MINUTE) return 'अभी';
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)} मि`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)} घं`;
  if (diff < 7 * DAY) return `${Math.floor(diff / DAY)} दिन`;

  return new Date(then).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function formatClock(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
}

export function formatRupees(paise: number): string {
  return `₹${(paise / 100).toLocaleString('en-IN')}`;
}

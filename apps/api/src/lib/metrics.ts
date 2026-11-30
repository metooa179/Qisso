/**
 * PRD §37.4: a Prometheus text endpoint is the smallest thing that makes the API
 * observable — scrape it from Grafana Agent, Datadog, Uptime Kuma or a plain
 * `curl` in a smoke test. Counters and histograms live in process memory; a
 * multi-node deployment scrapes each node and sums them, which is exactly what
 * Prometheus expects.
 */

type Labels = Record<string, string | number>;

const counters = new Map<string, number>();
const histograms = new Map<string, { buckets: number[]; counts: number[]; sum: number; count: number }>();
const gauges = new Map<string, () => number>();

/** Request latency buckets in seconds; a story read and a login both land sensibly. */
const DURATION_BUCKETS = [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

function key(name: string, labels?: Labels): string {
  if (!labels) return name;
  const parts = Object.entries(labels)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}="${String(v).replace(/"/g, '')}"`);
  return `${name}{${parts.join(',')}}`;
}

export function increment(name: string, labels?: Labels, by = 1): void {
  const id = key(name, labels);
  counters.set(id, (counters.get(id) ?? 0) + by);
}

export function observe(name: string, seconds: number, labels?: Labels): void {
  const id = key(name, labels);
  const histogram =
    histograms.get(id) ??
    { buckets: DURATION_BUCKETS, counts: DURATION_BUCKETS.map(() => 0), sum: 0, count: 0 };
  histogram.sum += seconds;
  histogram.count += 1;
  for (let i = 0; i < histogram.buckets.length; i += 1) {
    if (seconds <= histogram.buckets[i]!) histogram.counts[i] = (histogram.counts[i] ?? 0) + 1;
  }
  histograms.set(id, histogram);
}

/**
 * A gauge is read at scrape time rather than stored, so queue depth and open
 * sockets cannot drift away from the truth between updates.
 */
export function gauge(name: string, read: () => number): void {
  gauges.set(name, read);
}

export function render(): string {
  const lines: string[] = [];
  for (const [id, value] of counters) lines.push(`${id} ${value}`);
  for (const [id, histogram] of histograms) {
    const base = id.replace(/\{.*$/, '');
    const labels = id.slice(base.length);
    const extra = labels ? labels.slice(1, -1) : '';
    let cumulative = 0;
    histogram.buckets.forEach((bucket, index) => {
      cumulative = histogram.counts[index] ?? 0;
      const bucketLabels = extra ? `${extra},le="${bucket}"` : `le="${bucket}"`;
      lines.push(`${base}_bucket{${bucketLabels}} ${cumulative}`);
    });
    const infLabels = extra ? `${extra},le="+Inf"` : 'le="+Inf"';
    lines.push(`${base}_bucket{${infLabels}} ${histogram.count}`);
    if (extra) lines.push(`${base}_sum{${extra}} ${histogram.sum}`);
    else lines.push(`${base}_sum ${histogram.sum}`);
    if (extra) lines.push(`${base}_count{${extra}} ${histogram.count}`);
    else lines.push(`${base}_count ${histogram.count}`);
  }
  for (const [name, read] of gauges) {
    try {
      lines.push(`${name} ${read()}`);
    } catch {
      // A gauge that throws must not blank the whole scrape.
    }
  }
  return `${lines.join('\n')}\n`;
}

/** Tests assert deltas, so the registry has to be resettable between cases. */
export function reset(): void {
  counters.clear();
  histograms.clear();
  gauges.clear();
}

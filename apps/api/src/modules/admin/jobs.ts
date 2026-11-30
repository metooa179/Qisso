import { config } from '../../config.js';
import { prisma } from '../../lib/db.js';
import { captureError } from '../../lib/observability.js';
import { increment } from '../../lib/metrics.js';

/**
 * PRD §37.2. Background work lives in a table, not in a `setInterval`:
 *
 * - a restart mid-sweep no longer loses the run,
 * - a second API node claims rows instead of doing the same work twice,
 * - a failure is retried with backoff and then parked in FAILED where an operator
 *   can see it, instead of vanishing into a log line.
 *
 * The claim is a compare-and-set on `status`, so two workers that pick the same
 * row both try to flip it and exactly one wins.
 */

export type JobHandler = (payload: Record<string, unknown>) => Promise<void>;

const handlers = new Map<string, JobHandler>();

export function registerJobHandler(kind: string, handler: JobHandler): void {
  handlers.set(kind, handler);
}

export function registeredJobKinds(): string[] {
  return [...handlers.keys()];
}

export interface EnqueueOptions {
  runAt?: Date;
  maxAttempts?: number;
  /** Skip if the same kind is already waiting or running — for periodic sweeps. */
  dedupe?: boolean;
}

export async function enqueue(
  kind: string,
  payload: Record<string, unknown> = {},
  options: EnqueueOptions = {},
): Promise<string | null> {
  if (options.dedupe) {
    const existing = await prisma.job.findFirst({
      where: { kind, status: { in: ['PENDING', 'RUNNING'] } },
      select: { id: true },
    });
    if (existing) return null;
  }
  const job = await prisma.job.create({
    data: {
      kind,
      payload: JSON.stringify(payload),
      runAt: options.runAt ?? new Date(),
      maxAttempts: options.maxAttempts ?? config.jobs.maxAttempts,
    },
    select: { id: true },
  });
  increment('qisso_jobs_enqueued_total', { kind });
  return job.id;
}

/** Exponential backoff, capped so a permanently broken job does not retry for days. */
export function retryDelayMs(attempts: number): number {
  return Math.min(60 * 60 * 1000, 15_000 * 2 ** Math.max(0, attempts - 1));
}

async function claim(now: Date) {
  const candidate = await prisma.job.findFirst({
    where: { status: 'PENDING', runAt: { lte: now } },
    orderBy: [{ runAt: 'asc' }, { createdAt: 'asc' }],
    select: { id: true },
  });
  if (!candidate) return null;

  const claimed = await prisma.job.updateMany({
    where: { id: candidate.id, status: 'PENDING' },
    data: { status: 'RUNNING', lockedAt: now, attempts: { increment: 1 } },
  });
  if (claimed.count === 0) return null;

  return prisma.job.findUnique({ where: { id: candidate.id } });
}

/**
 * A worker that dies mid-job leaves the row RUNNING forever. The lease gives it
 * back: nothing may hold a job longer than JOBS_LEASE_MS without finishing it.
 */
export async function requeueStale(now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - config.jobs.leaseMs);
  const released = await prisma.job.updateMany({
    where: { status: 'RUNNING', lockedAt: { lt: cutoff } },
    data: { status: 'PENDING', lockedAt: null },
  });
  return released.count;
}

export interface RunSummary {
  ran: number;
  failed: number;
  requeued: number;
}

/** Drain up to `limit` due jobs. Tests call this directly; the worker loops it. */
export async function runDueJobs(now = new Date(), limit = config.jobs.batch): Promise<RunSummary> {
  const summary: RunSummary = { ran: 0, failed: 0, requeued: await requeueStale(now) };

  for (let i = 0; i < limit; i += 1) {
    const job = await claim(now);
    if (!job) break;

    const handler = handlers.get(job.kind);
    if (!handler) {
      await prisma.job.update({
        where: { id: job.id },
        data: {
          status: 'FAILED',
          lockedAt: null,
          finishedAt: new Date(),
          lastError: `no handler registered for ${job.kind}`,
        },
      });
      summary.failed += 1;
      increment('qisso_jobs_failed_total', { kind: job.kind, reason: 'unknown_kind' });
      continue;
    }

    try {
      const payload = job.payload ? (JSON.parse(job.payload) as Record<string, unknown>) : {};
      await handler(payload);
      await prisma.job.update({
        where: { id: job.id },
        data: { status: 'DONE', lockedAt: null, finishedAt: new Date(), lastError: null },
      });
      summary.ran += 1;
      increment('qisso_jobs_done_total', { kind: job.kind });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const exhausted = job.attempts >= job.maxAttempts;
      await prisma.job.update({
        where: { id: job.id },
        data: exhausted
          ? { status: 'FAILED', lockedAt: null, finishedAt: new Date(), lastError: message }
          : {
              status: 'PENDING',
              lockedAt: null,
              lastError: message,
              runAt: new Date(now.getTime() + retryDelayMs(job.attempts)),
            },
      });
      summary.failed += 1;
      increment('qisso_jobs_failed_total', { kind: job.kind, reason: exhausted ? 'exhausted' : 'retry' });
      if (exhausted) void captureError(error, { jobId: job.id, kind: job.kind, attempts: job.attempts });
    }
  }

  return summary;
}

/** Periodic work the worker keeps topped up. Handlers stay idempotent anyway. */
const PERIODIC: Array<{ kind: string; everyMs: number }> = [
  { kind: 'content.sweep', everyMs: 5 * 60 * 1000 },
  { kind: 'payouts.settle', everyMs: 6 * 60 * 60 * 1000 },
];

export interface WorkerHandle {
  stop(): void;
  /** Runs one poll immediately; the tests use it instead of waiting. */
  tick(): Promise<void>;
}

export function startWorker(options: { pollMs?: number } = {}): WorkerHandle {
  const pollMs = options.pollMs ?? config.jobs.pollMs;
  const lastEnqueued = new Map<string, number>();
  let stopped = false;
  let timer: NodeJS.Timeout | null = null;

  async function tick(): Promise<void> {
    const now = Date.now();
    for (const periodic of PERIODIC) {
      const last = lastEnqueued.get(periodic.kind) ?? 0;
      if (now - last < periodic.everyMs) continue;
      lastEnqueued.set(periodic.kind, now);
      await enqueue(periodic.kind, {}, { dedupe: true });
    }
    await runDueJobs();
  }

  async function loop(): Promise<void> {
    if (stopped) return;
    try {
      await tick();
    } catch (error) {
      void captureError(error, { scope: 'job-worker' });
    }
    if (!stopped) {
      timer = setTimeout(() => void loop(), pollMs);
      timer.unref();
    }
  }

  void loop();

  return {
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
    },
    tick,
  };
}

/** Queue health for the admin board: what is waiting, what broke, how old. */
export async function jobSummary(): Promise<{
  pending: number;
  running: number;
  failed: number;
  doneLastDay: number;
  oldestPendingAt: string | null;
  kinds: string[];
  recentFailures: Array<{ id: string; kind: string; attempts: number; lastError: string | null; updatedAt: string }>;
}> {
  const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const [pending, running, failed, doneLastDay, oldest, failures] = await Promise.all([
    prisma.job.count({ where: { status: 'PENDING' } }),
    prisma.job.count({ where: { status: 'RUNNING' } }),
    prisma.job.count({ where: { status: 'FAILED' } }),
    prisma.job.count({ where: { status: 'DONE', finishedAt: { gte: dayAgo } } }),
    prisma.job.findFirst({
      where: { status: 'PENDING' },
      orderBy: { createdAt: 'asc' },
      select: { createdAt: true },
    }),
    prisma.job.findMany({
      where: { status: 'FAILED' },
      orderBy: { updatedAt: 'desc' },
      take: 10,
      select: { id: true, kind: true, attempts: true, lastError: true, updatedAt: true },
    }),
  ]);

  return {
    pending,
    running,
    failed,
    doneLastDay,
    oldestPendingAt: oldest?.createdAt.toISOString() ?? null,
    kinds: registeredJobKinds(),
    recentFailures: failures.map((row) => ({
      id: row.id,
      kind: row.kind,
      attempts: row.attempts,
      lastError: row.lastError,
      updatedAt: row.updatedAt.toISOString(),
    })),
  };
}

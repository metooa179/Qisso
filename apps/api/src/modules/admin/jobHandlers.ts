import { publishScheduledChapters } from '../chapters/chapterSweep.js';
import { publishScheduledStories } from '../stories/publishSweep.js';
import { runScheduledPayouts } from '../payouts/service.js';
import { registerJobHandler } from './jobs.js';

/**
 * The handlers the worker knows about. Each one is safe to run twice: the sweeps
 * only touch rows that are still DRAFT and due, and settlement refuses to pay a
 * period it has already paid.
 */
export function registerDefaultJobs(): void {
  registerJobHandler('content.sweep', async () => {
    await publishScheduledStories();
    await publishScheduledChapters();
  });

  registerJobHandler('payouts.settle', async () => {
    await runScheduledPayouts();
  });
}

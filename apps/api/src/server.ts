import { buildApp } from './app.js';
import { config } from './config.js';
import { prisma } from './lib/db.js';
import { runScheduledPayouts } from './services/payouts.js';
import { publishScheduledChapters } from './services/chapterSweep.js';
import { publishScheduledStories } from './services/publishSweep.js';

const app = await buildApp();

/** Monthly settlement. It only pays on the 30th (or the last day of a short month). */
async function settle(): Promise<void> {
  try {
    const result = await runScheduledPayouts();
    if (result.paid.length > 0) {
      app.log.info(
        `Settlement ${result.period}: ${result.paid.length} payout(s), ` +
          `${result.paid.reduce((sum, row) => sum + row.net, 0)} coins net`,
      );
    }
  } catch (error) {
    app.log.error(error, 'monthly settlement failed');
  }
}

/** Scheduled releases are checked often; a story going live late is a support ticket. */
async function sweep(): Promise<void> {
  try {
    const stories = await publishScheduledStories();
    if (stories > 0) app.log.info(`Published ${stories} scheduled story(ies)`);
    const chapters = await publishScheduledChapters();
    if (chapters > 0) app.log.info(`Published ${chapters} scheduled chapter(s)`);
  } catch (error) {
    app.log.error(error, 'scheduled publish sweep failed');
  }
}

void settle();
void sweep();
const settlementTimer = setInterval(() => void settle(), 6 * 60 * 60 * 1000);
const sweepTimer = setInterval(() => void sweep(), 5 * 60 * 1000);
settlementTimer.unref();
sweepTimer.unref();

async function shutdown(signal: string): Promise<void> {
  app.log.info(`${signal} received, shutting down`);
  clearInterval(settlementTimer);
  clearInterval(sweepTimer);
  await app.close();
  await prisma.$disconnect();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

try {
  await app.listen({ port: config.port, host: config.host });
  app.log.info(`Qisso API listening on http://${config.host}:${config.port}`);
} catch (error) {
  app.log.error(error);
  process.exit(1);
}

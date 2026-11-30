import { buildApp } from './app.js';
import { config } from './config.js';
import { prisma } from './lib/db.js';
import { startRealtimeBus, stopRealtimeBus } from './lib/realtimeBus.js';
import { registerDefaultJobs } from './modules/admin/jobHandlers.js';
import { startWorker, type WorkerHandle } from './modules/admin/jobs.js';

const app = await buildApp();

/**
 * PRD §37.2: scheduled releases and monthly settlement are queue jobs now, so a
 * restart resumes instead of forgetting, and a second node shares the work rather
 * than running every sweep twice. JOBS_INLINE=false leaves the API process out of
 * it and `npm run worker` runs the queue on its own.
 */
registerDefaultJobs();

/** PRD §37.3: with Redis present, sockets on other nodes hear this node's events. */
if (await startRealtimeBus()) app.log.info('Realtime bus connected (Redis pub/sub)');

let worker: WorkerHandle | null = null;
if (config.jobs.inline) {
  worker = startWorker();
  app.log.info(`Job worker started (poll ${config.jobs.pollMs}ms)`);
}

async function shutdown(signal: string): Promise<void> {
  app.log.info(`${signal} received, shutting down`);
  worker?.stop();
  await stopRealtimeBus();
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

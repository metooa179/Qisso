import { config } from './config.js';
import { prisma } from './lib/db.js';
import { registerDefaultJobs } from './modules/admin/jobHandlers.js';
import { startWorker } from './modules/admin/jobs.js';

/**
 * Standalone queue worker. Run the API with JOBS_INLINE=false and this process
 * alongside it when the sweeps should not compete with request handling.
 */
registerDefaultJobs();
const worker = startWorker();
process.stdout.write(`Qisso job worker up (poll ${config.jobs.pollMs}ms)\n`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    worker.stop();
    void prisma.$disconnect().then(() => process.exit(0));
  });
}

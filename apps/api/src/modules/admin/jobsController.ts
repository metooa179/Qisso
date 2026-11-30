import type { FastifyInstance } from 'fastify';
import { requireCapability } from '../../lib/admin.js';
import { prisma } from '../../lib/db.js';
import { notFound } from '../../lib/errors.js';
import { enqueue, jobSummary, registeredJobKinds, runDueJobs } from './jobs.js';

/**
 * PRD §37.2/§37.4: the queue is visible to whoever is on call. Without this the
 * only way to answer "is the sweeper running?" is to read a log stream.
 */
export async function adminJobRoutes(app: FastifyInstance): Promise<void> {
  app.get('/admin/jobs', async (req) => {
    await requireCapability(app, req, 'SYSTEM');
    return jobSummary();
  });

  /** Put a failed job back in the queue without waiting for the next attempt window. */
  app.post('/admin/jobs/:id/retry', async (req) => {
    await requireCapability(app, req, 'SYSTEM');
    const { id } = req.params as { id: string };

    const job = await prisma.job.findUnique({ where: { id }, select: { status: true } });
    if (!job) throw notFound('Job not found');
    if (job.status !== 'FAILED') throw notFound('Only failed jobs can be retried');

    await prisma.job.update({
      where: { id },
      data: { status: 'PENDING', runAt: new Date(), lockedAt: null, lastError: null },
    });
    return { requeued: true };
  });

  /** Manual run: useful right after a deploy to prove the worker is wired up. */
  app.post('/admin/jobs/run', async (req) => {
    await requireCapability(app, req, 'SYSTEM');
    return runDueJobs();
  });

  app.get('/admin/jobs/kinds', async (req) => {
    await requireCapability(app, req, 'SYSTEM');
    return { kinds: registeredJobKinds() };
  });

  /** Queue a sweep on demand; the same path the worker uses. */
  app.post('/admin/jobs/enqueue', async (req, reply) => {
    await requireCapability(app, req, 'SYSTEM');
    const body = (req.body ?? {}) as { kind?: string; payload?: Record<string, unknown> };
    if (!body.kind || !registeredJobKinds().includes(body.kind)) {
      throw notFound('Unknown job kind');
    }
    const id = await enqueue(body.kind, body.payload ?? {});
    reply.code(202);
    return { id };
  });
}

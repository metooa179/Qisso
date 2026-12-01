import type { FastifyInstance } from 'fastify';
import { readerDashboardQuerySchema } from '@qisso/shared';
import { parse } from '../../lib/http.js';
import { buildReaderDashboard, requestedSections } from './service.js';

/**
 * PRD §55. One call for the reader's own screen. The sections it does not build
 * are named in `omitted`, so a client that asked for two of them can tell the
 * difference between "empty" and "not requested" without guessing.
 */
export async function readerDashboardRoutes(app: FastifyInstance): Promise<void> {
  app.get('/me/dashboard', async (req) => {
    const auth = await app.authenticate(req);
    const query = parse(readerDashboardQuerySchema, req.query);
    return buildReaderDashboard({
      userId: auth.id,
      sections: requestedSections(query.sections),
      ...(query.limit ? { limit: query.limit } : {}),
    });
  });
}

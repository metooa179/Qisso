import type { FastifyInstance } from 'fastify';
import { analyticsQuerySchema } from '@qisso/shared';
import { requireCapability } from '../../lib/admin.js';
import { config } from '../../config.js';
import { cacheRemember } from '../../lib/cache.js';
import { parse } from '../../lib/http.js';
import { platformAnalytics } from './service.js';

/** The board aggregates the whole platform; a minute of staleness is invisible. */
const CACHE_TTL_SECONDS = 60;

export async function adminAnalyticsRoutes(app: FastifyInstance): Promise<void> {
  /**
   * §36: the platform board. One call per range, because every card must be
   * counted over the same window — a set of per-card endpoints would drift.
   */
  app.get('/admin/analytics', async (req) => {
    await requireCapability(app, req, 'ANALYTICS');
    const query = parse(analyticsQuerySchema, req.query);
    const key = `analytics:${query.days ?? `${query.from}:${query.to}`}`;
    // ?refresh=1 skips the cache: the button exists for "I just changed something".
    // Tests read the board right after writing data, so they always load fresh.
    const ttl = config.isTest ? 0 : CACHE_TTL_SECONDS;
    if (ttl === 0 || (req.query as { refresh?: string }).refresh === '1') {
      return platformAnalytics(query);
    }
    return cacheRemember(key, ttl, () => platformAnalytics(query));
  });
}

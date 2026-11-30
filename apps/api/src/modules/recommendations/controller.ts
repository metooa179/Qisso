import type { FastifyInstance } from 'fastify';
import { recommendationInsightQuerySchema, recommendationQuerySchema, recommendationRulesSchema } from '@qisso/shared';
import { audit, requireCapability } from '../../lib/admin.js';
import { parse } from '../../lib/http.js';
import { loadRules, recommendationInsights, recommendations, saveRules } from './service.js';

/**
 * PRD §29. The rails are the same for everyone; what changes is the viewer's
 * taste bundle. Signed-out readers still get trending and new writers, so the
 * screen is never empty just because nobody is signed in.
 */
export async function recommendationRoutes(app: FastifyInstance): Promise<void> {
  app.get('/recommendations', async (req) => {
    const viewer = await app.optionalUser(req);
    const query = parse(recommendationQuerySchema, req.query);
    return recommendations({
      userId: viewer?.id ?? null,
      limit: query.limit,
      ...(query.rails ? { rails: query.rails } : {}),
    });
  });

  app.get('/admin/recommendations/rules', async (req) => {
    await requireCapability(app, req, 'CONTENT');
    return loadRules();
  });

  app.patch('/admin/recommendations/rules', async (req) => {
    const actor = await requireCapability(app, req, 'CONTENT');
    const input = parse(recommendationRulesSchema.partial(), req.body);
    const saved = await saveRules(input, actor.id);
    await audit(actor.id, 'recommendation.rules.update', 'recommendation_rule', 'default', input);
    return saved;
  });

  app.get('/admin/recommendations/insights', async (req) => {
    await requireCapability(app, req, 'CONTENT');
    const query = parse(recommendationInsightQuerySchema, req.query);
    return recommendationInsights(query.days);
  });
}

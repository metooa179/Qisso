import type { FastifyInstance } from 'fastify';
import { homePreferenceSchema } from '@qisso/shared';
import { cacheRemember, referenceKeys } from '../../lib/cache.js';
import { badRequest } from '../../lib/errors.js';
import { parse } from '../../lib/http.js';
import { categoryCatalogue } from '../stories/categories.js';
import { contentLanguages } from '../settings/languages.js';
import { buildHomeFeed, loadHomePreferences, saveHomePreferences } from './home.js';

/**
 * The home dashboard. Signed-out readers get the popular arrangement; a session
 * brings taste, reading history and the reader's own section choices into it.
 */
export async function homeRoutes(app: FastifyInstance): Promise<void> {
  app.get('/home', async (req) => {
    const viewer = await app.optionalUser(req);
    // PRD §46: a signed-out visitor sees the same dashboard as every other one, so
    // it is built once per TTL instead of once per request.
    if (!viewer) {
      return cacheRemember(referenceKeys.homeAnonymous, 45, () => buildHomeFeed(null));
    }
    return buildHomeFeed(viewer);
  });

  app.get('/me/home', async (req) => {
    const viewer = await app.authenticate(req);
    return loadHomePreferences(viewer.id);
  });

  app.patch('/me/home', async (req) => {
    const viewer = await app.authenticate(req);
    const input = parse(homePreferenceSchema, req.body);

    if (input.interests?.length) {
      const shelves = new Set((await categoryCatalogue()).all.map((row) => row.slug));
      const unknown = input.interests.filter((slug: string) => !shelves.has(slug));
      if (unknown.length > 0) throw badRequest('unknown_interest', `Unknown interests: ${unknown.join(', ')}`);
    }

    if (input.languages?.length) {
      const allowed = new Set((await contentLanguages()).map((row) => row.code));
      const unknown = input.languages.filter((code: string) => !allowed.has(code));
      if (unknown.length > 0) throw badRequest('unknown_language', `Unknown languages: ${unknown.join(', ')}`);
    }

    return saveHomePreferences(viewer.id, input);
  });
}

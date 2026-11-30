import type { FastifyInstance } from 'fastify';
import { globalSearchSchema, searchHistoryQuerySchema, searchQuerySchema, searchSuggestSchema, searchTrendingSchema, searchRankingSchema, searchSynonymSchema, searchSynonymUpdateSchema, type SearchTrendingWindow } from '@qisso/shared';
import { audit, requireCapability } from '../../lib/admin.js';
import { parse } from '../../lib/http.js';
import { clearSearchHistory, createSynonym, deleteSearchHistoryEntry, deleteSynonym, listSynonyms, loadRanking, rankStories, recordSearch, saveRanking, searchAll, searchCategories, searchHistory, searchInsights, searchPeople, searchTags, suggestions, trendingSearches, updateSynonym } from './service.js';

/** Cursor values are plain offsets; the shared client encodes them for the wire. */
function cursorOf(raw: string | undefined): number {
  const value = Number.parseInt(raw ?? '0', 10);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Search (PRD §28): global, per-collection, suggestions, trending, the reader's
 * own history, and the admin's ranking and synonym controls.
 *
 * Reading is open to signed-out visitors — a catalogue nobody can search is a
 * catalogue nobody browses — but the history endpoints need a session.
 */
export async function searchRoutes(app: FastifyInstance): Promise<void> {
  app.get('/search', async (req) => {
    const query = parse(globalSearchSchema, req.query);
    const viewer = await app.optionalUser(req);
    return searchAll({
      q: query.q,
      types: query.types,
      language: query.language,
      limit: query.limit,
      viewerId: viewer?.id ?? null,
    });
  });

  app.get('/search/stories', async (req) => {
    const query = parse(searchQuerySchema, req.query);
    const viewer = await app.optionalUser(req);
    const page = await rankStories({
      q: query.q,
      language: query.language,
      limit: query.limit,
      cursor: cursorOf(query.cursor),
    });
    void recordSearch({
      userId: viewer?.id ?? null,
      query: query.q,
      kind: 'story',
      language: query.language ?? null,
      hits: page.total,
    });
    return page;
  });

  app.get('/search/people', async (req) => {
    const raw = req.query as { q?: string; kind?: string; limit?: string };
    const query = parse(searchQuerySchema, raw);
    const kind = raw.kind === 'user' ? 'user' : 'writer';
    const items = await searchPeople({ q: query.q, kind, limit: query.limit });
    const viewer = await app.optionalUser(req);
    void recordSearch({
      userId: viewer?.id ?? null,
      query: query.q,
      kind,
      hits: items.length,
    });
    return items;
  });

  app.get('/search/categories', async (req) => {
    const query = parse(searchQuerySchema, req.query);
    return searchCategories({ q: query.q, limit: query.limit });
  });

  app.get('/search/tags', async (req) => {
    const query = parse(searchQuerySchema, req.query);
    return searchTags({ q: query.q, limit: query.limit });
  });

  app.get('/search/suggestions', async (req) => {
    const query = parse(searchSuggestSchema, req.query);
    const viewer = await app.optionalUser(req);
    return suggestions({
      q: query.q,
      language: query.language,
      limit: query.limit,
      viewerId: viewer?.id ?? null,
    });
  });

  app.get('/search/trending', async (req) => {
    const query = parse(searchTrendingSchema, req.query);
    return trendingSearches({
      window: query.window as SearchTrendingWindow,
      limit: query.limit,
    });
  });

  app.get('/me/search-history', async (req) => {
    const viewer = await app.authenticate(req);
    const query = parse(searchHistoryQuerySchema, req.query);
    return searchHistory(viewer.id, query.limit);
  });

  app.delete('/me/search-history/:id', async (req) => {
    const viewer = await app.authenticate(req);
    const { id } = req.params as { id: string };
    return deleteSearchHistoryEntry(viewer.id, id);
  });

  app.delete('/me/search-history', async (req) => {
    const viewer = await app.authenticate(req);
    return clearSearchHistory(viewer.id);
  });

  /* ------------------------------------------------------------- admin §28 */

  app.get('/admin/search/ranking', async (req) => {
    await requireCapability(app, req, 'CONTENT');
    return loadRanking();
  });

  app.patch('/admin/search/ranking', async (req) => {
    const actor = await requireCapability(app, req, 'CONTENT');
    const input = parse(searchRankingSchema.partial(), req.body);
    const saved = await saveRanking(input);
    await audit(actor.id, 'search.ranking.update', 'search_ranking', 'default', input);
    return saved;
  });

  app.get('/admin/search/synonyms', async (req) => {
    await requireCapability(app, req, 'CONTENT');
    return listSynonyms();
  });

  app.post('/admin/search/synonyms', async (req, reply) => {
    const actor = await requireCapability(app, req, 'CONTENT');
    const input = parse(searchSynonymSchema, req.body);
    const created = await createSynonym(input);
    await audit(actor.id, 'search.synonym.create', 'search_synonym', created.id, {
      term: created.term,
    });
    reply.code(201);
    return created;
  });

  app.patch('/admin/search/synonyms/:id', async (req) => {
    const { id } = req.params as { id: string };
    const actor = await requireCapability(app, req, 'CONTENT');
    const input = parse(searchSynonymUpdateSchema, req.body);
    const updated = await updateSynonym(id, input);
    await audit(actor.id, 'search.synonym.update', 'search_synonym', id, input);
    return updated;
  });

  app.delete('/admin/search/synonyms/:id', async (req) => {
    const { id } = req.params as { id: string };
    const actor = await requireCapability(app, req, 'CONTENT');
    const removed = await deleteSynonym(id);
    await audit(actor.id, 'search.synonym.delete', 'search_synonym', id);
    return removed;
  });

  app.get('/admin/search/insights', async (req) => {
    await requireCapability(app, req, 'CONTENT');
    return searchInsights();
  });
}

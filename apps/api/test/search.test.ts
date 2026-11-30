import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type {
  SearchCategoryHit,
  SearchHistoryEntry,
  SearchInsights,
  SearchPersonHit,
  SearchRankingView,
  SearchResponse,
  SearchStoryPage,
  SearchSuggestion,
  SearchSynonymView,
  SearchTagHit,
  SearchTrendingTerm,
} from '@qisso/shared';
import { prisma } from '../src/lib/db.js';
import { openSearchStoryScores, searchEngineName } from '../src/modules/search/opensearch.js';
import {
  matchStrength,
  normalizeQuery,
  queryTokens,
  stemVariants,
} from '../src/modules/search/text.js';
import {
  addChapter,
  createStory,
  makeApp,
  publishStory,
  registerUser,
  resetDb,
  type TestUser,
} from './helpers.js';

let app: FastifyInstance;

beforeAll(async () => {
  app = await makeApp();
});

afterAll(async () => {
  await app.close();
});

beforeEach(async () => {
  await resetDb();
});

async function published(
  writer: TestUser,
  overrides: Partial<{ title: string; description: string; language: string; tags: string[] }> = {},
) {
  const story = await createStory(app, writer, overrides);
  if (overrides.tags?.length) {
    await app.inject({
      method: 'PATCH',
      url: `/stories/${story.id}`,
      headers: writer.auth,
      payload: { tags: overrides.tags },
    });
  }
  await addChapter(app, writer, story.id, { publish: true });
  await publishStory(app, writer, story.id);
  return story;
}

async function admin(): Promise<TestUser> {
  const user = await registerUser(app, { role: 'READER' });
  await prisma.user.update({ where: { id: user.id }, data: { role: 'ADMIN' } });
  return user;
}

function search(url: string, user?: TestUser) {
  return app.inject({ method: 'GET', url, headers: user?.auth });
}

describe('search — global (PRD §28)', () => {
  it('answers stories, writers, categories and tags in one call', async () => {
    const writer = await registerUser(app, { role: 'WRITER', displayName: 'रात वाली लेखिका' });
    await published(writer, {
      title: 'दीये की रात',
      description: 'एक दीया और एक लंबी रात।',
      tags: ['दीया', 'रात'],
    });
    await published(writer, {
      title: 'सुबह की धूप',
      description: 'एक सुबह, एक खिड़की।',
      tags: ['धूप'],
    });

    const response = await search('/search?q=दीया');
    expect(response.statusCode).toBe(200);
    const body = response.json() as SearchResponse;

    expect(body.engine).toBe('sql');
    expect(body.terms).toContain('दीया');
    expect(body.stories.items.map((hit) => hit.story.title)).toEqual(['दीये की रात']);
    expect(body.stories.items[0]?.matchedOn).toBe('title');
    expect(body.tags.items.map((row) => row.tag)).toContain('दीया');
    expect(body.writers.total).toBe(0);
    expect(body.took).toBeGreaterThanOrEqual(0);
  });

  it('finds a writer by name and a reader by handle', async () => {
    await registerUser(app, { role: 'WRITER', displayName: 'सुनीता वर्मा' });
    await registerUser(app, { role: 'READER', displayName: 'सुनीता पाठक' });

    const body = (await search('/search?q=सुनीता')).json() as SearchResponse;
    expect(body.writers.items.map((row) => row.displayName)).toEqual(['सुनीता वर्मा']);
    expect(body.users.items.map((row) => row.displayName)).toEqual(['सुनीता पाठक']);
  });

  it('finds a shelf by its Hindi label and its English name', async () => {
    const byLabel = (await search('/search?q=प्रेम')).json() as SearchResponse;
    expect(byLabel.categories.items.length).toBeGreaterThan(0);

    const byEnglish = (await search('/search?q=romance')).json() as SearchResponse;
    expect(byEnglish.categories.items.some((row) => row.slug === 'romance')).toBe(true);
  });

  it('honours the language filter and the types narrowing', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    await published(writer, { title: 'दीये की रात', language: 'hi' });
    await published(writer, { title: 'The Night Lamp', language: 'en' });

    const hindi = (await search('/search?q=दीये&language=hi')).json() as SearchResponse;
    expect(hindi.stories.items).toHaveLength(1);
    expect(hindi.stories.items[0]?.story.language).toBe('hi');

    const english = (await search('/search?q=दीये&language=en')).json() as SearchResponse;
    expect(english.stories.items).toHaveLength(0);

    const tagsOnly = (await search('/search?q=दीया&types=tag')).json() as SearchResponse;
    expect(tagsOnly.stories.items).toHaveLength(0);
    expect(tagsOnly.writers.items).toHaveLength(0);
  });

  it('leaves drafts and unpublished stories out of the index', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    await createStory(app, writer, { title: 'अधूरी कहानी दीये की' });

    const body = (await search('/search?q=दीये')).json() as SearchResponse;
    expect(body.stories.total).toBe(0);
  });
});

describe('search — ranking (PRD §28)', () => {
  it('ranks a title match above a summary match', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    await published(writer, { title: 'दीये की रात', description: 'रोशनी की कहानी।' });
    await published(writer, { title: 'लंबा सफ़र', description: 'रास्ते में एक दीया जलता रहा।' });

    const page = (await search('/search/stories?q=दीया')).json() as SearchStoryPage;
    expect(page.items).toHaveLength(2);
    expect(page.items[0]?.story.title).toBe('दीये की रात');
    expect(page.items[0]?.matchedOn).toBe('title');
    expect(page.items[0]?.score).toBe(100);
    expect(page.items[1]?.matchedOn).toBe('description');
  });

  it('lets an admin reweight the ranker and changes the order', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    await published(writer, { title: 'दीये की रात', description: 'रोशनी की कहानी।' });
    await published(writer, { title: 'लंबा सफ़र', description: 'रास्ते में एक दीया जलता रहा।' });

    const staff = await admin();
    const saved = await app.inject({
      method: 'PATCH',
      url: '/admin/search/ranking',
      headers: staff.auth,
      payload: { title: 0, description: 100 },
    });
    expect(saved.statusCode).toBe(200);
    expect((saved.json() as SearchRankingView).customised).toBe(true);

    const page = (await search('/search/stories?q=दीया')).json() as SearchStoryPage;
    expect(page.items[0]?.story.title).toBe('लंबा सफ़र');
    expect(page.items[0]?.matchedOn).toBe('description');

    const current = (await app.inject({
      method: 'GET',
      url: '/admin/search/ranking',
      headers: staff.auth,
    })).json() as SearchRankingView;
    expect(current.title).toBe(0);
    expect(current.description).toBe(100);
  });

  it('refuses ranking changes from a non-admin', async () => {
    const reader = await registerUser(app);
    const response = await app.inject({
      method: 'PATCH',
      url: '/admin/search/ranking',
      headers: reader.auth,
      payload: { title: 1 },
    });
    expect(response.statusCode).toBe(403);
  });

  it('finds a story through a synonym and says which word led there', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    await published(writer, { title: 'दीये की रात', description: 'रोशनी की कहानी।' });

    const staff = await admin();
    const created = await app.inject({
      method: 'POST',
      url: '/admin/search/synonyms',
      headers: staff.auth,
      payload: { term: 'lamp', expansion: ['दीया', 'दीये'] },
    });
    expect(created.statusCode).toBe(201);

    const page = (await search('/search/stories?q=lamp')).json() as SearchStoryPage;
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.story.title).toBe('दीये की रात');
    expect(page.items[0]?.matchedVia).toBe('lamp');

    const duplicate = await app.inject({
      method: 'POST',
      url: '/admin/search/synonyms',
      headers: staff.auth,
      payload: { term: 'lamp', expansion: ['दीपक'] },
    });
    expect(duplicate.statusCode).toBe(409);
  });

  it('lists, edits and deletes synonym groups', async () => {
    const staff = await admin();
    const created = (await app.inject({
      method: 'POST',
      url: '/admin/search/synonyms',
      headers: staff.auth,
      payload: { term: 'Katha', expansion: ['कहानी'] },
    })).json() as SearchSynonymView;
    expect(created.term).toBe('katha');

    const updated = (await app.inject({
      method: 'PATCH',
      url: `/admin/search/synonyms/${created.id}`,
      headers: staff.auth,
      payload: { expansion: ['कहानी', 'कथा'] },
    })).json() as SearchSynonymView;
    expect(updated.expansion).toEqual(['कहानी', 'कथा']);

    const list = (await app.inject({
      method: 'GET',
      url: '/admin/search/synonyms',
      headers: staff.auth,
    })).json() as SearchSynonymView[];
    expect(list).toHaveLength(1);

    const removed = await app.inject({
      method: 'DELETE',
      url: `/admin/search/synonyms/${created.id}`,
      headers: staff.auth,
    });
    expect(removed.statusCode).toBe(200);
    expect(await prisma.searchSynonym.count()).toBe(0);
  });
});

describe('search — suggestions, trending and history (PRD §28)', () => {
  it('suggests titles, shelves and tags as the reader types', async () => {
    const writer = await registerUser(app, { role: 'WRITER', displayName: 'दीया शर्मा' });
    await published(writer, { title: 'दीये की रात', tags: ['दीया'] });

    const body = (await search('/search/suggestions?q=दी')).json() as SearchSuggestion[];
    expect(body.length).toBeGreaterThan(0);
    expect(body[0]).toMatchObject({ kind: 'story', text: 'दीये की रात' });
    expect(body.some((row) => row.kind === 'writer')).toBe(true);
  });

  it('answers an empty query with the reader history and what is trending', async () => {
    const reader = await registerUser(app);
    await search('/search?q=दीया', reader);
    await new Promise((resolve) => setTimeout(resolve, 25));

    const body = (await search('/search/suggestions?q=', reader)).json() as SearchSuggestion[];
    expect(body.some((row) => row.kind === 'history' && row.text === 'दीया')).toBe(true);
  });

  it('trends what people searched and drops terms that found nothing', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    await published(writer, { title: 'दीये की रात' });

    await search('/search?q=दीया');
    await search('/search?q=दीया');
    await search('/search?q=ऐसा कुछ नहीं');
    await new Promise((resolve) => setTimeout(resolve, 25));

    const body = (await search('/search/trending?window=week')).json() as SearchTrendingTerm[];
    expect(body[0]).toMatchObject({ query: 'दीया', count: 2 });
    expect(body.some((row) => row.query === 'ऐसा कुछ नहीं')).toBe(false);
  });

  it('keeps a signed-in reader history, newest first, and clears it on request', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    await published(writer, { title: 'दीये की रात' });
    const reader = await registerUser(app);

    await search('/search?q=दीया', reader);
    await new Promise((resolve) => setTimeout(resolve, 25));
    await search('/search?q=रात', reader);
    await new Promise((resolve) => setTimeout(resolve, 25));

    const history = (await search('/me/search-history', reader)).json() as SearchHistoryEntry[];
    expect(history.map((row) => row.query)).toEqual(['रात', 'दीया']);
    expect(history[1]?.hits).toBeGreaterThan(0);

    const removed = await app.inject({
      method: 'DELETE',
      url: `/me/search-history/${history[0]!.id}`,
      headers: reader.auth,
    });
    expect(removed.statusCode).toBe(200);

    const afterOne = (await search('/me/search-history', reader)).json() as SearchHistoryEntry[];
    expect(afterOne.map((row) => row.query)).toEqual(['दीया']);

    const cleared = await app.inject({
      method: 'DELETE',
      url: '/me/search-history',
      headers: reader.auth,
    });
    expect((cleared.json() as { removed: number }).removed).toBe(1);
    expect((await search('/me/search-history', reader)).json()).toEqual([]);
  });

  it('never shows another reader history and keeps anonymous searches out of it', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    await published(writer, { title: 'दीये की रात' });
    const reader = await registerUser(app);
    await search('/search?q=दीया', reader);
    await search('/search?q=दीया');

    const other = await registerUser(app);
    expect((await search('/me/search-history', other)).json()).toEqual([]);

    const anonymous = await search('/me/search-history');
    expect(anonymous.statusCode).toBe(401);

    // The anonymous search still counts towards trending.
    await new Promise((resolve) => setTimeout(resolve, 25));
    const trending = (await search('/search/trending')).json() as SearchTrendingTerm[];
    expect(trending.map((row) => row.query)).toContain('दीया');
  });

  it('reports volume, misses and the words behind them to an admin', async () => {
    const staff = await admin();
    await search('/search?q=कुछ भी');
    await search('/search?q=कुछ भी');
    await new Promise((resolve) => setTimeout(resolve, 25));

    const body = (await app.inject({
      method: 'GET',
      url: '/admin/search/insights',
      headers: staff.auth,
    })).json() as SearchInsights;

    expect(body.searches).toBeGreaterThanOrEqual(2);
    expect(body.empty).toBeGreaterThanOrEqual(2);
    expect(body.emptyQueries[0]?.query).toBe('कुछ भी');
    expect(body.engine).toBe('sql');
  });
});

describe('search — engine selection (PRD §28)', () => {
  it('uses the database ranker when no cluster is configured', () => {
    expect(searchEngineName()).toBe('sql');
  });

  it('returns null instead of throwing when the cluster is unreachable', async () => {
    const scores = await openSearchStoryScores(
      {
        url: 'http://127.0.0.1:1',
        index: 'qisso-stories',
        timeoutMs: 200,
      },
      { q: 'दीया', size: 5 },
    );
    expect(scores).toBeNull();
  });

  it('searches tags and shelves on their own endpoints', async () => {
    const writer = await registerUser(app, { role: 'WRITER' });
    await published(writer, { title: 'दीये की रात', tags: ['दीया', 'रात'] });

    const tags = (await search('/search/tags?q=दीया')).json() as SearchTagHit[];
    expect(tags[0]).toMatchObject({ tag: 'दीया', storyCount: 1 });

    const shelves = (await search('/search/categories?q=drama')).json() as SearchCategoryHit[];
    expect(shelves[0]?.slug).toBe('drama');

    const writers = (await search('/search/people?q=User&kind=writer')).json() as SearchPersonHit[];
    expect(writers).toHaveLength(1);
  });
});

describe('search — query text (PRD §28)', () => {
  it('keeps Devanagari vowel signs inside a token', () => {
    expect(queryTokens(normalizeQuery('  कुछ भी  '))).toEqual(['कुछ', 'भी']);
    expect(normalizeQuery('#दीया')).toBe('दीया');
  });

  it('stems an inflected word but never down to two letters', () => {
    expect(stemVariants(['दीया'])).toEqual(['दीय']);
    expect(stemVariants(['दीये'])).toEqual(['दीय']);
    expect(stemVariants(['भी'])).toEqual([]);
    expect(stemVariants(['रात'])).toEqual([]);
  });

  it('scores a whole field above a prefix, a prefix above a mid-word hit', () => {
    expect(matchStrength('दीये की रात', 'दीये की रात')).toBe(1);
    expect(matchStrength('दीये की रात', 'दीये')).toBe(0.8);
    expect(matchStrength('दीये की रात', 'की')).toBe(0.7);
    expect(matchStrength('दीये की रात', 'रा')).toBe(0.6);
    expect(matchStrength('दीये की रात', 'ये')).toBe(0.4);
    expect(matchStrength('दीये की रात', 'चाँद')).toBe(0);
  });
});

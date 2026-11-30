import { config } from '../../config.js';

export interface OpenSearchTarget {
  url: string;
  index: string;
  username?: string;
  password?: string;
  timeoutMs: number;
}

/** The cluster to ask, or null when the deployment has not configured one. */
export function openSearchTarget(): OpenSearchTarget | null {
  const url = config.search.openSearchUrl;
  if (!url) return null;
  return {
    url: url.replace(/\/+$/, ''),
    index: config.search.openSearchIndex,
    username: config.search.openSearchUsername,
    password: config.search.openSearchPassword,
    timeoutMs: config.search.openSearchTimeoutMs,
  };
}

/**
 * Story ids and scores from OpenSearch, or null when the cluster did not answer.
 *
 * Callers must treat null as "use the database ranker": search is a primary
 * surface, so a cluster that is down, slow or mapped wrongly must degrade the
 * ranking, never the page.
 */
export async function openSearchStoryScores(
  target: OpenSearchTarget,
  params: { q: string; language?: string; size: number },
): Promise<Map<string, number> | null> {
  const auth =
    target.username && target.password
      ? `Basic ${Buffer.from(`${target.username}:${target.password}`).toString('base64')}`
      : null;

  const filters: unknown[] = [
    { terms: { status: ['ONGOING', 'COMPLETED', 'ON_HOLD', 'DISCONTINUED'] } },
  ];
  if (params.language) filters.push({ term: { language: params.language } });

  try {
    const response = await fetch(`${target.url}/${target.index}/_search`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(auth ? { authorization: auth } : {}),
      },
      body: JSON.stringify({
        size: params.size,
        _source: false,
        query: {
          bool: {
            must: [
              {
                multi_match: {
                  query: params.q,
                  fields: ['title^3', 'tags^2', 'author^1.5', 'description'],
                  fuzziness: 'AUTO',
                  type: 'best_fields',
                },
              },
            ],
            filter: filters,
          },
        },
      }),
      signal: AbortSignal.timeout(target.timeoutMs),
    });

    if (!response.ok) return null;
    const body = (await response.json()) as {
      hits?: { hits?: { _id?: string; _score?: number }[] };
    };
    const rows = body.hits?.hits ?? [];
    const scores = new Map<string, number>();
    for (const row of rows) {
      if (row._id && typeof row._score === 'number') scores.set(row._id, row._score);
    }
    return scores.size > 0 ? scores : null;
  } catch {
    return null;
  }
}

/** Which engine is live, for the response payload and the admin panel. */
export function searchEngineName(): 'sql' | 'opensearch' {
  return config.search.openSearchUrl ? 'opensearch' : 'sql';
}

import type { FastifyInstance, RouteOptions } from 'fastify';

/**
 * PRD §40: the API documents itself. Routes are captured as Fastify registers
 * them, so the published spec is the running table — a route that is not in the
 * document does not exist, and one in the document is guaranteed to be mounted.
 */
export const CANONICAL_PREFIX = '/api/v1';

/** Routes a signed-out caller may reach. Everything else answers 401 (or 403 where a
 * 401 would tell an anonymous caller that a paywalled chapter exists). */
export const PUBLIC_ROUTES: ReadonlySet<string> = new Set([
  'GET /health',
  'GET /metrics',
  'GET /openapi.json',
  'GET /docs',
  'POST /auth/register',
  'POST /auth/login',
  'POST /auth/refresh',
  'POST /auth/social',
  'POST /auth/phone/request',
  'POST /auth/phone/verify',
  'POST /auth/password/forgot',
  'POST /auth/password/forgot/otp',
  'POST /auth/password/reset',
  'POST /auth/password/reset/otp',
  'POST /auth/email/verify/confirm',
  'GET /stories',
  'GET /stories/featured',
  'GET /stories/:slug',
  'GET /stories/:slug/similar',
  'GET /stories/:id/translations',
  'GET /stories/:id/comments',
  'GET /stories/:storyId/chapters/:index',
  'GET /categories',
  'GET /home',
  'GET /feed/for-you',
  'GET /recommendations',
  'GET /search',
  'GET /search/stories',
  'GET /search/categories',
  'GET /search/tags',
  'GET /search/people',
  'GET /search/suggestions',
  'GET /search/trending',
  'GET /users/:id',
  'GET /users/:id/stories',
  'GET /users/:id/followers',
  'GET /users/:id/following',
  'GET /writers/:id',
  'GET /posts',
  'GET /coin-packs',
  'GET /membership/plans',
  'GET /payments/methods',
  'GET /payments/store',
  'GET /revenue-share',
  'GET /languages',
  'GET /platform',
  'GET /features',
  'GET /ads/config',
  'GET /ads/ssv',
  'GET /reader/policy',
  'GET /support/faq',
  'POST /support/chat',
  'GET /chapters/:id/feedback',
  'GET /ads/reward-eligibility/:chapterId',
  'POST /stories/:idOrSlug/share',
  'POST /ads/event',
  'POST /copyright/notices',
  'POST /ads/impression',
  'GET /realtime',
  'POST /payments/webhook',
  'GET /uploads/:file',
]);

declare module 'fastify' {
  interface FastifyInstance {
    /** Filled by `collectRoutes`; the spec, the docs page and the contract test read it. */
    apiRoutes: RouteInfo[];
  }
}

export type RouteInfo = {
  method: string;
  url: string;
  /** First path segment: the module that owns the route. */
  tag: string;
  summary: string;
  public: boolean;
  operationId: string;
};

const IGNORED_METHODS = new Set(['HEAD', 'OPTIONS']);

/** A route can spell its own summary in `config.summary`; otherwise the path reads as one. */
function humanise(url: string): string {
  return url
    .split('/')
    .filter(Boolean)
    .map((part) => (part.startsWith(':') ? `(${part.slice(1)})` : part.replace(/-/g, ' ')))
    .join(' ');
}

function operationId(method: string, url: string): string {
  const slug = url
    .split('/')
    .filter(Boolean)
    .map((part) => (part.startsWith(':') ? `by_${part.slice(1)}` : part.replace(/-/g, '_')))
    .join('_');
  return `${method.toLowerCase()}_${slug}`;
}

/** Wire this in before any module registers, or the list comes back empty. */
export function collectRoutes(app: FastifyInstance, into: RouteInfo[] = []): RouteInfo[] {
  app.addHook('onRoute', (route: RouteOptions) => {
    const methods = Array.isArray(route.method) ? route.method : [route.method];
    for (const method of methods) {
      if (IGNORED_METHODS.has(method)) continue;
      const url = route.url;
      const key = `${method} ${url}`;
      const config = (route.config ?? {}) as { summary?: string };
      into.push({
        method,
        url,
        tag: url.split('/').filter(Boolean)[0] ?? 'root',
        summary: config.summary ?? humanise(url),
        public: PUBLIC_ROUTES.has(key),
        operationId: operationId(method, url),
      });
    }
  });
  return into;
}

function pathParams(url: string): { name: string; in: 'path'; required: true; schema: { type: 'string' } }[] {
  return url
    .split('/')
    .filter((part) => part.startsWith(':'))
    .map((part) => ({
      name: part.slice(1),
      in: 'path' as const,
      required: true as const,
      schema: { type: 'string' as const },
    }));
}

export type OpenApiDocument = Record<string, unknown>;

export function buildOpenApiDocument(routes: RouteInfo[], version: string): OpenApiDocument {
  const paths: Record<string, Record<string, unknown>> = {};

  for (const route of routes) {
    const path = route.url.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
    const params = pathParams(route.url);
    paths[path] ??= {};
    paths[path][route.method.toLowerCase()] = {
      tags: [route.tag],
      summary: route.summary,
      operationId: route.operationId,
      ...(params.length > 0 ? { parameters: params } : {}),
      ...(route.public ? { security: [] } : { security: [{ bearerAuth: [] }] }),
      responses: {
        '200': { description: 'Success' },
        ...(route.public ? {} : { '401': { description: 'Missing or expired token' } }),
        '429': { description: 'Rate limited' },
      },
    };
  }

  return {
    openapi: '3.1.0',
    info: {
      title: 'Qisso API',
      version,
      description: [
        'The API behind the Qisso apps (web, iOS, Android, desktop).',
        '',
        `Every path is served under \`${CANONICAL_PREFIX}\`; the bare path answers the same`,
        'route with a `Deprecation` header and a `Link` to the versioned surface.',
        '',
        'Authenticate with `Authorization: Bearer <token>`. A route with no lock in this',
        'document is one of the few a signed-out visitor may call.',
      ].join('\n'),
    },
    servers: [{ url: CANONICAL_PREFIX }],
    tags: [...new Set(routes.map((route) => route.tag))].sort().map((name) => ({ name })),
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      },
    },
    paths,
  };
}

/**
 * A dependency-free viewer: the desktop app ships offline, so the docs page
 * cannot lean on a CDN for its UI.
 */
export function docsHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Qisso API</title>
<style>
  :root { color-scheme: dark; --ink: #0f1115; --panel: #171a21; --line: #262b36; --text: #e7e9ee; --muted: #9aa3b2; --accent: #4fd1c5; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 15px/1.55 system-ui, -apple-system, 'Segoe UI', sans-serif; background: var(--ink); color: var(--text); }
  header { padding: 28px 32px 18px; border-bottom: 1px solid var(--line); }
  h1 { margin: 0 0 6px; font-size: 22px; letter-spacing: .2px; }
  p.lead { margin: 0; color: var(--muted); max-width: 70ch; }
  .auth { margin-top: 16px; display: flex; gap: 8px; flex-wrap: wrap; }
  .auth input { flex: 1 1 320px; padding: 9px 12px; border-radius: 8px; border: 1px solid var(--line); background: var(--panel); color: var(--text); }
  .auth button { padding: 9px 14px; border-radius: 8px; border: 1px solid var(--accent); background: transparent; color: var(--accent); cursor: pointer; }
  main { padding: 22px 32px 60px; }
  section { margin-bottom: 26px; }
  h2 { font-size: 13px; text-transform: uppercase; letter-spacing: 1.4px; color: var(--accent); margin: 0 0 10px; }
  .op { display: flex; gap: 12px; align-items: baseline; padding: 8px 0; border-bottom: 1px solid var(--line); }
  .m { font: 600 11px/1 ui-monospace, monospace; padding: 5px 8px; border-radius: 5px; min-width: 62px; text-align: center; }
  .GET { background: #14312f; color: #6ee7d7; } .POST { background: #1d2f16; color: #a3e635; }
  .PATCH { background: #33280f; color: #fbbf24; } .PUT { background: #2a2413; color: #fcd34d; }
  .DELETE { background: #36191c; color: #fca5a5; }
  code { font: 13px/1.4 ui-monospace, monospace; }
  .path { color: var(--text); }
  .sum { color: var(--muted); font-size: 13px; }
  .lock { color: var(--muted); font-size: 12px; margin-left: auto; border: 1px solid var(--line); border-radius: 999px; padding: 2px 9px; }
  .lock.open { color: #6ee7d7; border-color: #14312f; }
  .error { color: #fca5a5; }
</style>
</head>
<body>
<header>
  <h1>Qisso API</h1>
  <p class="lead" id="lead">Loading the spec…</p>
  <div class="auth">
    <input id="token" placeholder="Paste a bearer token to try calls (kept in this tab only)" />
    <button id="go">Try the next GET</button>
  </div>
</header>
<main id="main"></main>
<script>
  const tokenInput = document.getElementById('token');
  tokenInput.value = sessionStorage.getItem('qisso.token') || '';
  tokenInput.addEventListener('input', () => sessionStorage.setItem('qisso.token', tokenInput.value));

  fetch('openapi.json').then((r) => r.json()).then((spec) => {
    document.getElementById('lead').textContent = spec.info.description
      .replace(/\\u0060/g, '')
      .replace(/[\\s\\n]+/g, ' ');
    const groups = new Map();
    for (const [path, ops] of Object.entries(spec.paths)) {
      for (const [method, op] of Object.entries(ops)) {
        const tag = (op.tags && op.tags[0]) || 'root';
        if (!groups.has(tag)) groups.set(tag, []);
        groups.get(tag).push({ path, method, op });
      }
    }
    const main = document.getElementById('main');
    for (const tag of [...groups.keys()].sort()) {
      const section = document.createElement('section');
      const h2 = document.createElement('h2');
      h2.textContent = tag;
      section.appendChild(h2);
      for (const { path, method, op } of groups.get(tag).sort((a, b) => a.path.localeCompare(b.path))) {
        const row = document.createElement('div');
        row.className = 'op';
        row.innerHTML = '<span class="m ' + method.toUpperCase() + '">' + method.toUpperCase() + '</span>' +
          '<code class="path">' + path + '</code>' +
          '<span class="sum">' + (op.summary || '') + '</span>' +
          '<span class="lock' + (op.security && op.security.length ? '' : ' open') + '">' +
            (op.security && op.security.length ? 'token' : 'public') + '</span>';
        section.appendChild(row);
      }
      main.appendChild(section);
    }
  }).catch((err) => {
    document.getElementById('lead').innerHTML = '<span class="error">Could not load the spec: ' + err + '</span>';
  });

  document.getElementById('go').addEventListener('click', async () => {
    const out = document.getElementById('lead');
    try {
      const res = await fetch('stories', { headers: tokenInput.value ? { Authorization: 'Bearer ' + tokenInput.value } : {} });
      out.textContent = 'GET /stories → ' + res.status + ' ' + res.statusText;
    } catch (err) {
      out.textContent = 'GET /stories failed: ' + err;
    }
  });
</script>
</body>
</html>`;
}

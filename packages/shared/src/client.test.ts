import { describe, expect, it, vi } from 'vitest';
import { ApiError, QissoClient } from './client.js';

function clientReturning(
  status: number,
  options: { token?: string | null; onUnauthorized?: (error: ApiError) => void } = {},
) {
  const calls: string[] = [];
  const fetchImpl = vi.fn(async (url: string) => {
    calls.push(String(url));
    return new Response(JSON.stringify({ error: { code: 'unauthorized', message: 'gone' } }), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as unknown as typeof fetch;
  const client = new QissoClient({
    baseUrl: 'https://api.qisso.test',
    getToken: () => options.token ?? null,
    fetchImpl,
    onUnauthorized: options.onUnauthorized,
  });
  return { client, calls };
}

describe('session expiry signal', () => {
  it('reports a 401 on a signed-in request so the platform can drop the token', async () => {
    const seen: ApiError[] = [];
    const { client } = clientReturning(401, { token: 'stale', onUnauthorized: (e) => seen.push(e) });

    await expect(client.me()).rejects.toBeInstanceOf(ApiError);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.status).toBe(401);
  });

  it('stays quiet when a wrong password is the reason for the 401', async () => {
    const onUnauthorized = vi.fn();
    const { client } = clientReturning(401, { token: 'stale', onUnauthorized });

    await expect(client.login({ email: 'a@b.test', password: 'nope' })).rejects.toBeInstanceOf(
      ApiError,
    );
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('stays quiet when no token was sent, so anonymous browsing is unaffected', async () => {
    const onUnauthorized = vi.fn();
    const { client } = clientReturning(401, { token: null, onUnauthorized });

    await expect(client.me()).rejects.toBeInstanceOf(ApiError);
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('stays quiet on success', async () => {
    const onUnauthorized = vi.fn();
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify({ id: 'u1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    ) as unknown as typeof fetch;
    const client = new QissoClient({
      baseUrl: 'https://api.qisso.test',
      getToken: () => 'tok',
      fetchImpl,
      onUnauthorized,
    });

    await client.me();
    expect(onUnauthorized).not.toHaveBeenCalled();
  });
});

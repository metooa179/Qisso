import { createServer, type Server } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  cacheRemember,
  createMemoryCache,
  getCache,
  setCacheForTests,
  type CacheDriver,
} from '../src/lib/cache.js';
import { createDiskStorage, createS3Storage, setStorageForTests } from '../src/lib/storage.js';
import { createLogShipper } from '../src/lib/logger.js';
import { makeApp, registerUser, resetDb } from './helpers.js';

describe('Cache layer (§37.3)', () => {
  afterEach(() => setCacheForTests(null));

  it('returns what it stored', async () => {
    const cache = createMemoryCache();
    await cache.set('k', 'v', 30);
    expect(await cache.get('k')).toBe('v');
  });

  it('forgets an entry once its ttl passes', async () => {
    const cache = createMemoryCache();
    await cache.set('k', 'v', 0);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(await cache.get('k')).toBeNull();
  });

  it('loads once and serves the second call from the cache', async () => {
    let loads = 0;
    const loader = async () => {
      loads += 1;
      return { total: loads };
    };

    const first = await cacheRemember('board', 60, loader);
    const second = await cacheRemember('board', 60, loader);

    expect(loads).toBe(1);
    expect(second).toEqual(first);
  });

  it('survives a cache that throws and still answers', async () => {
    const broken: CacheDriver = {
      kind: 'memory',
      get: async () => {
        throw new Error('redis down');
      },
      set: async () => {
        throw new Error('redis down');
      },
      del: async () => {},
      close: async () => {},
    };
    setCacheForTests(broken);

    const value = await cacheRemember('board', 60, async () => ({ ok: true }));
    expect(value).toEqual({ ok: true });
  });

  it('falls back to memory when no Redis is configured', async () => {
    setCacheForTests(null);
    const cache = await getCache();
    expect(cache.kind).toBe('memory');
  });
});

describe('Object storage (§37.3)', () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'qisso-storage-'));
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('writes and reads through the disk driver', async () => {
    const storage = createDiskStorage(`${dir}/`);
    await storage.put('cover.png', Buffer.from('hello'), 'image/png');

    expect(await storage.read('cover.png')).toEqual(Buffer.from('hello'));
    expect(storage.urlFor('cover.png')).toBe('/api/uploads/cover.png');
    expect(await storage.read('missing.png')).toBeNull();
  });

  it('uploads to an S3-compatible endpoint and returns the CDN url', async () => {
    const received: Array<{ method: string; url: string; body: string; contentType?: string }> = [];
    const server: Server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk) => chunks.push(chunk as Buffer));
      req.on('end', () => {
        received.push({
          method: req.method ?? '',
          url: req.url ?? '',
          body: Buffer.concat(chunks).toString(),
          contentType: req.headers['content-type'],
        });
        res.setHeader('ETag', '"abc"');
        res.end();
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;

    try {
      const storage = await createS3Storage({
        bucket: 'qisso-media',
        region: 'auto',
        endpoint: `http://127.0.0.1:${port}`,
        accessKeyId: 'test-key',
        secretAccessKey: 'test-secret',
        publicUrl: 'https://cdn.qisso.app',
        forcePathStyle: true,
      });

      await storage.put('abc123.png', Buffer.from('png-bytes'), 'image/png');

      expect(received).toHaveLength(1);
      expect(received[0]!.method).toBe('PUT');
      // Path-style addressing is what MinIO and R2 expect.
      expect(received[0]!.url.split('?')[0]).toBe('/qisso-media/abc123.png');
      expect(received[0]!.body).toBe('png-bytes');
      expect(received[0]!.contentType).toBe('image/png');

      expect(storage.urlFor('abc123.png')).toBe('https://cdn.qisso.app/abc123.png');
      // S3 keeps the bytes; the API only redirects.
      expect(await storage.read('abc123.png')).toBeNull();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe('Uploads land in object storage (§37.3)', () => {
  const PNG_DATA_URL =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

  afterEach(() => setStorageForTests(null));

  it('stores the cover in the bucket and answers with the CDN url', async () => {
    const received: Array<{ url: string; contentType?: string; size: number }> = [];
    const server: Server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk) => chunks.push(chunk as Buffer));
      req.on('end', () => {
        received.push({
          url: req.url ?? '',
          contentType: req.headers['content-type'],
          size: Buffer.concat(chunks).length,
        });
        res.setHeader('ETag', '"abc"');
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;

    const app = await makeApp();
    try {
      setStorageForTests(
        await createS3Storage({
          bucket: 'qisso-media',
          region: 'auto',
          endpoint: `http://127.0.0.1:${port}`,
          accessKeyId: 'test-key',
          secretAccessKey: 'test-secret',
          publicUrl: 'https://cdn.qisso.app',
        }),
      );
      // The route captures its driver when it registers, so this instance is rebuilt.
      const s3App = await makeApp();
      await resetDb();
      const user = await registerUser(s3App);

      const response = await s3App.inject({
        method: 'POST',
        url: '/v1/uploads/cover',
        headers: user.auth,
        payload: { data: PNG_DATA_URL },
      });

      expect(response.statusCode).toBe(201);
      const body = response.json() as { url: string };
      expect(body.url).toMatch(/^https:\/\/cdn\.qisso\.app\/.+\.png$/);

      expect(received).toHaveLength(1);
      expect(received[0]!.contentType).toBe('image/png');
      expect(received[0]!.size).toBeGreaterThan(0);
      await s3App.close();
    } finally {
      await app.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe('Log shipping (§37.4)', () => {
  it('posts buffered log lines to the collector', async () => {
    const batches: string[] = [];
    const server: Server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk) => chunks.push(chunk as Buffer));
      req.on('end', () => {
        batches.push(Buffer.concat(chunks).toString());
        res.statusCode = 204;
        res.end();
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;

    try {
      const shipper = createLogShipper(`http://127.0.0.1:${port}/logs`, 'secret', 20);
      shipper.write(`${JSON.stringify({ level: 'info', msg: 'first' })}\n`);
      shipper.write(`${JSON.stringify({ level: 'info', msg: 'second' })}\n`);

      await new Promise((resolve) => setTimeout(resolve, 200));
      shipper.end();

      expect(batches.join('')).toContain('first');
      expect(batches.join('')).toContain('second');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

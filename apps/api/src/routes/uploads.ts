import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { coverUploadSchema } from '@katha/shared';
import { badRequest, notFound } from '../lib/errors.js';
import { parse } from '../lib/http.js';

const UPLOAD_DIR = fileURLToPath(new URL('../../uploads/', import.meta.url));
const MAX_BYTES = 1_200_000;

const SIGNATURES: Array<{ ext: string; mime: string; test: (buf: Buffer) => boolean }> = [
  { ext: 'png', mime: 'image/png', test: (b) => b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) },
  { ext: 'jpg', mime: 'image/jpeg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  {
    ext: 'webp',
    mime: 'image/webp',
    test: (b) => b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP',
  },
];

export async function uploadRoutes(app: FastifyInstance): Promise<void> {
  await mkdir(UPLOAD_DIR, { recursive: true });

  /** Covers arrive as data URLs so web, iOS and desktop share one code path. */
  app.post('/uploads/cover', async (req, reply) => {
    await app.authenticate(req);
    const input = parse(coverUploadSchema, req.body);

    const base64 = input.data.slice(input.data.indexOf(',') + 1);
    const buffer = Buffer.from(base64, 'base64');
    if (buffer.byteLength === 0) throw badRequest('empty_image', 'Image is empty');
    if (buffer.byteLength > MAX_BYTES) {
      throw badRequest('image_too_large', 'कवर इमेज 1.2 MB से छोटी होनी चाहिए');
    }

    const signature = SIGNATURES.find((candidate) => candidate.test(buffer));
    if (!signature) throw badRequest('unsupported_image', 'Only png, jpeg or webp images are allowed');

    // Content-addressed name: the same picture never lands on disk twice.
    const name = `${createHash('sha256').update(buffer).digest('hex').slice(0, 24)}-${randomUUID().slice(0, 8)}.${signature.ext}`;
    await writeFile(`${UPLOAD_DIR}${name}`, buffer);

    reply.code(201);
    return { url: `/api/uploads/${name}` };
  });

  app.get('/uploads/:file', async (req, reply) => {
    const { file } = req.params as { file: string };
    if (!/^[a-zA-Z0-9-]+\.(png|jpg|webp)$/.test(file)) throw notFound('Image not found');

    try {
      const buffer = await readFile(`${UPLOAD_DIR}${file}`);
      const type = file.endsWith('.png')
        ? 'image/png'
        : file.endsWith('.webp')
          ? 'image/webp'
          : 'image/jpeg';
      reply.header('Cache-Control', 'public, max-age=31536000, immutable');
      return reply.type(type).send(buffer);
    } catch {
      throw notFound('Image not found');
    }
  });
}

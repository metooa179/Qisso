import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { coverUploadSchema, mediaUploadSchema } from '@qisso/shared';
import { config } from '../config.js';
import { badRequest, notFound } from '../lib/errors.js';
import { parse } from '../lib/http.js';

const UPLOAD_DIR = config.uploadsDir
  ? config.uploadsDir.endsWith('/')
    ? config.uploadsDir
    : `${config.uploadsDir}/`
  : fileURLToPath(new URL('../../uploads/', import.meta.url));
const MAX_BYTES = 1_200_000;
const MAX_IMAGE_BYTES = 5_000_000;
const MAX_VIDEO_BYTES = 8_000_000;

const SIGNATURES: Array<{ ext: string; mime: string; test: (buf: Buffer) => boolean }> = [
  { ext: 'png', mime: 'image/png', test: (b) => b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) },
  { ext: 'jpg', mime: 'image/jpeg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  {
    ext: 'webp',
    mime: 'image/webp',
    test: (b) => b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP',
  },
];

const VIDEO_SIGNATURES: Array<{ ext: string; mime: string; test: (buf: Buffer) => boolean }> = [
  { ext: 'mp4', mime: 'video/mp4', test: (b) => b.subarray(4, 8).toString('ascii') === 'ftyp' },
  {
    ext: 'webm',
    mime: 'video/webm',
    test: (b) =>
      b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3,
  },
];

const GIF_SIGNATURE = { ext: 'gif', mime: 'image/gif', test: (b: Buffer) => b.subarray(0, 4).toString('ascii') === 'GIF8' };

const MEDIA_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  mp4: 'video/mp4',
  webm: 'video/webm',
};

function sniff(buffer: Buffer) {
  const image = SIGNATURES.find((candidate) => candidate.test(buffer)) ?? (GIF_SIGNATURE.test(buffer) ? GIF_SIGNATURE : null);
  if (image) return { kind: 'image' as const, ext: image.ext, mime: image.mime };
  const video = VIDEO_SIGNATURES.find((candidate) => candidate.test(buffer));
  if (video) return { kind: 'video' as const, ext: video.ext, mime: video.mime };
  return null;
}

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

  /** Feed media: one route for photos and short videos, so every client posts alike. */
  app.post(
    '/uploads/media',
    { bodyLimit: 12_000_000 },
    async (req, reply) => {
      await app.authenticate(req);
      const input = parse(mediaUploadSchema, req.body);

      const buffer = Buffer.from(input.data.slice(input.data.indexOf(',') + 1), 'base64');
      if (buffer.byteLength === 0) throw badRequest('empty_media', 'File is empty');

      const found = sniff(buffer);
      if (!found) {
        throw badRequest('unsupported_media', 'पोस्ट में सिर्फ़ png, jpeg, webp, gif, mp4 या webm चलेगा');
      }

      const limit = found.kind === 'video' ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
      if (buffer.byteLength > limit) {
        throw badRequest(
          'media_too_large',
          found.kind === 'video' ? 'वीडियो 8 MB तक ही चलेगा' : 'इमेज 5 MB तक ही चलेगी',
        );
      }

      const name = `${createHash('sha256').update(buffer).digest('hex').slice(0, 24)}-${randomUUID().slice(0, 8)}.${found.ext}`;
      await writeFile(`${UPLOAD_DIR}${name}`, buffer);

      reply.code(201);
      return { url: `/api/uploads/${name}`, kind: found.kind };
    },
  );

  app.get('/uploads/:file', async (req, reply) => {
    const { file } = req.params as { file: string };
    const match = /^[a-zA-Z0-9-]+\.(png|jpg|webp|gif|mp4|webm)$/.exec(file);
    if (!match) throw notFound('Media not found');

    try {
      const buffer = await readFile(`${UPLOAD_DIR}${file}`);
      reply.header('Cache-Control', 'public, max-age=31536000, immutable');
      reply.header('Accept-Ranges', 'bytes');
      return reply.type(MEDIA_TYPES[match[1]!] ?? 'application/octet-stream').send(buffer);
    } catch {
      throw notFound('Image not found');
    }
  });
}

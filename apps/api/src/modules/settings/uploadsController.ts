import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { coverUploadSchema, mediaUploadSchema } from '@qisso/shared';
import { badRequest, notFound } from '../../lib/errors.js';
import { scanUpload } from '../../lib/malwareScan.js';
import { recordRequestEvent } from '../../lib/securityEvents.js';
import { parse } from '../../lib/http.js';
import { getStorage } from '../../lib/storage.js';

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

/**
 * PRD §43 "malware scanning can be provided". The signature check proves the bytes
 * are shaped like an image; the scanner is what decides they are safe. A file that
 * cannot be scanned is refused in production, because "unchecked" is not "clean".
 */
async function assertClean(
  buffer: Buffer,
  filename: string,
  contentType: string,
  req: FastifyRequest,
): Promise<void> {
  const verdict = await scanUpload(buffer, { filename, contentType });
  if (verdict.clean) return;

  await recordRequestEvent(req, verdict.unavailable ? 'UPLOAD_REJECTED' : 'MALWARE_DETECTED', {
    metadata: { filename, contentType, bytes: buffer.byteLength, reason: verdict.reason },
  });
  throw badRequest(
    verdict.unavailable ? 'upload_unscannable' : 'malware_detected',
    verdict.unavailable
      ? 'The file could not be scanned right now. Try again later.'
      : 'This file was rejected by the malware scanner.',
  );
}

export async function uploadRoutes(app: FastifyInstance): Promise<void> {
  const storage = await getStorage();

  /** Covers arrive as data URLs so web, iOS and desktop share one code path. */
  app.post('/uploads/cover', async (req, reply) => {
    await app.authenticate(req);
    const input = parse(coverUploadSchema, req.body);

    const base64 = input.data.slice(input.data.indexOf(',') + 1);
    const buffer = Buffer.from(base64, 'base64');
    if (buffer.byteLength === 0) throw badRequest('empty_image', 'Image is empty');
    if (buffer.byteLength > MAX_BYTES) {
      throw badRequest('image_too_large', 'Cover image must be under 1.2 MB');
    }

    const signature = SIGNATURES.find((candidate) => candidate.test(buffer));
    if (!signature) throw badRequest('unsupported_image', 'Only png, jpeg or webp images are allowed');

    await assertClean(buffer, 'cover', signature.mime, req);

    // Content-addressed name: the same picture never lands on disk twice.
    const name = `${createHash('sha256').update(buffer).digest('hex').slice(0, 24)}-${randomUUID().slice(0, 8)}.${signature.ext}`;
    await storage.put(name, buffer, signature.mime);

    reply.code(201);
    return { url: storage.urlFor(name) };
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
        throw badRequest('unsupported_media', 'Post media must be png, jpeg, webp, gif, mp4 or webm');
      }

      const limit = found.kind === 'video' ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
      if (buffer.byteLength > limit) {
        throw badRequest(
          'media_too_large',
          found.kind === 'video' ? 'Video must be under 8 MB' : 'Image must be under 5 MB',
        );
      }

      await assertClean(buffer, `media.${found.ext}`, found.mime, req);

      const name = `${createHash('sha256').update(buffer).digest('hex').slice(0, 24)}-${randomUUID().slice(0, 8)}.${found.ext}`;
      await storage.put(name, buffer, found.mime);

      reply.code(201);
      return { url: storage.urlFor(name), kind: found.kind };
    },
  );

  app.get('/uploads/:file', async (req, reply) => {
    const { file } = req.params as { file: string };
    const match = /^[a-zA-Z0-9-]+\.(png|jpg|webp|gif|mp4|webm)$/.exec(file);
    if (!match) throw notFound('Media not found');

    // Object storage serves media itself; the API only hands out the address.
    if (storage.kind === 's3') return reply.redirect(storage.urlFor(file), 302);

    const buffer = await storage.read(file);
    if (!buffer) throw notFound('Image not found');
    reply.header('Cache-Control', 'public, max-age=31536000, immutable');
    reply.header('Accept-Ranges', 'bytes');
    return reply.type(MEDIA_TYPES[match[1]!] ?? 'application/octet-stream').send(buffer);
  });
}

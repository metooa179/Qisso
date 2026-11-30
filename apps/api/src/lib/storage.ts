import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';

/**
 * PRD §37.3. Media goes through one interface so the API never learns where a file
 * actually lives:
 *
 * - `disk` (default) writes to UPLOADS_DIR and serves it back from the API, which
 *   is what a single-box deploy and every test uses.
 * - `s3` writes to S3-compatible object storage (AWS, Cloudflare R2, MinIO, Spaces).
 *   Clients load the object straight from the bucket or the CDN in front of it, so
 *   image traffic never passes through the API.
 */

export interface StorageDriver {
  readonly kind: 'disk' | 's3';
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  /** What a client should load. Absolute for S3/CDN, API-relative for disk. */
  urlFor(key: string): string;
  /** Disk can stream a file back; S3 answers with a redirect instead. */
  read(key: string): Promise<Buffer | null>;
}

const DISK_DIR = config.uploadsDir
  ? config.uploadsDir.endsWith('/')
    ? config.uploadsDir
    : `${config.uploadsDir}/`
  : fileURLToPath(new URL('../../uploads/', import.meta.url));

export function createDiskStorage(dir = DISK_DIR): StorageDriver {
  return {
    kind: 'disk',
    async put(key, body) {
      await mkdir(dir, { recursive: true });
      await writeFile(`${dir}${key}`, body);
    },
    urlFor(key) {
      return `/api/uploads/${key}`;
    },
    async read(key) {
      try {
        return await readFile(`${dir}${key}`);
      } catch {
        return null;
      }
    },
  };
}

export interface S3StorageOptions {
  bucket: string;
  region: string;
  endpoint?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  publicUrl?: string;
  forcePathStyle?: boolean;
}

export interface S3Storage extends StorageDriver {
  /** Exposed for the integration test, which points it at a fake gateway. */
  client: { send(command: unknown): Promise<unknown> };
}

export async function createS3Storage(options: S3StorageOptions): Promise<S3Storage> {
  const { S3Client, PutObjectCommand } = await import('@aws-sdk/client-s3');
  const client = new S3Client({
    region: options.region,
    ...(options.endpoint ? { endpoint: options.endpoint } : {}),
    ...(options.accessKeyId && options.secretAccessKey
      ? { credentials: { accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey } }
      : {}),
    forcePathStyle: options.forcePathStyle ?? true,
  });

  return {
    kind: 's3',
    client,
    async put(key, body, contentType) {
      await client.send(
        new PutObjectCommand({
          Bucket: options.bucket,
          Key: key,
          Body: body,
          ContentType: contentType,
          // Content-addressed keys never change, so they can be cached forever.
          CacheControl: 'public, max-age=31536000, immutable',
        }),
      );
    },
    urlFor(key) {
      if (options.publicUrl) return `${options.publicUrl.replace(/\/$/, '')}/${key}`;
      if (options.endpoint) {
        return `${options.endpoint.replace(/\/$/, '')}/${options.bucket}/${key}`;
      }
      return `https://${options.bucket}.s3.${options.region}.amazonaws.com/${key}`;
    },
    async read() {
      return null;
    },
  };
}

let driver: StorageDriver | null = null;

export async function getStorage(): Promise<StorageDriver> {
  if (driver) return driver;

  if (config.storage.driver === 's3' && config.storage.bucket) {
    driver = await createS3Storage({
      bucket: config.storage.bucket,
      region: config.storage.region,
      endpoint: config.storage.endpoint,
      accessKeyId: config.storage.accessKeyId,
      secretAccessKey: config.storage.secretAccessKey,
      publicUrl: config.storage.publicUrl,
      forcePathStyle: config.storage.forcePathStyle,
    });
    return driver;
  }

  driver = createDiskStorage();
  return driver;
}

/** Tests swap drivers without reloading the module. */
export function setStorageForTests(next: StorageDriver | null): void {
  driver = next;
}

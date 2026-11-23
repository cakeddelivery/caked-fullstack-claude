import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';

export type StoredObject = { objectKey: string; checksum: string; sizeBytes: number };

/** File bytes live behind this adapter (DATABASE.md §2.1: R2 in production); metadata stays in PostgreSQL. */
export interface FileStorage {
  put(bytes: Buffer, extension: 'jpg' | 'png', folder: string): Promise<StoredObject>;
  read(objectKey: string): Promise<Buffer>;
}

const KEY_PATTERN = /^[a-z0-9_-]{1,40}\/\d{4}\/\d{2}\/[a-f0-9]{32}\.(jpg|png)$/;

export function createLocalStorage(directory: string): FileStorage {
  const root = resolve(directory);
  const locate = (objectKey: string): string => {
    if (!KEY_PATTERN.test(objectKey)) throw new Error('Invalid storage key');
    const target = resolve(join(root, objectKey));
    if (!target.startsWith(root + sep)) throw new Error('Invalid storage key');
    return target;
  };
  return {
    async put(bytes, extension, folder) {
      const now = new Date();
      const objectKey = [folder, String(now.getUTCFullYear()), String(now.getUTCMonth() + 1).padStart(2, '0'), randomBytes(16).toString('hex') + '.' + extension].join('/');
      const target = locate(objectKey);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, bytes, { flag: 'wx', mode: 0o600 });
      return { objectKey, checksum: createHash('sha256').update(bytes).digest('hex'), sizeBytes: bytes.length };
    },
    async read(objectKey) {
      return readFile(locate(objectKey));
    },
  };
}

// ---- Cloudflare R2 / any S3-compatible bucket (production) ---------------------------------------

type S3Like = { send(command: unknown): Promise<unknown> };
export type ObjectStorageOptions = { bucket: string; client: S3Like };

const CONTENT_TYPE = { jpg: 'image/jpeg', png: 'image/png' } as const;

/** Same key scheme as the local adapter, so files can move between the two without touching the database. */
export function createObjectStorage(options: ObjectStorageOptions): FileStorage {
  return {
    async put(bytes, extension, folder) {
      const now = new Date();
      const objectKey = [folder, String(now.getUTCFullYear()), String(now.getUTCMonth() + 1).padStart(2, '0'), randomBytes(16).toString('hex') + '.' + extension].join('/');
      if (!KEY_PATTERN.test(objectKey)) throw new Error('Invalid storage key');
      const checksum = createHash('sha256').update(bytes).digest('hex');
      await options.client.send(new PutObjectCommand({ Bucket: options.bucket, Key: objectKey, Body: bytes, ContentType: CONTENT_TYPE[extension], Metadata: { sha256: checksum } }));
      return { objectKey, checksum, sizeBytes: bytes.length };
    },
    async read(objectKey) {
      if (!KEY_PATTERN.test(objectKey)) throw new Error('Invalid storage key');
      const result = (await options.client.send(new GetObjectCommand({ Bucket: options.bucket, Key: objectKey }))) as { Body?: { transformToByteArray(): Promise<Uint8Array> } };
      if (!result.Body) throw new Error('Object has no body');
      return Buffer.from(await result.Body.transformToByteArray());
    },
  };
}

/** The storage the running server uses: R2 when configured, otherwise a local folder. */
export function storageFromConfig(config: { objectStorage?: { endpoint: string; accessKeyId: string; secretAccessKey: string; bucket: string } | undefined; storageDir?: string | undefined }): FileStorage {
  return config.objectStorage ? createObjectStorage({ bucket: config.objectStorage.bucket, client: createR2Client(config.objectStorage) }) : createLocalStorage(config.storageDir ?? join(process.cwd(), 'storage'));
}

export function createR2Client(options: { endpoint: string; accessKeyId: string; secretAccessKey: string }): S3Like {
  return new S3Client({ region: 'auto', endpoint: options.endpoint, credentials: { accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey } });
}

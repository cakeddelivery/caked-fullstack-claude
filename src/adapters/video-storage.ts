import { GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';
import { createReadStream } from 'node:fs';
import { mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import type { Readable } from 'node:stream';
import { STORAGE_KEY_PATTERN } from '../shared/tutorial-videos.js';

/** Video tutorial berukuran belasan MB dan diputar bertahap (Range), jadi punya adapter sendiri di samping FileStorage (foto, dibaca utuh).
 * Produksi menyimpannya di bucket media (R2) agar tidak memakai disk server; lokal memakai folder penyimpanan. */
export interface VideoStorage {
  put(key: string, bytes: Buffer): Promise<void>;
  /** Semua video yang sudah diunggah: kunci dan ukurannya dalam byte. */
  list(): Promise<Map<string, number>>;
  /** Ukuran berkas dalam byte; null bila belum diunggah. */
  size(key: string): Promise<number | null>;
  /** Bagian berkas (byte `start` sampai `end` termasuk ujungnya) sebagai aliran. */
  open(key: string, range: { start: number; end: number }): Promise<Readable>;
}

const check = (key: string): void => { if (!STORAGE_KEY_PATTERN.test(key)) throw new Error('Invalid storage key'); };

export function createLocalVideoStorage(directory: string): VideoStorage {
  const root = resolve(directory);
  const locate = (key: string): string => {
    check(key);
    const target = resolve(join(root, key));
    if (!target.startsWith(root + sep)) throw new Error('Invalid storage key');
    return target;
  };
  return {
    async put(key, bytes) {
      const target = locate(key);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, bytes, { mode: 0o600 });
    },
    async list() {
      const found = new Map<string, number>();
      const folder = join(root, 'tutorial-video');
      let names: string[] = [];
      try { names = await readdir(folder); } catch { return found; }
      for (const name of names) {
        const key = 'tutorial-video/' + name;
        if (STORAGE_KEY_PATTERN.test(key)) found.set(key, (await stat(join(folder, name))).size);
      }
      return found;
    },
    async size(key) {
      try { return (await stat(locate(key))).size; } catch { return null; }
    },
    async open(key, range) {
      return createReadStream(locate(key), { start: range.start, end: range.end });
    },
  };
}

type S3Like = { send(command: unknown): Promise<unknown> };

export function createObjectVideoStorage(options: { bucket: string; client: S3Like }): VideoStorage {
  return {
    async put(key, bytes) {
      check(key);
      await options.client.send(new PutObjectCommand({ Bucket: options.bucket, Key: key, Body: bytes, ContentType: 'video/mp4' }));
    },
    async list() {
      const found = new Map<string, number>();
      let token: string | undefined;
      do {
        const page = (await options.client.send(new ListObjectsV2Command({ Bucket: options.bucket, Prefix: 'tutorial-video/', ContinuationToken: token }))) as { Contents?: { Key?: string; Size?: number }[]; IsTruncated?: boolean; NextContinuationToken?: string };
        for (const item of page.Contents ?? []) if (item.Key && STORAGE_KEY_PATTERN.test(item.Key)) found.set(item.Key, item.Size ?? 0);
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);
      return found;
    },
    async size(key) {
      check(key);
      try {
        const head = (await options.client.send(new HeadObjectCommand({ Bucket: options.bucket, Key: key }))) as { ContentLength?: number };
        return head.ContentLength ?? null;
      } catch (error) {
        const name = (error as { name?: string }).name;
        if (name === 'NotFound' || name === 'NoSuchKey') return null;
        throw error;
      }
    },
    async open(key, range) {
      check(key);
      const result = (await options.client.send(new GetObjectCommand({ Bucket: options.bucket, Key: key, Range: 'bytes=' + range.start + '-' + range.end }))) as { Body?: Readable };
      if (!result.Body) throw new Error('Object has no body');
      return result.Body;
    },
  };
}

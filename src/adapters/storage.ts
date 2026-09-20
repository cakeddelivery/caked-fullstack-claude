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

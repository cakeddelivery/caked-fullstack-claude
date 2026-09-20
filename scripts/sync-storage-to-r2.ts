/**
 * Uploads the local media folder to the R2 bucket, keeping the same object keys, so file records in the database keep working.
 * Safe to re-run: objects that already exist are skipped.
 *
 * Usage: npm run storage:to-r2   (needs R2_* in the environment; STORAGE_DIR defaults to ./storage)
 */
import { HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { loadConfig } from '../src/config/env.js';

const config = loadConfig();
if (!config.objectStorage) throw new Error('Set R2_ENDPOINT, R2_BUCKET, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY first.');
const { endpoint, bucket, accessKeyId, secretAccessKey } = config.objectStorage;
const client = new S3Client({ region: 'auto', endpoint, credentials: { accessKeyId, secretAccessKey } });
const root = resolve(config.storageDir ?? 'storage');
const KEY = /^[a-z0-9_-]{1,40}\/\d{4}\/\d{2}\/[a-f0-9]{32}\.(jpg|png)$/;

async function* walk(directory: string): AsyncGenerator<string> {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) yield* walk(path); else yield path;
  }
}

let uploaded = 0;
let skipped = 0;
let invalid = 0;
for await (const file of walk(root)) {
  const key = relative(root, file).split(sep).join('/');
  if (!KEY.test(key)) { invalid += 1; console.warn('Skipping unexpected file: ' + key); continue; }
  const exists = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key })).then(() => true, () => false);
  if (exists) { skipped += 1; continue; }
  await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: await readFile(file), ContentType: key.endsWith('.png') ? 'image/png' : 'image/jpeg' }));
  uploaded += 1;
}
console.info('R2 sync complete: ' + uploaded + ' uploaded, ' + skipped + ' already there, ' + invalid + ' skipped.');

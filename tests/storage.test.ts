import { describe, expect, it } from 'vitest';
import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { createObjectStorage } from '../src/adapters/storage.js';
import { loadConfig } from '../src/config/env.js';

const base = { DATABASE_URL: 'postgresql://u:p@localhost:5432/db', TOKEN_SECRET: 'x'.repeat(40) };

describe('Object storage adapter (Cloudflare R2 / S3)', () => {
  const fake = () => {
    const objects = new Map<string, Uint8Array>();
    const calls: { name: string; input: Record<string, unknown> }[] = [];
    const client = {
      async send(command: unknown) {
        if (command instanceof PutObjectCommand) { calls.push({ name: 'put', input: command.input as unknown as Record<string, unknown> }); objects.set(String(command.input.Key), command.input.Body as Uint8Array); return {}; }
        if (command instanceof GetObjectCommand) {
          const bytes = objects.get(String(command.input.Key));
          if (!bytes) throw new Error('NoSuchKey');
          return { Body: { transformToByteArray: async () => bytes } };
        }
        throw new Error('unexpected command');
      },
    };
    return { client, objects, calls };
  };

  it('stores and reads bytes under the same key scheme as the local adapter', async () => {
    const { client, calls } = fake();
    const storage = createObjectStorage({ bucket: 'cak-ed-media', client });
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]);
    const stored = await storage.put(bytes, 'jpg', 'orders');
    expect(stored.objectKey).toMatch(/^orders\/\d{4}\/\d{2}\/[a-f0-9]{32}\.jpg$/);
    expect(stored.sizeBytes).toBe(6);
    expect(stored.checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(calls[0]!.input).toMatchObject({ Bucket: 'cak-ed-media', ContentType: 'image/jpeg', Key: stored.objectKey });
    expect(Buffer.compare(await storage.read(stored.objectKey), bytes)).toBe(0);
  });

  it('refuses keys that are not ones the app generated', async () => {
    const storage = createObjectStorage({ bucket: 'b', client: fake().client });
    await expect(storage.read('../../etc/passwd')).rejects.toThrow('Invalid storage key');
    await expect(storage.read('orders/2026/09/short.jpg')).rejects.toThrow('Invalid storage key');
    await expect(storage.put(Buffer.from('x'), 'jpg', '../escape')).rejects.toThrow('Invalid storage key');
  });

  it('requires all R2 settings together and reads proxy trust from the environment', () => {
    expect(() => loadConfig({ ...base, R2_BUCKET: 'cak-ed-media' } as NodeJS.ProcessEnv)).toThrow('must be set together');
    const config = loadConfig({ ...base, R2_ENDPOINT: 'https://acc.r2.cloudflarestorage.com', R2_BUCKET: 'cak-ed-media', R2_ACCESS_KEY_ID: 'AKIA12345678', R2_SECRET_ACCESS_KEY: 'secret-secret-secret', TRUST_PROXY: 'true' } as NodeJS.ProcessEnv);
    expect(config.objectStorage).toMatchObject({ bucket: 'cak-ed-media' });
    expect(config.trustProxy).toBe(true);
    expect(loadConfig(base as NodeJS.ProcessEnv).objectStorage).toBeUndefined();
  });
});

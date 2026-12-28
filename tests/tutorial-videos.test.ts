import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';
import { Readable } from 'node:stream';
import { createObjectVideoStorage } from '../src/adapters/video-storage.js';
import { createDatabase } from '../src/db/client.js';
import { TUTORIAL_VIDEOS, VIDEO_CHAPTERS, guideGroups, matchUploadName, thumbUrl, videosForChapter, visibleGroups } from '../src/shared/tutorial-videos.js';
import { adminGuide } from '../src/web/guide/admin.js';
import { customerGuide } from '../src/web/guide/customer.js';
import { driverGuide } from '../src/web/guide/driver.js';
import { merchantGuide } from '../src/web/guide/merchant.js';
import { authHeader, createActor, createArea, createDriver, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

describe('Tutorial videos inside Panduan chapters', () => {
  const guides = [customerGuide, driverGuide, merchantGuide, adminGuide];

  it('places every video in chapters that exist in the guide of its app', () => {
    expect(Object.keys(VIDEO_CHAPTERS).sort()).toEqual(TUTORIAL_VIDEOS.map((video) => video.id).sort());
    for (const video of TUTORIAL_VIDEOS) {
      const guide = guides.find((item) => guideGroups(item.role).includes(video.group));
      expect(guide, video.id).toBeDefined();
      const chapterIds = new Set(guide!.chapters.map((chapter) => chapter.id));
      const placed = VIDEO_CHAPTERS[video.id] ?? [];
      expect(placed.length, video.id).toBeGreaterThan(0);
      for (const chapterId of placed) expect(chapterIds.has(chapterId), video.id + ' -> ' + chapterId).toBe(true);
    }
  });

  it('shows several videos in one chapter and the money videos to Operasional too', () => {
    expect(videosForChapter('driver', 'kerjakan-order').map((video) => video.id)).toEqual(['kerjakan', 'proses-shop', 'proses-send', 'proses-bike', 'proses-car', 'proses-random']);
    expect(videosForChapter('driver', 'saldo').map((video) => video.id)).toEqual(['topup', 'klaim-tf', 'potongan']);
    expect(videosForChapter('admin', 'dashboard').map((video) => video.id)).toContain('admin-uang');
    expect(videosForChapter('admin', 'verifikasi-uang').map((video) => video.id)).toContain('admin-uang');
    expect(videosForChapter('merchant', 'dashboard')).toEqual([]);
  });
});

describe('Tutorial video catalog', () => {
  it('has a small square thumbnail with the title for every video', () => {
    for (const video of TUTORIAL_VIDEOS) {
      const bytes = readFileSync(join('public', thumbUrl(video.id)));
      expect(bytes.subarray(8, 12).toString('latin1'), video.id).toBe('WEBP');
      expect(bytes.length, video.id).toBeLessThan(40_000);
      // Lossy WebP: the frame size follows the start code of the VP8 chunk.
      expect([bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff], video.id).toEqual([320, 320]);
    }
  });

  it('never uses a video element as a thumbnail (it starves the video being played)', () => {
    const source = readFileSync('src/web/guide/video-view.ts', 'utf8');
    expect(source.match(/h\('video'/g)).toHaveLength(1);
  });

  it('has unique ids and sensible modes', () => {
    const ids = TUTORIAL_VIDEOS.map((video) => video.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const video of TUTORIAL_VIDEOS) {
      expect(video.id).toMatch(/^[a-z0-9-]{2,60}$/);
      expect(video.modes.length).toBeGreaterThan(0);
    }
  });

  it('matches rendered file names to videos and modes', () => {
    expect(matchUploadName('T01-merchant-daftar.mp4')).toEqual({ id: 'merchant-daftar', mode: 'hp' });
    expect(matchUploadName('A02-admin-dashboard-desktop.mp4')).toEqual({ id: 'admin-dashboard', mode: 'desktop' });
    expect(matchUploadName('M02-admin-dashboard-hp.MP4')).toEqual({ id: 'admin-dashboard', mode: 'hp' });
    expect(matchUploadName('D03-on-bid.mp4')).toEqual({ id: 'on-bid', mode: 'hp' });
    expect(matchUploadName('kerjakan.mp4')).toEqual({ id: 'kerjakan', mode: 'hp' });
    expect(matchUploadName('01-on-bid.mp4')).toEqual({ id: 'on-bid', mode: 'hp' });
    expect(matchUploadName('03b-proses-shop.mp4')).toEqual({ id: 'proses-shop', mode: 'hp' });
    expect(matchUploadName('C:\\video\\A15-hrd-interview-desktop.mp4')).toEqual({ id: 'hrd-interview', mode: 'desktop' });
  });

  it('refuses unknown names and modes that were never rendered', () => {
    expect(matchUploadName('foto-liburan.mp4')).toBeNull();
    expect(matchUploadName('T01-merchant-daftar-desktop.mp4')).toBeNull();
    expect(matchUploadName('readme.txt')).toBeNull();
  });

  it('shows staff everything and the others only their own group', () => {
    expect(visibleGroups(['OWNER'])).toEqual(expect.arrayContaining(['admin', 'hrd', 'keuangan', 'driver', 'merchant', 'pelanggan']));
    expect(visibleGroups(['FINANCE_ADMIN'])).toContain('merchant');
    expect(visibleGroups(['DRIVER'])).toEqual(['driver']);
    expect(visibleGroups(['MERCHANT'])).toEqual(['merchant']);
    expect(visibleGroups(['CUSTOMER'])).toEqual([]);
  });
});

describe('Video storage adapter (Cloudflare R2)', () => {
  it('stores, lists, sizes and range-reads videos under tutorial-video/', async () => {
    const objects = new Map<string, Buffer>();
    const calls: string[] = [];
    const client = {
      async send(command: unknown) {
        if (command instanceof PutObjectCommand) { calls.push('put'); expect(command.input.ContentType).toBe('video/mp4'); objects.set(String(command.input.Key), command.input.Body as Buffer); return {}; }
        if (command instanceof ListObjectsV2Command) { calls.push('list'); return { Contents: [...objects].map(([Key, body]) => ({ Key, Size: body.length })), IsTruncated: false }; }
        if (command instanceof HeadObjectCommand) { const body = objects.get(String(command.input.Key)); if (!body) throw Object.assign(new Error('nf'), { name: 'NotFound' }); return { ContentLength: body.length }; }
        if (command instanceof GetObjectCommand) {
          const range = /^bytes=(\d+)-(\d+)$/.exec(String(command.input.Range))!;
          return { Body: Readable.from(objects.get(String(command.input.Key))!.subarray(Number(range[1]), Number(range[2]) + 1)) };
        }
        throw new Error('unexpected command');
      },
    };
    const storage = createObjectVideoStorage({ bucket: 'caked-media', client });
    const bytes = Buffer.from('0123456789');
    await storage.put('tutorial-video/on-bid-hp.mp4', bytes);
    await expect(storage.put('../escape.mp4', bytes)).rejects.toThrow('Invalid storage key');
    expect(await storage.size('tutorial-video/on-bid-hp.mp4')).toBe(10);
    expect(await storage.size('tutorial-video/kerjakan-hp.mp4')).toBeNull();
    expect([...(await storage.list())]).toEqual([['tutorial-video/on-bid-hp.mp4', 10]]);
    const chunks: Buffer[] = [];
    for await (const chunk of await storage.open('tutorial-video/on-bid-hp.mp4', { start: 2, end: 5 })) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).toString()).toBe('2345');
  });
});

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Tutorial video API', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-video-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let owner: { userId: string; token: string };
  let ops: { userId: string; token: string };
  let driver: { userId: string; driverId: string; token: string };
  let merchant: { userId: string; token: string };
  const mp4 = (size = 4096) => { const bytes = Buffer.alloc(size, 7); bytes.write('ftypisom', 4, 'latin1'); return bytes; };

  const upload = (token: string, id: string, mode: string, payload: Buffer) =>
    app.inject({ method: 'PUT', url: '/api/v1/tutorial-videos/' + id + '/' + mode, headers: { ...authHeader(token), 'content-type': 'video/mp4' }, payload });
  const list = async (token: string) => (await app.inject({ method: 'GET', url: '/api/v1/tutorial-videos', headers: authHeader(token) })).json().data as { videos: { id: string; available: string[] }[]; can_upload: boolean };
  const link = (token: string, id: string, mode: string) => app.inject({ method: 'POST', url: '/api/v1/tutorial-videos/' + id + '/link', headers: { ...authHeader(token), 'content-type': 'application/json' }, payload: JSON.stringify({ mode }) });

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    const areaId = await createArea(resources.db, 'VID');
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3031));
    owner = await createActor(resources.db, 'OWNER', 'Owner Video');
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Video');
    driver = await createDriver(resources.db, areaId);
    merchant = await createActor(resources.db, 'MERCHANT', 'Merchant Video');
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('lets only the Owner upload, and checks that the file is an MP4', async () => {
    expect((await upload(ops.token, 'on-bid', 'hp', mp4())).statusCode).toBe(403);
    expect((await upload(driver.token, 'on-bid', 'hp', mp4())).statusCode).toBe(403);
    expect((await upload(owner.token, 'on-bid', 'hp', Buffer.alloc(4096, 1))).statusCode).toBe(422);
    expect((await upload(owner.token, 'tidak-ada', 'hp', mp4())).statusCode).toBe(404);
    expect((await upload(owner.token, 'on-bid', 'desktop', mp4())).statusCode).toBe(404);
    expect((await upload(owner.token, 'on-bid', 'hp', mp4())).statusCode).toBe(200);
    expect((await upload(owner.token, 'merchant-daftar', 'hp', mp4())).statusCode).toBe(200);
    expect((await upload(owner.token, 'admin-dashboard', 'desktop', mp4())).statusCode).toBe(200);
  });

  // Audit 27 Des 2026, N34: a stranger must be turned away before the body is taken into memory.
  it('refuses an upload before reading it, and takes video bodies on no other route', async () => {
    // Not an MP4 and over the limit: a login error (not 413 or 422) shows the answer came before the body was looked at.
    const anonymous = await app.inject({ method: 'PUT', url: '/api/v1/tutorial-videos/on-bid/hp', headers: { 'content-type': 'video/mp4' }, payload: Buffer.alloc(81 * 1024 * 1024) });
    expect(anonymous.statusCode).toBe(401);
    expect((await upload(driver.token, 'on-bid', 'hp', Buffer.alloc(81 * 1024 * 1024))).statusCode).toBe(403);
    const elsewhere = await app.inject({ method: 'POST', url: '/api/v1/auth/guest', headers: { 'content-type': 'video/mp4' }, payload: mp4() });
    expect(elsewhere.statusCode).toBe(415);
  });

  it('releases the Promo Merchant video now that the promo form fix is live', async () => {
    expect((await upload(owner.token, 'merchant-promo', 'hp', mp4())).statusCode).toBe(200);
  });

  it('shows each role only its own videos, and staff all of them', async () => {
    const forDriver = await list(driver.token);
    expect(forDriver.videos.every((video) => TUTORIAL_VIDEOS.find((entry) => entry.id === video.id)!.group === 'driver')).toBe(true);
    expect(forDriver.videos.find((video) => video.id === 'on-bid')!.available).toEqual(['hp']);
    expect(forDriver.can_upload).toBe(false);

    const forMerchant = await list(merchant.token);
    expect(forMerchant.videos.map((video) => video.id)).toContain('merchant-daftar');
    expect(forMerchant.videos.map((video) => video.id)).toContain('merchant-promo');
    expect(forMerchant.videos.map((video) => video.id)).not.toContain('on-bid');
    expect(forMerchant.videos.map((video) => video.id)).not.toContain('admin-dashboard');

    const forOps = await list(ops.token);
    const ids = forOps.videos.map((video) => video.id);
    expect(ids).toEqual(expect.arrayContaining(['on-bid', 'merchant-daftar', 'admin-dashboard']));
    expect(forOps.can_upload).toBe(false);
    expect((await list(owner.token)).can_upload).toBe(true);
  });

  it('refuses a link to a video of another role', async () => {
    expect((await link(merchant.token, 'on-bid', 'hp')).statusCode).toBe(404);
    expect((await link(driver.token, 'merchant-daftar', 'hp')).statusCode).toBe(404);
    expect((await link(driver.token, 'on-bid', 'desktop')).statusCode).toBe(404);
    expect((await link(ops.token, 'on-bid', 'hp')).statusCode).toBe(200);
  });

  it('opens only the customer videos to visitors who are not signed in', async () => {
    const visitorList = async () => (await app.inject({ method: 'GET', url: '/api/v1/public/tutorial-videos' })).json().data as { videos: { id: string; available: string[] }[]; can_upload: boolean };
    const before = await visitorList();
    expect(before.videos.every((video) => TUTORIAL_VIDEOS.find((entry) => entry.id === video.id)!.group === 'pelanggan')).toBe(true);
    expect(before.videos.find((video) => video.id === 'info-invoice')!.available).toEqual([]);
    expect(before.can_upload).toBe(false);

    // A new upload shows at once, although the list is kept for a minute.
    expect((await upload(owner.token, 'info-invoice', 'hp', mp4())).statusCode).toBe(200);
    expect((await visitorList()).videos.find((video) => video.id === 'info-invoice')!.available).toEqual(['hp']);

    const visitorLink = (id: string) => app.inject({ method: 'POST', url: '/api/v1/public/tutorial-videos/' + id + '/link', headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ mode: 'hp' }) });
    const opened = await visitorLink('info-invoice');
    expect(opened.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: opened.json().data.url })).statusCode).toBe(200);
    for (const id of ['on-bid', 'merchant-daftar', 'admin-dashboard', 'edu-rating']) expect((await visitorLink(id)).statusCode, id).toBe(404);
  });

  it('streams the video with Range support through a signed link, and rejects a forged or expired one', async () => {
    const created = await link(driver.token, 'on-bid', 'hp');
    const url = created.json().data.url as string;
    const full = await app.inject({ method: 'GET', url });
    expect(full.statusCode).toBe(200);
    expect(full.headers['content-type']).toBe('video/mp4');
    expect(full.headers['accept-ranges']).toBe('bytes');
    expect(full.rawPayload.length).toBe(4096);

    const part = await app.inject({ method: 'GET', url, headers: { range: 'bytes=0-99' } });
    expect(part.statusCode).toBe(206);
    expect(part.headers['content-range']).toBe('bytes 0-99/4096');
    expect(part.rawPayload.length).toBe(100);
    expect(part.rawPayload.subarray(4, 8).toString('latin1')).toBe('ftyp');

    const tail = await app.inject({ method: 'GET', url, headers: { range: 'bytes=4000-' } });
    expect(tail.statusCode).toBe(206);
    expect(tail.rawPayload.length).toBe(96);
    expect((await app.inject({ method: 'GET', url, headers: { range: 'bytes=9000-9999' } })).statusCode).toBe(416);

    // An open-ended request gets at most 4 MB, so a paused video does not hold a storage connection; the player asks for the rest.
    const big = Buffer.concat([Buffer.from([0, 0, 0, 32]), Buffer.from('ftypisom'), Buffer.alloc(5 * 1024 * 1024)]);
    expect((await upload(owner.token, 'riwayat', 'hp', big)).statusCode).toBe(200);
    const bigUrl = (await link(driver.token, 'riwayat', 'hp')).json().data.url as string;
    const first = await app.inject({ method: 'GET', url: bigUrl, headers: { range: 'bytes=0-' } });
    expect(first.statusCode).toBe(206);
    expect(first.headers['content-range']).toBe('bytes 0-4194303/' + big.length);
    expect(first.rawPayload.length).toBe(4 * 1024 * 1024);
    // Safari on iPhone always names the end of the range and expects exactly that much.
    const whole = await app.inject({ method: 'GET', url: bigUrl, headers: { range: 'bytes=0-' + (big.length - 1) } });
    expect(whole.statusCode).toBe(206);
    expect(whole.headers['content-range']).toBe('bytes 0-' + (big.length - 1) + '/' + big.length);
    expect(whole.rawPayload.length).toBe(big.length);
    const probe = await app.inject({ method: 'GET', url: bigUrl, headers: { range: 'bytes=0-1' } });
    expect(probe.headers['content-range']).toBe('bytes 0-1/' + big.length);
    expect(probe.rawPayload.length).toBe(2);

    const forged = url.replace(/sig=[^&]+/, 'sig=' + 'A'.repeat(43));
    expect((await app.inject({ method: 'GET', url: forged })).statusCode).toBe(403);
    const other = url.replace('/on-bid/', '/merchant-daftar/');
    expect((await app.inject({ method: 'GET', url: other })).statusCode).toBe(403);
    const expired = url.replace(/exp=\d+/, 'exp=1000');
    expect((await app.inject({ method: 'GET', url: expired })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/v1/tutorial-videos' })).statusCode).toBe(401);
  });
});

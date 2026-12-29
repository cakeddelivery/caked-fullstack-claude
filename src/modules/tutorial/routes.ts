import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { VideoStorage } from '../../adapters/video-storage.js';
import type { Config } from '../../config/env.js';
import type { Database } from '../../db/client.js';
import { AppError } from '../../shared/errors.js';
import { PUBLIC_GROUPS, TUTORIAL_VIDEOS, findVideo, storageKey, visibleGroups, type TutorialVideo, type VideoGroup, type VideoMode } from '../../shared/tutorial-videos.js';
import type { Principal } from '../auth/service.js';
import { accessContext } from '../rbac/policy.js';

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

const LINK_TTL_MS = 30 * 60_000;
const PUBLIC_LIST_TTL_MS = 60_000;
const MAX_VIDEO_BYTES = 80 * 1024 * 1024;
/** Permintaan tanpa batas akhir ("bytes=0-", Chrome dan Firefox) dijawab paling banyak 4 MB (belasan detik video); pemutar meminta lanjutannya
 * sendiri. Tanpa batas ini, video yang dijeda menahan satu koneksi R2 selama halamannya terbuka, dan koneksi itu jumlahnya terbatas untuk semua
 * pengguna. Safari di iPhone selalu menyebut batas akhirnya dan mengharapkan jawaban persis, jadi permintaan itu tidak dipotong. */
const MAX_RANGE_BYTES = 4 * 1024 * 1024;
const modeSchema = z.enum(['hp', 'desktop']);
const idSchema = z.string().regex(/^[a-z0-9-]{2,60}$/);

/** Video tutorial (Cak Ed, 22 Des 2026): daftar menurut peran akun, tautan putar bertanda tangan (elemen video tidak bisa mengirim header Authorization),
 * dan unggahan oleh Owner. Berkasnya ada di penyimpanan media, bukan di kode atau disk server. */
export function registerTutorialVideoRoutes(app: FastifyInstance, db: Database, storage: VideoStorage, config: Pick<Config, 'tokenSecret'>, authenticate: Authenticate) {
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const sign = (id: string, mode: VideoMode, expires: number): string => createHmac('sha256', config.tokenSecret).update('tutorial-video|' + id + '|' + mode + '|' + expires).digest('base64url');
  const context = async (request: FastifyRequest) => {
    const principal = await authenticate(request);
    if (!principal.userId) throw new AppError(403, 'FORBIDDEN', 'Video tutorial hanya untuk akun Driver, Merchant, dan Admin.');
    return accessContext(db, principal.userId, principal.sessionId);
  };
  const allowedVideo = (video: TutorialVideo | undefined, roleCodes: readonly string[]): TutorialVideo => {
    if (!video || video.hold || !visibleGroups(roleCodes).includes(video.group)) throw new AppError(404, 'NOT_FOUND', 'Video tidak ditemukan.');
    return video;
  };

  const listing = (groups: readonly VideoGroup[], stored: Map<string, number>) => TUTORIAL_VIDEOS.filter((video) => !video.hold && groups.includes(video.group)).map((video) => ({
    id: video.id, group: video.group, title: video.title, summary: video.summary, modes: video.modes,
    available: video.modes.filter((mode) => stored.has(storageKey(video.id, mode))),
  }));
  const playLink = async (video: TutorialVideo, mode: VideoMode) => {
    if (!video.modes.includes(mode) || (await storage.size(storageKey(video.id, mode))) === null) throw new AppError(404, 'NOT_FOUND', 'Video ini belum tersedia.');
    const expires = Date.now() + LINK_TTL_MS;
    return { url: '/api/v1/tutorial-videos/play/' + video.id + '/' + mode + '?exp=' + expires + '&sig=' + sign(video.id, mode, expires), expires_at: new Date(expires).toISOString() };
  };
  const readMode = (request: FastifyRequest): VideoMode => modeSchema.parse((request.body as { mode?: string } | undefined)?.mode);
  const readId = (request: FastifyRequest): string => idSchema.parse((request.params as { id?: string }).id);

  // Panduan pelanggan dibaca tanpa masuk, jadi videonya juga (Cak Ed, 28 Des 2026). Hanya kelompok `pelanggan` yang bisa keluar dari sini.
  // Daftarnya disimpan sebentar supaya halaman terbuka ini tidak menanyai penyimpanan di setiap kunjungan.
  let publicStored: { at: number; files: Promise<Map<string, number>> } | null = null;
  const publicFiles = (): Promise<Map<string, number>> => {
    if (!publicStored || Date.now() - publicStored.at > PUBLIC_LIST_TTL_MS) {
      const files = storage.list();
      publicStored = { at: Date.now(), files };
      files.catch(() => { publicStored = null; });
    }
    return publicStored.files;
  };
  const publicLimit = { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } };
  app.get('/api/v1/public/tutorial-videos', publicLimit, async (request) => envelope(request, { videos: listing(PUBLIC_GROUPS, await publicFiles()), can_upload: false }));
  app.post('/api/v1/public/tutorial-videos/:id/link', publicLimit, async (request) => {
    const video = findVideo(readId(request));
    if (!video || video.hold || !PUBLIC_GROUPS.includes(video.group)) throw new AppError(404, 'NOT_FOUND', 'Video tidak ditemukan.');
    return envelope(request, await playLink(video, readMode(request)));
  });

  app.get('/api/v1/tutorial-videos', async (request) => {
    const { roleCodes } = await context(request);
    return envelope(request, { videos: listing(visibleGroups(roleCodes), await storage.list()), can_upload: roleCodes.includes('OWNER') });
  });

  app.post('/api/v1/tutorial-videos/:id/link', async (request) => {
    const { roleCodes } = await context(request);
    const video = allowedVideo(findVideo(readId(request)), roleCodes);
    return envelope(request, await playLink(video, readMode(request)));
  });

  // Dibuka langsung oleh elemen video; tanda tangan dan masa berlakunya menggantikan header Authorization.
  app.get('/api/v1/tutorial-videos/play/:id/:mode', { config: { rateLimit: { max: 600, timeWindow: '1 minute' } } }, async (request, reply) => {
    const params = z.object({ id: idSchema, mode: modeSchema }).parse(request.params);
    const query = z.object({ exp: z.coerce.number().int(), sig: z.string().min(20).max(80) }).parse(request.query);
    const expected = Buffer.from(sign(params.id, params.mode, query.exp));
    const given = Buffer.from(query.sig);
    if (expected.length !== given.length || !timingSafeEqual(expected, given) || query.exp < Date.now()) throw new AppError(403, 'FORBIDDEN', 'Tautan video sudah berakhir. Buka videonya lagi.');
    const key = storageKey(params.id, params.mode);
    const size = await storage.size(key);
    if (!size) throw new AppError(404, 'NOT_FOUND', 'Video ini belum tersedia.');
    const requested = /^bytes=(\d*)-(\d*)$/.exec(String(request.headers.range ?? ''));
    let start = 0;
    let end = size - 1;
    if (requested && (requested[1] || requested[2])) {
      if (requested[1]) { start = Number(requested[1]); end = Math.min(requested[2] ? Number(requested[2]) : start + MAX_RANGE_BYTES - 1, size - 1); }
      else { start = Math.max(size - Number(requested[2]), 0); }
      if (start > end || start >= size) return reply.code(416).header('content-range', 'bytes */' + size).send();
    }
    reply.header('content-type', 'video/mp4').header('accept-ranges', 'bytes').header('cache-control', 'private, max-age=3600').header('x-content-type-options', 'nosniff').header('content-length', end - start + 1);
    if (requested) reply.code(206).header('content-range', 'bytes ' + start + '-' + end + '/' + size);
    return reply.send(await storage.open(key, { start, end }));
  });

  // Unggah satu berkas MP4 (isi permintaan = berkasnya); nama berkas dicocokkan dengan video oleh tampilan, lewat `matchUploadName`.
  // Di lingkup sendiri, supaya kiriman video/mp4 sampai 80 MB hanya diterima rute ini. Login dan peran Owner diperiksa di `onRequest`,
  // yaitu sebelum isi kiriman ditampung di memori (audit 27 Des 2026, N34).
  app.register(async (upload) => {
    upload.addContentTypeParser('video/mp4', { parseAs: 'buffer', bodyLimit: MAX_VIDEO_BYTES }, (_request, body, done) => done(null, body));
    const ownerOnly = async (request: FastifyRequest) => {
      const { roleCodes } = await context(request);
      if (!roleCodes.includes('OWNER')) throw new AppError(403, 'FORBIDDEN', 'Hanya Owner yang dapat mengunggah video tutorial.');
    };
    upload.put('/api/v1/tutorial-videos/:id/:mode', { bodyLimit: MAX_VIDEO_BYTES, onRequest: ownerOnly }, async (request) => {
      const params = z.object({ id: idSchema, mode: modeSchema }).parse(request.params);
      const video = findVideo(params.id);
      if (!video || video.hold || !video.modes.includes(params.mode)) throw new AppError(404, 'NOT_FOUND', 'Video tidak dikenal atau belum dirilis.');
      const bytes = request.body;
      // MP4 yang sah memuat penanda "ftyp" pada byte ke-5 sampai ke-8.
      if (!Buffer.isBuffer(bytes) || bytes.length < 1024 || bytes.subarray(4, 8).toString('latin1') !== 'ftyp') throw new AppError(422, 'VIDEO_INVALID', 'Berkas bukan video MP4 yang valid.');
      await storage.put(storageKey(params.id, params.mode), bytes);
      publicStored = null;
      request.log.info({ video: params.id, mode: params.mode, size: bytes.length }, 'tutorial video uploaded');
      return envelope(request, { id: params.id, mode: params.mode, size: bytes.length });
    });
  });
}

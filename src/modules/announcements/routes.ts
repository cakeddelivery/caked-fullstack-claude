import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { FileStorage } from '../../adapters/storage.js';
import type { Database } from '../../db/client.js';
import type { Principal } from '../auth/service.js';
import { createAnnouncementService } from './service.js';

type Authenticate = (request: FastifyRequest) => Promise<Principal>;
const createSchema = z.object({ title: z.string().trim().min(1).max(120), body: z.string().trim().min(1).max(2000), image: z.string().min(64).max(700_000).optional() }).strict();
const listQuery = z.object({ limit: z.coerce.number().int().min(1).max(50).default(20), cursor: z.string().optional(), page: z.coerce.number().int().min(1).max(10_000).optional() }).strict();

export function registerAnnouncementRoutes(app: FastifyInstance, db: Database, storage: FileStorage, authenticate: Authenticate) {
  const service = createAnnouncementService(db, storage);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const paged = (request: FastifyRequest, result: { data: unknown; page: unknown }) => ({ data: result.data, meta: { request_id: request.id, page: result.page } });
  const id = (params: unknown): string => z.object({ announcement_id: z.string().uuid() }).parse(params).announcement_id;

  app.get('/api/v1/admin/announcements', async (request) => paged(request, await service.adminList(await authenticate(request), listQuery.parse(request.query))));
  app.post('/api/v1/admin/announcements', { bodyLimit: 1_200_000 }, async (request) => {
    const principal = await authenticate(request);
    return envelope(request, await service.create(principal, createSchema.parse(request.body), request.id));
  });
  app.get('/api/v1/driver/announcements', async (request) => envelope(request, await service.driverList(await authenticate(request))));
  app.post('/api/v1/driver/announcements/:announcement_id/read', async (request) => {
    z.object({}).strict().parse(request.body ?? {});
    return envelope(request, await service.markRead(await authenticate(request), id(request.params)));
  });
}

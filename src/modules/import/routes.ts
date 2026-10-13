import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import type { FileStorage } from '../../adapters/storage.js';
import { withIdempotency } from '../../shared/idempotency.js';
import type { Principal } from '../auth/service.js';
import { createImportService } from './service.js';

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

const bodySchema = z.object({ csv: z.string().min(1).max(2_500_000) }).strict();
const paramsSchema = z.object({ sheet: z.string().regex(/^[a-z-]{2,30}$/) });
// A 2,000-row file is well under 1 MB; the route limit leaves room for JSON escaping.
const IMPORT_BODY_LIMIT = 3_000_000;

export function registerImportRoutes(app: FastifyInstance, db: Database, storage: FileStorage, authenticate: Authenticate) {
  const service = createImportService(db, storage);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });

  app.get('/api/v1/admin/import/sheets', async (request) => envelope(request, await service.sheets(await authenticate(request))));

  app.get('/api/v1/admin/import/:sheet/current', async (request) => {
    const principal = await authenticate(request);
    const { sheet } = paramsSchema.parse(request.params);
    return envelope(request, { rows: await service.currentData(principal, sheet, request.id) });
  });

  app.post('/api/v1/admin/import/:sheet/preview', { bodyLimit: IMPORT_BODY_LIMIT }, async (request) => {
    const principal = await authenticate(request);
    const { sheet } = paramsSchema.parse(request.params);
    return envelope(request, await service.preview(principal, sheet, bodySchema.parse(request.body).csv, request.id));
  });

  app.post('/api/v1/admin/import/:sheet/apply', { bodyLimit: IMPORT_BODY_LIMIT }, async (request, reply) => {
    const principal = await authenticate(request);
    const { sheet } = paramsSchema.parse(request.params);
    const { csv } = bodySchema.parse(request.body);
    const key = typeof request.headers['idempotency-key'] === 'string' ? request.headers['idempotency-key'] : undefined;
    const result = await withIdempotency(db, { actorKey: principal.userId ?? principal.sessionId, path: '/admin/import/' + sheet, key, payload: { csv } }, async () => ({ status: 200, body: envelope(request, await service.apply(principal, sheet, csv, request.id)) }));
    if (result.replayed) reply.header('idempotent-replayed', 'true');
    return reply.code(result.status).send(result.body);
  });
}

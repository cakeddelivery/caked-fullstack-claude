import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import type { Principal } from '../auth/service.js';
import { createRbacService } from './service.js';
import type { Command } from './registry.js';

export function registerRbacRoutes(app: FastifyInstance, db: Database, authenticate: (request: FastifyRequest) => Promise<Principal>) {
  const service = createRbacService(db);
  const key = (request: FastifyRequest) => z.string().trim().min(8).max(200).regex(/^[A-Za-z0-9._:-]+$/).parse(request.headers['idempotency-key']);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  for (const resource of ['users', 'roles', 'permissions'] as const) {
    app.get(`/api/v1/owner/${resource}`, async request => {
      const result = await service.list(await authenticate(request), resource, request.query);
      return { data: result.data, meta: { request_id: request.id, pagination: result.pagination } };
    });
  }
  const writes: Array<{ method: 'POST' | 'PATCH'; url: string; kind: Command['kind']; parameter?: string }> = [
    { method: 'POST', url: '/api/v1/owner/users', kind: 'CREATE_USER' },
    { method: 'PATCH', url: '/api/v1/owner/users/:user_id', kind: 'UPDATE_USER', parameter: 'user_id' },
    { method: 'POST', url: '/api/v1/owner/roles', kind: 'CREATE_ROLE' },
    { method: 'PATCH', url: '/api/v1/owner/roles/:role_id', kind: 'UPDATE_ROLE', parameter: 'role_id' },
    { method: 'POST', url: '/api/v1/owner/users/:user_id/roles', kind: 'ASSIGN_ROLE', parameter: 'user_id' },
    { method: 'POST', url: '/api/v1/owner/users/:user_id/revoke-session', kind: 'REVOKE_SESSION', parameter: 'user_id' },
  ];
  for (const route of writes) app.route({ method: route.method, url: route.url, handler: async (request, reply) => {
    const principal = await authenticate(request);
    const params = request.params as Record<string, unknown>;
    const id = route.parameter ? z.string().uuid().parse(params[route.parameter]) : undefined;
    const body = z.record(z.string(), z.unknown()).refine(value => !('kind' in value), { message: 'Discriminator is server-owned' }).parse(request.body);
    const data = await service.propose(principal, `${route.method} ${request.url.split('?')[0]}`, key(request), { ...body, kind: route.kind }, request.id, id);
    return reply.code(202).send(envelope(request, data));
  } });
  app.get('/api/v1/ai/action-requests/:id', async request => {
    const principal = await authenticate(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    return envelope(request, await service.getRequest(principal, id));
  });
  for (const action of ['approve', 'reject'] as const) app.post(`/api/v1/ai/action-requests/:id/${action}`, async request => {
    const principal = await authenticate(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    return envelope(request, await service.decide(principal, `POST /api/v1/ai/action-requests/${id}/${action}`, key(request), id, action === 'approve' ? 'APPROVED' : 'REJECTED', request.body, request.id));
  });
}

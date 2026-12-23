import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import type { FileStorage } from '../../adapters/storage.js';
import { withIdempotency } from '../../shared/idempotency.js';
import { safeHash } from '../../shared/security.js';
import type { Principal } from '../auth/service.js';
import { applicationListQuery, applicationSchema, approveSchema, attendanceListQuery, attendanceSchema, driverListQuery, interviewAnswerSchema, interviewAttendanceSchema, interviewSchema, jacketRemeasureSchema, rejectSchema, statusSchema } from './contracts.js';
import { createDriverOperations } from './operations.js';
import { createInterviewConfirmation } from './interview.js';
import { createDriverService, type DriverService } from './service.js';

type Authenticate = (request: FastifyRequest) => Promise<Principal>;
const idempotencyKey = (request: FastifyRequest): string | undefined => {
  const value = request.headers['idempotency-key'];
  return typeof value === 'string' ? value : undefined;
};

export function registerDriverRoutes(app: FastifyInstance, db: Database, storage: FileStorage, authenticate: Authenticate): DriverService {
  const service = createDriverService(db, storage);
  const operations = createDriverOperations(db, storage);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const paged = (request: FastifyRequest, result: { data: unknown; page: unknown }) => ({ data: result.data, meta: { request_id: request.id, page: result.page } });
  const uuid = (params: unknown, name: string): string => z.object({ [name]: z.string().uuid() }).parse(params)[name]!;
  const send = (reply: FastifyReply, request: FastifyRequest, result: { status: number; body: unknown; replayed: boolean }) => {
    if (result.replayed) reply.header('idempotent-replayed', 'true');
    return reply.code(result.status).send(result.body ?? envelope(request, null));
  };

  // Public registration: heavy body (photos), idempotent so a flaky phone cannot double-submit. The per-IP budget counts every
  // attempt (validation errors, retries after a slow upload) and mobile carriers put many applicants behind one shared IP, so
  // 5/hour locked out real applicants. Duplicate NIK/WA checks and the body limit are the real abuse controls.
  app.post('/api/v1/public/driver-applications', { bodyLimit: 4_500_000, config: { rateLimit: { max: 40, timeWindow: '1 hour' } } }, async (request, reply) => {
    const input = applicationSchema.parse(request.body);
    const result = await withIdempotency(db, { actorKey: 'public', path: '/public/driver-applications', key: idempotencyKey(request), payload: safeHash(JSON.stringify(input)) }, async () => ({
      status: 201,
      body: envelope(request, await service.submitApplication(input, request.id)),
    }));
    return send(reply, request, result);
  });

  app.get('/api/v1/admin/driver-applications', async (request) => {
    const principal = await authenticate(request);
    return paged(request, await service.listApplications(principal, applicationListQuery.parse(request.query)));
  });
  app.get('/api/v1/admin/driver-applications/:application_id', async (request) => {
    const principal = await authenticate(request);
    return envelope(request, await service.getApplication(principal, uuid(request.params, 'application_id')));
  });
  app.post('/api/v1/admin/driver-applications/:application_id/approve', async (request, reply) => {
    const principal = await authenticate(request);
    const applicationId = uuid(request.params, 'application_id');
    const input = approveSchema.parse(request.body);
    const result = await withIdempotency(db, { actorKey: principal.userId ?? principal.sessionId, path: '/admin/driver-applications/' + applicationId + '/approve', key: idempotencyKey(request), payload: input }, async () => ({
      status: 200, body: envelope(request, await service.approveApplication(principal, applicationId, input, request.id)),
    }));
    return send(reply, request, result);
  });
  app.post('/api/v1/admin/driver-applications/:application_id/interview', async (request, reply) => {
    const principal = await authenticate(request);
    const applicationId = uuid(request.params, 'application_id');
    const input = interviewSchema.parse(request.body);
    const result = await withIdempotency(db, { actorKey: principal.userId ?? principal.sessionId, path: '/admin/driver-applications/' + applicationId + '/interview', key: idempotencyKey(request), payload: input }, async () => ({
      status: 200, body: envelope(request, await service.inviteToInterview(principal, applicationId, input, request.id)),
    }));
    return send(reply, request, result);
  });
  app.post('/api/v1/admin/driver-applications/:application_id/attendance', async (request, reply) => {
    const principal = await authenticate(request);
    const applicationId = uuid(request.params, 'application_id');
    const input = interviewAttendanceSchema.parse(request.body);
    const result = await withIdempotency(db, { actorKey: principal.userId ?? principal.sessionId, path: '/admin/driver-applications/' + applicationId + '/attendance', key: idempotencyKey(request), payload: input }, async () => ({
      status: 200, body: envelope(request, await service.markInterviewAttendance(principal, applicationId, input.result, request.id)),
    }));
    return send(reply, request, result);
  });
  // The applicant's own confirmation page: the random token in the WhatsApp link is the only credential.
  const confirmation = createInterviewConfirmation(db);
  const interviewToken = (params: unknown): string => z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).parse(params).token;
  const interviewLimit = { config: { rateLimit: { max: 60, timeWindow: '1 hour' } } };
  app.get('/api/v1/public/interviews/:token', interviewLimit, async (request, reply) => reply.header('cache-control', 'no-store').send(envelope(request, await confirmation.view(interviewToken(request.params)))));
  app.post('/api/v1/public/interviews/:token/respond', interviewLimit, async (request, reply) => reply.header('cache-control', 'no-store').send(envelope(request, await confirmation.respond(interviewToken(request.params), interviewAnswerSchema.parse(request.body), request.id))));
  app.post('/api/v1/admin/driver-applications/:application_id/reject', async (request, reply) => {
    const principal = await authenticate(request);
    const applicationId = uuid(request.params, 'application_id');
    const input = rejectSchema.parse(request.body);
    const result = await withIdempotency(db, { actorKey: principal.userId ?? principal.sessionId, path: '/admin/driver-applications/' + applicationId + '/reject', key: idempotencyKey(request), payload: input }, async () => ({
      status: 200, body: envelope(request, await service.rejectApplication(principal, applicationId, input, request.id)),
    }));
    return send(reply, request, result);
  });

  app.get('/api/v1/admin/drivers', async (request) => {
    const principal = await authenticate(request);
    return paged(request, await service.listDrivers(principal, driverListQuery.parse(request.query)));
  });
  app.get('/api/v1/admin/drivers/:driver_id', async (request) => {
    const principal = await authenticate(request);
    return envelope(request, await service.getDriver(principal, uuid(request.params, 'driver_id')));
  });

  app.get('/api/v1/driver/home', async (request) => envelope(request, await operations.home(await authenticate(request))));
  app.get('/api/v1/driver/stay-queue', async (request) => envelope(request, await operations.stayQueue(await authenticate(request))));
  app.post('/api/v1/driver/status', async (request) => {
    const principal = await authenticate(request);
    return envelope(request, await operations.changeStatus(principal, statusSchema.parse(request.body), request.id));
  });
  app.post('/api/v1/driver/attendance', { bodyLimit: 1_500_000 }, async (request, reply) => {
    const principal = await authenticate(request);
    const input = attendanceSchema.parse(request.body);
    const result = await withIdempotency(db, { actorKey: principal.userId ?? principal.sessionId, path: '/driver/attendance', key: idempotencyKey(request), payload: safeHash(JSON.stringify(input)) }, async () => ({
      status: 201, body: envelope(request, await operations.submitAttendance(principal, input, request.id)),
    }));
    return send(reply, request, result);
  });
  app.get('/api/v1/admin/attendance', async (request) => {
    const principal = await authenticate(request);
    return paged(request, await operations.listAttendance(principal, attendanceListQuery.parse(request.query)));
  });

  app.get('/api/v1/admin/attendance/daily', async (request) => {
    const principal = await authenticate(request);
    return paged(request, await operations.listDailyAttendance(principal, attendanceListQuery.parse(request.query)));
  });

  app.get('/api/v1/admin/attendance/jacket-remeasure', async (request) => {
    const principal = await authenticate(request);
    return envelope(request, await operations.jacketRemeasureList(principal));
  });
  app.post('/api/v1/admin/attendance/jacket-remeasure', async (request) => {
    const principal = await authenticate(request);
    return envelope(request, await operations.jacketRemeasureApply(principal, jacketRemeasureSchema.parse(request.body).items, request.id));
  });

  app.get('/api/v1/driver/profile', async (request) => {
    const principal = await authenticate(request);
    return envelope(request, await service.ownProfile(principal));
  });

  // Its own budget (Cak Ed, 22 Des 2026): a page of thumbnails or Ukur Ulang Jaket reads hundreds of photos, which used up the 100 calls a minute of the whole session.
  app.get('/api/v1/files/:file_id', { config: { rateLimit: { max: 300, timeWindow: '1 minute' } } }, async (request, reply) => {
    const principal = await authenticate(request);
    const file = await service.readFile(principal, uuid(request.params, 'file_id'));
    return reply
      .header('cache-control', 'private, no-store')
      .header('content-disposition', 'inline')
      .header('x-content-type-options', 'nosniff')
      .header('content-security-policy', "default-src 'none'; sandbox")
      .type(file.mimeType)
      .send(file.bytes);
  });

  return service;
}

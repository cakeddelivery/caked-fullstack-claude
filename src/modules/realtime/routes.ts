import { and, eq, isNull } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { drivers } from '../../db/schema.js';
import { accessContext } from '../rbac/policy.js';
import type { Principal } from '../auth/service.js';
import type { Config } from '../../config/env.js';
import { resolvePortalOrder } from '../portal/service.js';
import { closeAllClients, dispatch, flushEvents, keys, registerClient, runWithEvents, type RealtimeEvent } from './hub.js';

type Authenticate = (request: FastifyRequest) => Promise<Principal>;
const STAFF_ROLE_CODES = ['OWNER', 'OPS_ADMIN', 'HRD', 'FINANCE_ADMIN', 'DUTY_PHONE'];
const HEARTBEAT_MS = 25_000;
/** Connections are recycled so a revoked session (or a stale access token) never keeps listening for long. */
const MAX_LIFETIME_MS = 10 * 60_000;
const token = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });
// Generous: phones behind one mobile-carrier address all reconnect together after a server restart.
const streamLimit = (nodeEnv: string) => ({ config: { rateLimit: { max: nodeEnv === 'test' ? 5000 : 150, timeWindow: '1 minute' } } });

/** Opens a text/event-stream on the raw socket. Fastify must not touch the reply afterwards (hijack). */
function openStream(request: FastifyRequest, reply: FastifyReply, keySet: Set<string>, accountKey: string | null): void {
  reply.hijack();
  const res = reply.raw;
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'Content-Encoding': 'identity', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  // Tells the browser to reconnect quickly, and gives the screen a first "resync" so nothing is missed between page load and connect.
  res.write('retry: 2000\nevent: ready\ndata: {}\n\n');
  const write = (chunk: string): void => { if (!res.writableEnded) res.write(chunk); };
  const heartbeat = setInterval(() => write(': ping\n\n'), HEARTBEAT_MS);
  const lifetime = setTimeout(() => close(), MAX_LIFETIME_MS);
  heartbeat.unref(); lifetime.unref();
  let unregister: () => void = () => undefined;
  function close(): void { clearInterval(heartbeat); clearTimeout(lifetime); unregister(); if (!res.writableEnded) res.end(); }
  unregister = registerClient({ keys: keySet, send: (topic, extra) => write('event: change\ndata: ' + JSON.stringify(extra ? { topic, ...extra } : { topic }) + '\n\n'), close }, accountKey);
  request.raw.on('close', close);
  request.raw.on('error', close);
}

export function registerRealtimeRoutes(app: FastifyInstance, db: Database, config: Pick<Config, 'tokenSecret' | 'nodeEnv'>, authenticate: Authenticate): void {
  // Collect the events a request raises and send them only after a successful response (the data is committed by then).
  app.addHook('onRequest', (request, _reply, done) => {
    if (request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS') { done(); return; }
    const events: RealtimeEvent[] = [];
    (request as FastifyRequest & { rtEvents?: RealtimeEvent[] }).rtEvents = events;
    runWithEvents(events, done);
  });
  app.addHook('onResponse', (request, reply, done) => {
    const events = (request as FastifyRequest & { rtEvents?: RealtimeEvent[] }).rtEvents;
    if (reply.statusCode < 400) {
      if (events?.length) flushEvents(events);
      // Safety net for order writes that do not raise their own event (customer rating, merchant prep, imports...): the admin order lists refresh.
      if (events && /\/orders(\/|\?|$)/.test(request.url)) dispatch({ topic: 'orders', to: [keys.staff] });
    }
    done();
  });

  const limit = streamLimit(config.nodeEnv);
  app.addHook('preClose', async () => { closeAllClients(); });

  app.get('/api/v1/realtime/stream', limit, async (request, reply) => {
    const principal = await authenticate(request);
    const keySet = new Set<string>();
    let accountKey: string | null = null;
    if (principal.userId) {
      accountKey = keys.user(principal.userId);
      keySet.add(accountKey);
      // Listening rights follow the roles this session really carries (a customer-host session of a partner only has CUSTOMER), never the account type.
      const roleCodes = (await accessContext(db, principal.userId, principal.sessionId)).roleCodes as string[];
      if (roleCodes.includes('DRIVER')) {
        const [driver] = await db.select({ id: drivers.id, areaId: drivers.areaId }).from(drivers).where(and(eq(drivers.userId, principal.userId), isNull(drivers.deletedAt)));
        if (driver) { keySet.add(keys.driver(driver.id)); if (driver.areaId) keySet.add('area:' + driver.areaId); }
      }
      if (roleCodes.some((code) => STAFF_ROLE_CODES.includes(code))) keySet.add(keys.staff);
    } else keySet.add('session:' + principal.sessionId);
    openStream(request, reply, keySet, accountKey);
  });

  // The customer's invoice page: the link token is the credential, exactly as for the page's other public endpoints.
  app.get('/api/v1/public/orders/:token/stream', limit, async (request, reply) => {
    const order = await resolvePortalOrder(db, config, token.parse(request.params).token);
    openStream(request, reply, new Set([keys.order(order.id)]), null);
  });
}

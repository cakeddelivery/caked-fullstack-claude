import { AsyncLocalStorage } from 'node:async_hooks';
import type { SoundCue } from '../../shared/sound-catalog.js';

/**
 * Realtime hub: the server tells connected screens "something changed", and each screen then re-reads the data through the
 * normal API (so every permission check still applies). An event carries no data, only a topic and who should hear it.
 *
 * Recipient keys: `driver:<id>`, `area:<id>` (every driver of an area), `staff` (every signed-in admin/staff account),
 * `user:<id>`, `order:<id>` (the customer's invoice page of that order).
 */
export type CueTopic = `cue_${SoundCue}`;
// `cue_*` topics refresh no screen: they ask the device to play the sound (and read the line) the Owner set up in Pengaturan.
// `review`: something that waits for a staff decision was filed or decided (raised by the audit record, src/shared/audit.ts).
export type RealtimeTopic = 'wallet' | 'queue' | 'orders' | 'chat' | 'finance' | 'location' | 'release' | 'review' | CueTopic;
/** Cues may carry the line to speak and a key the device can filter on (the driver progress step). */
export type CueExtra = { text?: string; key?: string };
export type RealtimeEvent = { topic: RealtimeTopic; to: string[]; extra?: CueExtra };

export type RealtimeClient = { keys: ReadonlySet<string>; send: (topic: RealtimeTopic, extra?: CueExtra) => void; close: () => void };

/** Events raised while a request is being handled wait here and are sent only once the response succeeded, i.e. after the database commit. */
const pending = new AsyncLocalStorage<RealtimeEvent[]>();
/** Background jobs (no request) commit on their own; give their transaction a moment before the screens re-read. */
const BACKGROUND_DELAY_MS = 250;
const MAX_CLIENTS_PER_ACCOUNT = 6;

const clients = new Set<RealtimeClient>();

export const realtimeClientCount = (): number => clients.size;

export function registerClient(client: RealtimeClient, accountKey: string | null): () => void {
  if (accountKey) {
    const same = [...clients].filter((other) => other.keys.has(accountKey));
    // A device that crashed leaves a half-open connection behind; keep only the newest few per account.
    for (const stale of same.slice(0, Math.max(0, same.length - (MAX_CLIENTS_PER_ACCOUNT - 1)))) { clients.delete(stale); stale.close(); }
  }
  clients.add(client);
  return () => { clients.delete(client); };
}

export function dispatch(event: RealtimeEvent): void {
  if (!event.to.length) return;
  for (const client of clients) {
    if (event.to.some((key) => client.keys.has(key))) {
      try { client.send(event.topic, event.extra); } catch { clients.delete(client); }
    }
  }
}

/** Raise an event from anywhere in a service. Never throws, never blocks the caller. */
export function emit(topic: RealtimeTopic, to: Array<string | null | undefined>, extra?: CueExtra): void {
  const event: RealtimeEvent = { topic, to: to.filter((key): key is string => Boolean(key)), ...(extra ? { extra } : {}) };
  if (!event.to.length) return;
  const queue = pending.getStore();
  if (queue) queue.push(event);
  else setTimeout(() => dispatch(event), BACKGROUND_DELAY_MS).unref();
}

/** Runs `handler` so that events it raises are collected; returns them. Used by the request hook and by tests. */
export function collectEvents<T>(handler: () => T): { events: RealtimeEvent[]; result: T } {
  const events: RealtimeEvent[] = [];
  const result = pending.run(events, handler);
  return { events, result };
}

export const runWithEvents = <T>(events: RealtimeEvent[], handler: () => T): T => pending.run(events, handler);

export function flushEvents(events: RealtimeEvent[]): void {
  // Several writes to one screen in a single request become one signal per topic and recipient set.
  const seen = new Set<string>();
  for (const event of events) {
    const id = event.topic + '|' + [...event.to].sort().join(',') + '|' + (event.extra?.key ?? '') + '|' + (event.extra?.text ?? '');
    if (seen.has(id)) continue;
    seen.add(id);
    dispatch(event);
  }
}

export const keys = {
  driver: (id: string) => 'driver:' + id,
  area: (id: string | null | undefined) => (id ? 'area:' + id : null),
  order: (id: string) => 'order:' + id,
  user: (id: string) => 'user:' + id,
  staff: 'staff',
} as const;

/** Ends every open stream (server shutdown): they never finish by themselves, so a graceful close would wait for them forever. */
export function closeAllClients(): void {
  for (const client of [...clients]) { clients.delete(client); client.close(); }
}

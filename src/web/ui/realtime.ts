import { credentials, refreshSession } from './api.js';

/**
 * Realtime for staff and driver screens. The server keeps one text/event-stream open per device and says "something changed";
 * a screen then simply reloads its own data through the normal API. Nothing here carries data, and the stream is only a
 * shortcut: every screen keeps a slow timer, so a dropped connection, a sleeping phone or an offline stretch (the driver's
 * offline mode) only means the old, slower refresh until the stream is back.
 */
export type RealtimeTopic = 'wallet' | 'queue' | 'orders' | 'chat' | 'finance' | 'location' | 'release' | 'review';

/** Sound cues ride the same stream (see sounds.ts); they refresh no screen. */
export type CueExtra = { text?: string; key?: string };
const cueHandlers = new Set<{ onCue: (topic: string, extra: CueExtra) => void; onReady?: () => void }>();

type Listener = { topics: ReadonlySet<RealtimeTopic>; fn: () => void; timer: number; since: number; resync: boolean };

const DEBOUNCE_MS = 150;
/** A screen this young has just fetched its own data, so the first connect of the stream does not fetch it all a second time. */
const FRESH_MS = 3_000;
const MAX_BACKOFF_MS = 30_000;
/** After this long in the background the stream is closed to spare the phone's battery and the server's sockets. */
const HIDDEN_CLOSE_MS = 2 * 60_000;
/** While the stream is healthy a screen still refreshes this often, in case a signal was ever missed. */
export const LIVE_SAFETY_MS = 60_000;

const listeners = new Set<Listener>();
let live = false;
let running = false;
let controller: AbortController | null = null;
let attempt = 0;
let retryTimer = 0;
let hiddenTimer = 0;

export const realtimeLive = (): boolean => live;

function notify(topic: RealtimeTopic | null, firstConnect = false): void {
  for (const listener of listeners) {
    if (topic && !listener.topics.has(topic)) continue;
    if (firstConnect && !listener.resync && Date.now() - listener.since < FRESH_MS) continue;
    window.clearTimeout(listener.timer);
    listener.timer = window.setTimeout(listener.fn, DEBOUNCE_MS);
  }
}

function handleBlock(block: string): void {
  let event = 'message';
  let data = '';
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) data += line.slice(5).trim();
  }
  if (event === 'ready') { const firstConnect = attempt === 0; live = true; attempt = 0; notify(null, firstConnect); for (const handler of cueHandlers) handler.onReady?.(); return; }
  if (event !== 'change') return;
  try {
    const { topic, text, key } = JSON.parse(data) as { topic?: string } & CueExtra;
    if (topic?.startsWith('cue_')) { for (const handler of cueHandlers) handler.onCue(topic, { ...(text ? { text } : {}), ...(key ? { key } : {}) }); return; }
    if (topic) notify(topic as RealtimeTopic);
  } catch { /* ignore a malformed signal */ }
}

async function connect(): Promise<void> {
  controller = new AbortController();
  try {
    let response = await fetch('/api/v1/realtime/stream', { headers: { Accept: 'text/event-stream', Authorization: 'Bearer ' + credentials.token }, cache: 'no-store', credentials: 'same-origin', signal: controller.signal });
    if (response.status === 401 && (await refreshSession()) === 'ok') {
      response = await fetch('/api/v1/realtime/stream', { headers: { Accept: 'text/event-stream', Authorization: 'Bearer ' + credentials.token }, cache: 'no-store', credentials: 'same-origin', signal: controller.signal });
    }
    if (!response.ok || !response.body) throw new Error('stream ' + response.status);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let cut = buffer.indexOf('\n\n');
      while (cut >= 0) { handleBlock(buffer.slice(0, cut)); buffer = buffer.slice(cut + 2); cut = buffer.indexOf('\n\n'); }
    }
  } catch { /* fall through to the reconnect below */ }
  live = false;
  if (running) scheduleReconnect();
}

function scheduleReconnect(): void {
  window.clearTimeout(retryTimer);
  attempt += 1;
  // Jitter, so every phone does not come back in the same second after a deploy restarts the server.
  const delay = Math.min(MAX_BACKOFF_MS, 800 * 2 ** Math.min(attempt, 6)) * (0.6 + Math.random() * 0.8);
  retryTimer = window.setTimeout(() => { if (running && credentials.token) void connect(); else if (running) scheduleReconnect(); }, delay);
}

function start(): void {
  if (running || typeof fetch === 'undefined') return;
  running = true;
  attempt = 0;
  if (credentials.token) void connect(); else scheduleReconnect();
}

function stop(): void {
  running = false;
  live = false;
  window.clearTimeout(retryTimer);
  controller?.abort();
  controller = null;
}

document.addEventListener('visibilitychange', () => {
  window.clearTimeout(hiddenTimer);
  if (document.hidden) { hiddenTimer = window.setTimeout(() => { if (running && document.hidden) stop(); }, HIDDEN_CLOSE_MS); return; }
  if (listeners.size && !running) start();
});
window.addEventListener('online', () => { if (running && !live) { window.clearTimeout(retryTimer); attempt = 0; if (credentials.token) void connect(); } });

function subscribe(topics: RealtimeTopic[], fn: () => void, resync = false): () => void {
  const listener: Listener = { topics: new Set(topics), fn, timer: 0, since: Date.now(), resync };
  listeners.add(listener);
  start();
  return () => {
    window.clearTimeout(listener.timer);
    listeners.delete(listener);
    if (!listeners.size) stop();
  };
}

/**
 * Keeps one screen fresh: `load` runs when the server signals one of `topics`, when the app comes back to the foreground,
 * and on a timer (`fallbackMs` while the stream is down, `LIVE_SAFETY_MS` while it is up). It stops by itself once `host`
 * leaves the page. `load` must refresh quietly (no skeleton), because it can run every few seconds. The caller loads its own
 * data first; `resync` also reloads when the stream first connects, for something that cannot wait (an order offer with a countdown).
 */
export function liveRefresh(host: HTMLElement, topics: RealtimeTopic[], load: () => unknown, fallbackMs = 5_000, resync = false): () => void {
  let last = Date.now();
  let busy = false;
  let again = false;
  const run = async (): Promise<void> => {
    if (busy) { again = true; return; }
    busy = true;
    last = Date.now();
    try { await load(); } finally { busy = false; }
    if (again) { again = false; void run(); }
  };
  const stopAll = (): void => { window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); unsubscribe(); };
  const trigger = (): void => { if (!host.isConnected) { stopAll(); return; } if (!document.hidden) void run(); };
  const unsubscribe = subscribe(topics, trigger, resync);
  const timer = window.setInterval(() => {
    if (!host.isConnected) { stopAll(); return; }
    if (document.hidden) return;
    if (!live || Date.now() - last >= LIVE_SAFETY_MS) void run();
  }, fallbackMs);
  const onVisible = (): void => { if (!document.hidden && host.isConnected) void run(); };
  document.addEventListener('visibilitychange', onVisible);
  return stopAll;
}

/** Keeps the stream open for the whole session (not only on screens that refresh) and reports sound cues. */
export function onCue(onCueFn: (topic: string, extra: CueExtra) => void, onReady?: () => void): () => void {
  const handler = { onCue: onCueFn, ...(onReady ? { onReady } : {}) };
  cueHandlers.add(handler);
  const release = subscribe([], () => undefined);
  return () => { cueHandlers.delete(handler); release(); };
}

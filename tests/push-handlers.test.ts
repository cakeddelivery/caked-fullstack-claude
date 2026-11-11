import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

/** Runs public/push-handlers.js against a fake service worker scope and returns its registered listeners. */
function load(windows: Array<Record<string, unknown>>, options: { openWindow?: (url: string) => Promise<unknown> } = {}) {
  const listeners: Record<string, (event: unknown) => void> = {};
  const shown: Array<{ title: string; options: Record<string, unknown> }> = [];
  const opened: string[] = [];
  const self = {
    location: { origin: 'https://app.caked.id' },
    addEventListener: (name: string, handler: (event: unknown) => void) => { listeners[name] = handler; },
    registration: { showNotification: (title: string, opts: Record<string, unknown>) => { shown.push({ title, options: opts }); return Promise.resolve(); } },
    clients: { matchAll: () => Promise.resolve(windows), openWindow: (url: string) => { opened.push(url); return options.openWindow ? options.openWindow(url) : Promise.resolve(null); } },
  };
  runInNewContext(readFileSync('public/push-handlers.js', 'utf8'), { self, URL, Promise });
  const push = async (payload: unknown, raw = false) => {
    let waited: Promise<unknown> = Promise.resolve();
    listeners.push!({ data: { json: () => { if (raw) throw new Error('bad json'); return payload; } }, waitUntil: (promise: Promise<unknown>) => { waited = promise; } });
    await waited;
  };
  const click = async (url: string | null) => {
    let waited: Promise<unknown> = Promise.resolve();
    let closed = false;
    listeners.notificationclick!({ notification: { close: () => { closed = true; }, data: url === null ? null : { url } }, waitUntil: (promise: Promise<unknown>) => { waited = promise; } });
    await waited;
    return closed;
  };
  return { shown, opened, push, click };
}

const win = (url: string, extra: Record<string, unknown> = {}) => {
  const calls: string[] = [];
  return { url, visibilityState: 'visible', calls, focus: () => { calls.push('focus'); return Promise.resolve(); }, navigate: (to: string) => { calls.push('navigate:' + to); return Promise.resolve(); }, postMessage: (message: { url: string }) => { calls.push('post:' + message.url); }, ...extra };
};

describe('shared push handlers (public/push-handlers.js)', () => {
  it('shows the notification with title, body, icon, and the page to open', async () => {
    const worker = load([]);
    await worker.push({ title: 'Top-up', body: 'Top-up Anda sudah diverifikasi.', url: 'https://driver.caked.id/#/saldo' });
    expect(worker.shown).toHaveLength(1);
    expect(worker.shown[0]!.title).toBe('Top-up');
    expect(worker.shown[0]!.options).toMatchObject({ body: 'Top-up Anda sudah diverifikasi.', icon: '/icons/icon-192.png', data: { url: 'https://driver.caked.id/#/saldo' } });
  });

  it('collapses a conversation into one notification that still rings (tag + renotify)', async () => {
    const worker = load([]);
    await worker.push({ title: 'Pesan Dari Driver', body: 'Saya sudah dekat.', url: '/portal/x#chat', tag: 'chat:1' });
    expect(worker.shown[0]!.options).toMatchObject({ tag: 'chat:1', renotify: true });
    await worker.push({ title: 'Top-up', body: 'x' });
    expect(worker.shown[1]!.options.tag).toBeUndefined();
  });

  it('still shows something for an empty or malformed payload (iOS and Chrome revoke silent pushes)', async () => {
    const worker = load([]);
    await worker.push(null, true);
    expect(worker.shown).toHaveLength(1);
    expect(worker.shown[0]!.title).toBe('Cak Ed');
  });

  it('opens a new window on the target page when the app is not open', async () => {
    const worker = load([]);
    expect(await worker.click('https://app.caked.id/portal/abc#chat')).toBe(true);
    expect(worker.opened).toEqual(['https://app.caked.id/portal/abc#chat']);
  });

  it('resolves a relative address against the site', async () => {
    const worker = load([]);
    await worker.click('/#/order/7?chat=1');
    expect(worker.opened).toEqual(['https://app.caked.id/#/order/7?chat=1']);
    const fallback = load([]);
    await fallback.click(null);
    expect(fallback.opened).toEqual(['https://app.caked.id/']);
  });

  it('moves an already open app window to the notification page instead of just focusing it', async () => {
    const open = win('https://app.caked.id/#/beranda');
    const worker = load([open]);
    await worker.click('https://app.caked.id/#/saldo');
    expect(open.calls).toEqual(['focus', 'navigate:https://app.caked.id/#/saldo']);
    expect(worker.opened).toEqual([]);
  });

  it('only focuses a window that is already on the page', async () => {
    const open = win('https://app.caked.id/#/saldo');
    const worker = load([open]);
    await worker.click('https://app.caked.id/#/saldo');
    expect(open.calls).toEqual(['focus']);
  });

  it('asks the page to open the address itself when the browser refuses to navigate the window', async () => {
    const stubborn = win('https://app.caked.id/#/beranda', { navigate: () => Promise.reject(new Error('not controlled')) });
    const worker = load([stubborn]);
    await worker.click('https://app.caked.id/#/saldo');
    expect(stubborn.calls).toEqual(['focus', 'post:https://app.caked.id/#/saldo']);
    const noNavigate = win('https://app.caked.id/#/beranda');
    delete (noNavigate as Record<string, unknown>).navigate;
    const second = load([noNavigate]);
    await second.click('https://app.caked.id/#/saldo');
    expect(noNavigate.calls).toEqual(['focus', 'post:https://app.caked.id/#/saldo']);
  });

  it('ignores windows of other sites and prefers a visible one', async () => {
    const foreign = win('https://example.com/');
    const hidden = win('https://app.caked.id/#/a', { visibilityState: 'hidden' });
    const visible = win('https://app.caked.id/#/b');
    const worker = load([foreign, hidden, visible]);
    await worker.click('https://app.caked.id/#/saldo');
    expect(foreign.calls).toEqual([]);
    expect(hidden.calls).toEqual([]);
    expect(visible.calls).toEqual(['focus', 'navigate:https://app.caked.id/#/saldo']);
  });
});

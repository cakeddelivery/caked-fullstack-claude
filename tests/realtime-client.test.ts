import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The browser side of the realtime stream, with just enough of window and document to run it here.
let send: (block: string) => void;
let drop: () => void;

function fakeBrowser(): void {
  vi.stubGlobal('window', { setTimeout, clearTimeout, setInterval, clearInterval, addEventListener: () => undefined });
  vi.stubGlobal('document', { hidden: false, cookie: '', addEventListener: () => undefined, removeEventListener: () => undefined });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (!url.includes('realtime/stream')) return new Response('{}', { status: 401 });
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        send = (block) => controller.enqueue(new TextEncoder().encode(block + '\n\n'));
        drop = () => controller.close();
      },
    });
    return new Response(body, { status: 200 });
  }));
}

const host = { isConnected: true } as unknown as HTMLElement;
const READY = 'event: ready\ndata: {}';

describe('screens and the realtime stream', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.resetModules(); fakeBrowser(); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  async function open() {
    const { credentials } = await import('../src/web/ui/api.js');
    const { liveRefresh } = await import('../src/web/ui/realtime.js');
    credentials.set('token');
    return liveRefresh;
  }

  it('does not load a screen twice when the stream connects right after it opened', async () => {
    const liveRefresh = await open();
    const screen = vi.fn();
    const offer = vi.fn();
    liveRefresh(host, ['wallet'], screen);
    liveRefresh(host, ['orders'], offer, 5_000, true);
    await vi.advanceTimersByTimeAsync(200);
    send(READY);
    await vi.advanceTimersByTimeAsync(500);
    expect(screen).not.toHaveBeenCalled();
    expect(offer).toHaveBeenCalledTimes(1);
  });

  it('still loads on a change, after a slow connect, and after a dropped connection comes back', async () => {
    const liveRefresh = await open();
    const screen = vi.fn();
    liveRefresh(host, ['wallet'], screen);
    await vi.advanceTimersByTimeAsync(4_000);
    screen.mockClear(); // the 5 s timer has not fired yet; only the stream counts below
    send(READY);
    await vi.advanceTimersByTimeAsync(300);
    expect(screen).toHaveBeenCalledTimes(1);
    send('event: change\ndata: {"topic":"wallet"}');
    await vi.advanceTimersByTimeAsync(300);
    expect(screen).toHaveBeenCalledTimes(2);
    drop();
    await vi.advanceTimersByTimeAsync(4_000);
    screen.mockClear();
    send(READY);
    await vi.advanceTimersByTimeAsync(300);
    expect(screen).toHaveBeenCalledTimes(1);
  });
});

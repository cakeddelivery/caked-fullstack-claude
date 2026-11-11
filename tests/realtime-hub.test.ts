import { afterEach, describe, expect, it, vi } from 'vitest';
import { closeAllClients, collectEvents, dispatch, emit, flushEvents, keys, realtimeClientCount, registerClient, runWithEvents, type RealtimeTopic } from '../src/modules/realtime/hub.js';

const client = (clientKeys: string[]) => {
  const received: RealtimeTopic[] = [];
  const closed = { value: false };
  return { received, closed, value: { keys: new Set(clientKeys), send: (topic: RealtimeTopic) => { received.push(topic); }, close: () => { closed.value = true; } } };
};

afterEach(() => { closeAllClients(); vi.useRealTimers(); });

describe('realtime hub', () => {
  it('delivers an event only to the clients holding one of its recipient keys', () => {
    const driverA = client([keys.driver('a'), 'area:1']); const driverB = client([keys.driver('b'), 'area:1']); const staff = client([keys.staff]);
    registerClient(driverA.value, null); registerClient(driverB.value, null); registerClient(staff.value, null);
    dispatch({ topic: 'wallet', to: [keys.driver('a'), keys.staff] });
    dispatch({ topic: 'queue', to: ['area:1'] });
    expect(driverA.received).toEqual(['wallet', 'queue']);
    expect(driverB.received).toEqual(['queue']);
    expect(staff.received).toEqual(['wallet']);
  });

  it('holds events raised during a request until they are flushed, and merges duplicates', () => {
    const staff = client([keys.staff]);
    registerClient(staff.value, null);
    const events: Parameters<typeof flushEvents>[0] = [];
    runWithEvents(events, () => { emit('finance', [keys.staff]); emit('finance', [keys.staff]); emit('orders', [keys.staff]); });
    expect(staff.received).toEqual([]);
    flushEvents(events);
    expect(staff.received).toEqual(['finance', 'orders']);
  });

  it('collects events without sending them', () => {
    const staff = client([keys.staff]);
    registerClient(staff.value, null);
    const { events } = collectEvents(() => emit('wallet', [keys.staff, undefined, null]));
    expect(events).toEqual([{ topic: 'wallet', to: ['staff'] }]);
    expect(staff.received).toEqual([]);
  });

  it('sends a background event shortly after, outside any request', () => {
    vi.useFakeTimers();
    const staff = client([keys.staff]);
    registerClient(staff.value, null);
    emit('queue', [keys.staff]);
    expect(staff.received).toEqual([]);
    vi.advanceTimersByTime(300);
    expect(staff.received).toEqual(['queue']);
  });

  it('keeps only the newest connections of one account and closes the rest', () => {
    const account = keys.user('u1');
    const all = Array.from({ length: 8 }, () => client([account]));
    for (const item of all) registerClient(item.value, account);
    expect(realtimeClientCount()).toBe(6);
    expect(all.slice(0, 2).every((item) => item.closed.value)).toBe(true);
    expect(all.slice(2).some((item) => item.closed.value)).toBe(false);
  });

  it('ignores an event with no recipients and closes everything on shutdown', () => {
    const staff = client([keys.staff]);
    registerClient(staff.value, null);
    dispatch({ topic: 'wallet', to: [] });
    expect(staff.received).toEqual([]);
    closeAllClients();
    expect(staff.closed.value).toBe(true);
    expect(realtimeClientCount()).toBe(0);
  });
});

import { describe, expect, it } from 'vitest';
import { createListLoader } from '../src/web/ui/list-loader.js';

/** A list on screen, as text: what the person sees at every moment. */
function screen() {
  const answers: { resolve: (rows: string[]) => void; reject: (error: Error) => void }[] = [];
  const state = { text: '', draws: 0 };
  const load = createListLoader<string[]>({
    read: () => new Promise((resolve, reject) => { answers.push({ resolve, reject }); }),
    wait: () => { state.text = 'memuat'; },
    draw: (rows) => { state.text = rows.join(','); state.draws += 1; },
    fail: (error) => { state.text = 'gagal: ' + (error as Error).message; },
  });
  return { answers, state, load };
}

describe('Queue lists that refresh by themselves', () => {
  it('shows the skeleton only when a person opens the list, not on a background refresh', async () => {
    const { answers, state, load } = screen();
    const opened = load();
    expect(state.text).toBe('memuat');
    answers[0]!.resolve(['A']); await opened;
    const quiet = load('quiet');
    expect(state.text).toBe('A');
    answers[1]!.resolve(['A', 'B']); await quiet;
    expect(state.text).toBe('A,B');
  });

  it('keeps the rows of the current page while another page loads', async () => {
    const { answers, state, load } = screen();
    const opened = load(); answers[0]!.resolve(['A']); await opened;
    const next = load('page');
    expect(state.text).toBe('A');
    answers[1]!.resolve(['C']); await next;
    expect(state.text).toBe('C');
  });

  it('never lets an older answer replace a newer one (a refresh for the tab the person just left)', async () => {
    const { answers, state, load } = screen();
    const first = load(); answers[0]!.resolve(['menunggu']); await first;
    const refresh = load('quiet');
    const switched = load();
    answers[2]!.resolve(['disetujui']); await switched;
    answers[1]!.resolve(['menunggu', 'baru']); await refresh;
    expect(state.text).toBe('disetujui');
  });

  it('keeps the list when a background refresh fails', async () => {
    const { answers, state, load } = screen();
    const first = load(); answers[0]!.resolve(['A']); await first;
    const refresh = load('quiet'); answers[1]!.reject(new Error('sinyal hilang')); await refresh;
    expect(state.text).toBe('A');
  });

  it('says so when the list was never drawn and the refresh that replaced its first load fails too', async () => {
    const { answers, state, load } = screen();
    const first = load();
    const refresh = load('quiet');
    answers[0]!.resolve(['telat']); await first;
    answers[1]!.reject(new Error('sinyal hilang')); await refresh;
    expect(state.text).toBe('gagal: sinyal hilang');
  });

  it('does not redraw rows that did not change, so a button in use stays in place', async () => {
    const { answers, state, load } = screen();
    const first = load(); answers[0]!.resolve(['A']); await first;
    const same = load('quiet'); answers[1]!.resolve(['A']); await same;
    expect(state.draws).toBe(1);
    const again = load(); answers[2]!.resolve(['A']); await again;
    expect(state.draws).toBe(2);
  });
});

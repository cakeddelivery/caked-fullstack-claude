import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchChat } from '../src/web/ui/chat-sync.js';
import { DraftGuard } from '../src/web/ui/order-draft-parser.js';

describe('Isian mengikuti kolom chat', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const setup = () => {
    const input = Object.assign(new EventTarget(), { value: '' });
    const log: string[] = [];
    const watch = watchChat(input, { read: () => log.push('read:' + input.value), clear: () => log.push('clear') }, 2000);
    const change = (value: string, inputType = 'insertText') => { input.value = value; input.dispatchEvent(Object.assign(new Event('input'), { inputType })); };
    return { log, watch, change };
  };

  it('chat yang ditempel dibaca seketika, sekali saja', () => {
    const { log, change } = setup();
    change('pesen bakso 2 antar ke made', 'insertFromPaste');
    vi.advanceTimersByTime(10_000);
    expect(log).toEqual(['read:pesen bakso 2 antar ke made']);
  });

  it('chat yang diketik atau diubah dibaca ulang setelah berhenti mengetik, bukan di setiap huruf', () => {
    const { log, change } = setup();
    change('pesen bakso'); vi.advanceTimersByTime(1500); change('pesen bakso 2 antar ke made');
    vi.advanceTimersByTime(1999);
    expect(log).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(log).toEqual(['read:pesen bakso 2 antar ke made']);
  });

  it('chat yang dihapus langsung mengosongkan isian; sisa yang terlalu pendek juga', () => {
    const { log, change } = setup();
    change('', 'deleteContentBackward');
    expect(log).toEqual(['clear']);
    change('pesen');
    vi.advanceTimersByTime(2000);
    expect(log).toEqual(['clear', 'clear']);
  });

  it('cancel membatalkan pembacaan yang masih menunggu', () => {
    const { log, watch, change } = setup();
    change('pesen bakso 2 antar ke made'); watch.cancel(); vi.advanceTimersByTime(5000);
    expect(log).toEqual([]);
  });

  it('setelah chat diubah, kolom yang pernah diketik mengikuti chat lagi; layanan pilihan driver tetap', () => {
    const guard = new DraftGuard();
    guard.edit('destination_address'); guard.edit('service_code');
    guard.release(['service_code']);
    const generation = guard.begin();
    expect(guard.accept(generation, 'destination_address')).toBe(true);
    expect(guard.accept(generation, 'service_code')).toBe(false);
  });
});

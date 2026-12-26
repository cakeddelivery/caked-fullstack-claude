/**
 * Isian form mengikuti kolom chat (Cak Ed, 23 Des 2026): tempel dibaca seketika, ubahan ketikan dibaca ulang setelah berhenti mengetik (jedanya sengaja
 * panjang karena pembacaan bisa memakai kuota AI), dan chat yang dihapus mengosongkan isiannya.
 */
export function watchChat(input: EventTarget & { value: string }, on: { read: () => void; clear: () => void }, delay = 2500): { cancel: () => void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = (): void => { clearTimeout(timer); };
  const settle = (): void => { if (input.value.trim().length < 10) on.clear(); else on.read(); };
  input.addEventListener('input', (event) => {
    cancel();
    if (input.value.trim() === '') { on.clear(); return; }
    timer = setTimeout(settle, (event as InputEvent).inputType === 'insertFromPaste' ? 0 : delay);
  });
  return { cancel };
}

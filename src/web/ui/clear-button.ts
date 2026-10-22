import { h } from './dom.js';
import { icon } from './icons.js';

/**
 * "X" inside a dropdown field's wrapper: one tap empties the field and fires the same input/change events a person
 * would, so the dropdown opens again and the form resets whatever was filled from the old value.
 */
export function addClearButton(wrap: HTMLElement, input: HTMLInputElement | HTMLTextAreaElement): void {
  const clear = h('button', {
    type: 'button', class: 'ce-combo-clear', 'aria-label': 'Hapus isi kolom', hidden: true,
    onMousedown: (event: Event) => event.preventDefault(),
    onClick: () => {
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      input.focus();
      sync();
    },
  }, icon('x', { size: 16 }));
  const sync = (): void => { const filled = input.value.length > 0 && !input.disabled && !input.readOnly; clear.hidden = !filled; wrap.classList.toggle('has-clear', filled); };
  for (const type of ['input', 'change', 'focus', 'blur']) input.addEventListener(type, sync);
  // Fields filled by code (master data, parsed chat) change value without an event: re-check when the person comes back to it.
  wrap.addEventListener('pointerenter', sync);
  wrap.addEventListener('pointerdown', sync);
  wrap.append(clear);
  sync();
}

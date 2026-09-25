import { button, toast } from '../ui/components.js';
import { h } from '../ui/dom.js';

/** wa.me wants digits only, with the country code and no leading plus. */
export const whatsappUrl = (number: string, message: string): string => 'https://wa.me/' + number.replace(/[^0-9]/g, '') + '?text=' + encodeURIComponent(message);

export async function copyLink(text: string): Promise<void> {
  try { await navigator.clipboard.writeText(text); toast('Link disalin.', 'success'); }
  catch { toast('Salin manual: tekan lama pada link lalu pilih salin.', 'info'); }
}

/** The customer portal link is a bearer secret: it is shown for copying or sending, never logged or stored. */
export function shareLinkRow(link: string, message: string, customerWhatsapp: string, hint: string): HTMLElement {
  return h('div', { class: 'ce-share' },
    h('code', { class: 'ce-link', tabindex: 0 }, link),
    h('div', { class: 'ce-actions' },
      button('Salin link', { icon: 'file', onClick: () => { void copyLink(link); } }),
      button('Kirim via WhatsApp', { variant: 'primary', icon: 'phone', onClick: () => { window.open(whatsappUrl(customerWhatsapp, message), '_blank', 'noopener,noreferrer'); } })),
    h('small', { class: 'ce-hint' }, hint));
}

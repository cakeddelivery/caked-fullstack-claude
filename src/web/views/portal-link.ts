import { get } from '../ui/api.js';
import { h } from '../ui/dom.js';

type Capabilities = { portal?: { driver_origin: string | null; merchant_origin: string | null } };

/** "Open the portal" link shown after registering; hidden until the server says where that portal lives. */
export function portalLinkButton(kind: 'driver' | 'merchant'): HTMLElement {
  const link = h('a', { class: 'ce-btn ce-btn-primary ce-btn-full ce-btn-lg', href: '/', hidden: true }, kind === 'driver' ? 'Buka Portal Driver Cak Ed' : 'Buka Portal Merchant Cak Ed');
  void get<Capabilities>('auth/capabilities', { anonymous: true }).then(({ data }) => {
    const origin = kind === 'driver' ? data.portal?.driver_origin : data.portal?.merchant_origin;
    if (origin) { link.setAttribute('href', origin); link.hidden = false; }
  }).catch(() => undefined);
  return link;
}

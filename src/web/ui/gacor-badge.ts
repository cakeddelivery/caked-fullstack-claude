/** Badge Gacor (Owner, 13 Nov 2026): a gold laurel wreath with the Cak Ed mascot head wearing a crown over the word GACOR (driver screens),
 * or the driver's photo inside the wreath with the crown on it (customer screens). The strings are static literals, never user input;
 * the initials and the photo are added afterwards as text and an attribute. The shine is plain CSS (ui.css) and stops for reduced motion. */
import { button, openDialog } from './components.js';
import { h } from './dom.js';

const NS = 'http://www.w3.org/2000/svg';
let counter = 0;
const f = (n: number): string => String(Math.round(n * 10) / 10);

function leaves(cx: number, cy: number, radius: number, side: 'L' | 'R', count: number, length: number): string {
  const dir = side === 'L' ? -1 : 1;
  let out = '';
  let stem = '';
  for (let i = 0; i < count; i += 1) {
    const u = i / (count - 1);
    const th = ((12 + u * 118) * Math.PI) / 180;
    const px = cx + dir * radius * Math.sin(th);
    const py = cy + radius * Math.cos(th);
    const tx = dir * Math.cos(th); const ty = -Math.sin(th);
    const nx = dir * Math.sin(th); const ny = Math.cos(th);
    const scale = (length * (1 - 0.38 * u)) / 22;
    const c = Math.cos(0.7); const sn = Math.sin(0.7);
    for (const k of [1, -1]) {
      const angle = (Math.atan2(ty * c + k * ny * sn, tx * c + k * nx * sn) * 180) / Math.PI;
      out += '<path d="M0 0C5-6 15-6 22 0C15 6 5 6 0 0Z" transform="translate(' + f(px) + ' ' + f(py) + ') rotate(' + f(angle) + ') scale(' + f(scale) + ')" fill="url(#GOLD)" stroke="#b87208" stroke-width=".5"/>';
    }
  }
  for (let j = 0; j <= 24; j += 1) {
    const t = ((8 + (j / 24) * 124) * Math.PI) / 180;
    stem += (j ? 'L' : 'M') + f(cx + dir * radius * Math.sin(t)) + ' ' + f(cy + radius * Math.cos(t));
  }
  return '<path d="' + stem + '" fill="none" stroke="url(#GOLD)" stroke-width="2.4" stroke-linecap="round"/>' + out;
}

function crown(cx: number, by: number, width: number, rotate: number): string {
  const scale = width / 80;
  const line = 'stroke="#9a6406" stroke-width="1.4" stroke-linejoin="round"';
  return '<g transform="translate(' + f(cx) + ' ' + f(by) + ') rotate(' + rotate + ') scale(' + f(scale) + ') translate(-40 -50)">'
    + '<path d="M2 50L5 14L22 31L40 3L58 31L75 14L78 50Z" fill="url(#GOLD)" ' + line + '/>'
    + '<rect x="2" y="39" width="76" height="11" rx="2" fill="url(#GOLDD)" ' + line + '/>'
    + '<circle cx="5" cy="12" r="4" fill="#ffe28a" ' + line + '/><circle cx="40" cy="2.5" r="4.5" fill="#ffe28a" ' + line + '/><circle cx="75" cy="12" r="4" fill="#ffe28a" ' + line + '/>'
    + '<path d="M40 12l5 9-5 9-5-9z" fill="#fff3c4" opacity=".85"/>'
    + '<path d="M16 44.5l3-3.5 3 3.5-3 3.5zM38.5 44.5l3-3.5 3 3.5-3 3.5zM61 44.5l3-3.5 3 3.5-3 3.5z" fill="#fff3c4" opacity=".9"/></g>';
}

/** The Cak Ed mascot head without a helmet (dark hair, glasses, smiling eyes), drawn from the logo. */
function head(cx: number, cy: number, r: number): string {
  const dark = '#2a2230';
  const gw = r * 0.5; const gh = r * 0.4; const gy = cy - r * 0.12; const sw = f(r * 0.06);
  const lens = (x: number) => '<rect x="' + f(x) + '" y="' + f(gy - gh / 2) + '" width="' + f(gw) + '" height="' + f(gh) + '" rx="' + f(r * 0.1) + '" fill="#fff8d6" fill-opacity=".55" stroke="' + dark + '" stroke-width="' + sw + '"/>';
  return '<circle cx="' + f(cx) + '" cy="' + f(cy - r * 0.12) + '" r="' + f(r * 1.07) + '" fill="' + dark + '"/>'
    + '<circle cx="' + f(cx) + '" cy="' + f(cy) + '" r="' + f(r * 0.96) + '" fill="url(#SKIN)"/>'
    + lens(cx - gw - r * 0.04) + lens(cx + r * 0.04)
    + '<path d="M' + f(cx - r * 0.04) + ' ' + f(gy) + 'L' + f(cx + r * 0.04) + ' ' + f(gy) + '" stroke="' + dark + '" stroke-width="' + sw + '"/>'
    + '<path d="M' + f(cx - gw * 0.85) + ' ' + f(gy + gh * 0.12) + 'Q' + f(cx - gw * 0.5 - r * 0.04) + ' ' + f(gy - gh * 0.3) + ' ' + f(cx - gw * 0.15) + ' ' + f(gy + gh * 0.12)
    + 'M' + f(cx + gw * 0.15 + r * 0.08) + ' ' + f(gy + gh * 0.12) + 'Q' + f(cx + gw * 0.5 + r * 0.04) + ' ' + f(gy - gh * 0.3) + ' ' + f(cx + gw * 0.85 + r * 0.08) + ' ' + f(gy + gh * 0.12)
    + '" fill="none" stroke="' + dark + '" stroke-width="' + f(r * 0.07) + '" stroke-linecap="round"/>'
    + '<path d="M' + f(cx - r * 0.36) + ' ' + f(cy + r * 0.4) + 'Q' + f(cx) + ' ' + f(cy + r * 0.78) + ' ' + f(cx + r * 0.36) + ' ' + f(cy + r * 0.4) + '" fill="none" stroke="' + dark + '" stroke-width="' + f(r * 0.07) + '" stroke-linecap="round"/>';
}

function star(cx: number, cy: number, r: number): string {
  const points: string[] = [];
  for (let i = 0; i < 10; i += 1) {
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    const radius = i % 2 ? r * 0.45 : r;
    points.push(f(cx + radius * Math.cos(angle)) + ',' + f(cy + radius * Math.sin(angle)));
  }
  return '<polygon points="' + points.join(' ') + '" fill="url(#GOLD)" stroke="#b87208" stroke-width=".6"/>';
}

const spark = (x: number, y: number, r: number, delay: number): string =>
  '<g transform="translate(' + x + ' ' + y + ')"><path class="ce-gacor-spark ce-gacor-d' + delay + '" d="M0-' + r + 'Q0 0 ' + r + ' 0Q0 0 0 ' + r + 'Q0 0-' + r + ' 0Q0 0 0-' + r + 'Z" fill="#fff6c8"/></g>';

/** Every instance carries its own gradients and mask, so ids never clash when the badge appears twice on a page. */
function assemble(label: string, body: string, shapes: string, sparks: string, size: { width: number; height: number }): SVGSVGElement {
  counter += 1;
  const id = String(counter);
  const own = (text: string) => text.replace(/#GOLDD/g, '#gb-gd' + id).replace(/#GOLD/g, '#gb-g' + id).replace(/#SKIN/g, '#gb-s' + id);
  const mono = shapes.replace(/(fill|stroke)="(?!none)[^"]*"/g, '$1="#fff"');
  const template = document.createElement('template');
  template.innerHTML = '<svg xmlns="' + NS + '" viewBox="0 0 200 205" width="' + f(size.width) + '" height="' + f(size.height) + '" role="img" aria-label="' + label + '" class="ce-gacor-svg">'
    + '<defs><linearGradient id="gb-g' + id + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffdc6b"/><stop offset=".55" stop-color="#f0a91f"/><stop offset="1" stop-color="#c47c08"/></linearGradient>'
    + '<linearGradient id="gb-gd' + id + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f5b93a"/><stop offset="1" stop-color="#b87208"/></linearGradient>'
    + '<linearGradient id="gb-s' + id + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe680"/><stop offset="1" stop-color="#f4b52a"/></linearGradient>'
    + '<mask id="gb-m' + id + '" maskUnits="userSpaceOnUse" x="0" y="0" width="200" height="205">' + mono + '</mask></defs>'
    + own(body)
    + '<g mask="url(#gb-m' + id + ')"><polygon class="ce-gacor-sweep" points="-80,-10 -44,-10 -4,215 -40,215" fill="#fffbe0" opacity=".9"/></g>'
    + sparks + '</svg>';
  return template.content.firstElementChild as SVGSVGElement;
}

/** Driver screens: mascot head with crown over GACOR, five stars. `height` is the pixel height; the width follows. */
export function gacorBadge(height: number): HTMLElement {
  let stars = '';
  for (let i = -2; i <= 2; i += 1) stars += star(100 + i * 19, 160, 7.5);
  const body = leaves(100, 110, 88, 'L', 9, 27) + leaves(100, 110, 88, 'R', 9, 27) + head(100, 80, 29) + crown(100, 62, 60, 0)
    + '<text x="100" y="139" text-anchor="middle" font-size="31" letter-spacing="1" font-weight="800" font-family="inherit" fill="url(#GOLD)" stroke="#9a6406" stroke-width=".7">GACOR</text>' + stars;
  const svg = assemble('Badge Gacor', body, body, spark(80, 24, 6, 0) + spark(124, 38, 5, 1) + spark(30, 92, 6, 2) + spark(172, 100, 7, 3) + spark(100, 176, 5, 4), { width: (height * 200) / 205, height });
  return h('span', { class: 'ce-gacor-badge' }, svg);
}

/** A small gold crown for crowded places such as the live map pin (just the crown, no wreath or text). */
export function gacorCrownMark(width: number): HTMLElement {
  counter += 1;
  const id = String(counter);
  const body = crown(40, 50, 80, 0).replace(/#GOLDD/g, '#gb-gd' + id).replace(/#GOLD/g, '#gb-g' + id);
  const template = document.createElement('template');
  template.innerHTML = '<svg xmlns="' + NS + '" viewBox="0 0 80 52" width="' + f(width) + '" height="' + f((width * 52) / 80) + '" role="img" aria-label="Driver Gacor" class="ce-gacor-svg">'
    + '<defs><linearGradient id="gb-g' + id + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffdc6b"/><stop offset=".55" stop-color="#f0a91f"/><stop offset="1" stop-color="#c47c08"/></linearGradient>'
    + '<linearGradient id="gb-gd' + id + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f5b93a"/><stop offset="1" stop-color="#b87208"/></linearGradient></defs>' + body + '</svg>';
  return h('span', { class: 'ce-gacor-badge' }, template.content.firstElementChild as SVGSVGElement);
}

/** Customer screens: the driver's photo (or initials) inside the wreath, the crown worn on the photo, GACOR where the two stems meet. */
export function gacorPhotoBadge(size: number, photoUrl: string | null, initials: string): HTMLElement {
  const wreath = leaves(100, 100, 74, 'L', 9, 25) + leaves(100, 100, 74, 'R', 9, 25);
  const top = crown(100, 68, 64, -5)
    + '<rect x="58" y="161" width="84" height="25" rx="12.5" fill="#51159b" stroke="url(#GOLD)" stroke-width="2.5"/>'
    + '<text x="100" y="179" text-anchor="middle" font-size="17" letter-spacing=".8" font-weight="800" font-family="inherit" fill="url(#GOLD)">GACOR</text>';
  const photo = '<circle cx="100" cy="100" r="47" fill="url(#GOLD)"/><circle cx="100" cy="100" r="44" fill="#6834a6"/><g class="ce-gacor-photo"></g>';
  const svg = assemble('Foto driver Gacor', wreath + photo + top, wreath + top, spark(76, 34, 6, 0) + spark(126, 40, 5, 1) + spark(24, 96, 6, 2) + spark(176, 96, 6, 3), { width: size, height: (size * 205) / 200 });
  const slot = svg.querySelector('.ce-gacor-photo') as SVGGElement;
  if (photoUrl) {
    const clipId = 'gb-c' + counter;
    const clip = document.createElementNS(NS, 'clipPath');
    clip.setAttribute('id', clipId);
    const circle = document.createElementNS(NS, 'circle');
    circle.setAttribute('cx', '100'); circle.setAttribute('cy', '100'); circle.setAttribute('r', '44');
    clip.appendChild(circle);
    const image = document.createElementNS(NS, 'image');
    image.setAttribute('href', photoUrl);
    image.setAttribute('x', '56'); image.setAttribute('y', '56'); image.setAttribute('width', '88'); image.setAttribute('height', '88');
    image.setAttribute('preserveAspectRatio', 'xMidYMid slice');
    image.setAttribute('clip-path', 'url(#' + clipId + ')');
    slot.append(clip, image);
  } else {
    const text = document.createElementNS(NS, 'text');
    text.setAttribute('x', '100'); text.setAttribute('y', '112'); text.setAttribute('text-anchor', 'middle');
    text.setAttribute('font-size', '34'); text.setAttribute('font-weight', '800'); text.setAttribute('font-family', 'inherit'); text.setAttribute('fill', '#fff');
    text.textContent = initials;
    slot.appendChild(text);
  }
  return h('span', { class: 'ce-gacor-badge' }, svg);
}

/** Customer screens: what "Gacor" means, behind the (i) beside the driver's name. */
export function gacorInfoButton(): HTMLElement {
  const open = button('i', { variant: 'ghost', size: 'sm', label: 'Apa Itu Driver Gacor?', onClick: () => {
    const body = h('div', { class: 'ce-gacor-info' },
      gacorBadge(110),
      h('p', null, 'Driver Gacor Adalah Driver Pilihan Cak Ed Yang Performanya Bagus Dan Konsisten.'),
      h('ul', null,
        h('li', null, 'Banyak Menyelesaikan Order Dalam Sebulan Terakhir'),
        h('li', null, 'Rating Dari Pelanggan Tinggi'),
        h('li', null, 'Dievaluasi Secara Berkala Oleh Admin')));
    const dialog = openDialog({ title: 'Apa Itu Driver Gacor?', body, footer: [button('Mengerti', { variant: 'primary', onClick: () => dialog.close() })] });
  } });
  open.classList.add('ce-gacor-i');
  return open;
}

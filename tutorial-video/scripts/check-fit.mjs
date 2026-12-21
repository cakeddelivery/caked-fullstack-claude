// Memeriksa judul adegan satu baris (maks 904 px), keterangan maks 4 baris, dan gambar tiap adegan ada.
// node --import tsx scripts/check-fit.mjs public/font.woff2
import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { scripts } from '../src/videos/scripts.ts';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
const root = new URL("..", import.meta.url).pathname;
const b = await chromium.launch(); const p = await b.newPage();
const font = process.argv[2];
await p.setContent(`<style>@font-face{font-family:P;src:url(data:font/woff2;base64,${readFileSync(font).toString('base64')});font-weight:200 800}*{font-family:P}</style><div id=a style="font:800 66px P;letter-spacing:-1px;white-space:nowrap;display:inline-block">x</div><br><div id=b style="font:600 43px/1.36 P;width:588px">x</div><div id=c style="font:800 104px/1.1 P;letter-spacing:-2px;width:904px">x</div>`);
await p.evaluate(()=>document.fonts.load('800 66px P')); await p.evaluate(()=>document.fonts.ready);
for (const s of scripts) {
  const t = await p.evaluate((x)=>{c.textContent=x;return Math.round(c.offsetHeight/114)}, s.title); if (t>3) console.log(s.id,'JUDUL',t);
  for (const x of s.scenes) {
    const [w,l] = await p.evaluate(([x,y])=>{a.textContent=x;b.textContent=y;return [Math.round(a.offsetWidth), Math.round(b.offsetHeight/58.5)]},[x.title,x.caption]);
    if (w>904||l>4) console.log(s.id, x.title, w, 'baris', l);
    if (!existsSync(`${root}public/shots/${s.id}/${x.shot}.png`)) console.log(s.id,'TANPA GAMBAR',x.shot);

  }
}
await b.close();

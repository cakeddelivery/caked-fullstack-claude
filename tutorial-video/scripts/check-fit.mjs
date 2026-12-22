// Memeriksa judul adegan satu baris (maks 904 px), keterangan maks 4 baris, dan gambar tiap adegan ada.
// node --import tsx scripts/check-fit.mjs public/font.woff2
import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { scripts } from '../src/videos/scripts.ts';
import { adminScripts } from '../src/videos/admin/index.ts';
import { merchantScripts } from '../src/videos/merchant/index.ts';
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
// Admin: desktop (judul 460 px maks 3 baris, keterangan 440 px maks 6 baris) dan HP (judul 1 baris, keterangan 650 px maks 4 baris).
await p.setContent(`${await p.evaluate(() => document.querySelector('style').outerHTML)}<div id=d style="font:800 60px/1.12 P;letter-spacing:-1px;width:460px">x</div><div id=e style="font:600 38px/1.42 P;width:440px">x</div><div id=f style="font:800 66px P;letter-spacing:-1px;white-space:nowrap;display:inline-block">x</div><div id=g style="font:600 42px/1.4 P;width:650px">x</div><div id=h style="font:800 108px/1.08 P;letter-spacing:-2px;width:800px">x</div>`);
await p.evaluate(() => Promise.all(['800 66px P', '600 38px P'].map((f) => document.fonts.load(f))));
for (const s of adminScripts) {
  const lines = await p.evaluate((x) => { h.textContent = x; return Math.round(h.offsetHeight / 116.6); }, s.title); if (lines > 4) console.log(s.id, 'JUDUL', lines);
  for (const x of s.steps) {
    const [dt, dc, pt, pc] = await p.evaluate(([t, c]) => { d.textContent = f.textContent = t; e.textContent = g.textContent = c; return [Math.round(d.offsetHeight / 67.2), Math.round(e.offsetHeight / 53.96), f.offsetWidth, Math.round(g.offsetHeight / 58.8)]; }, [x.title, x.caption]);
    if (dt > 3 || dc > 6 || pt > 904 || pc > 4) console.log(s.id, x.title, { dt, dc, pt, pc });
    for (const mode of ['desktop', 'hp']) if (!existsSync(`${root}public/shots/${s.flow}-${mode}/${x.shot}.png`)) console.log(s.id, mode, 'TANPA GAMBAR', x.shot);
  }
}
// Merchant: judul adegan 1 baris (904 px), keterangan nota 824 px maks 4 baris, judul video maks 3 baris.
await p.setContent(`${await p.evaluate(() => document.querySelector('style').outerHTML)}<div id=d style="font:800 92px/1.08 P;letter-spacing:-2px;width:824px">x</div><div id=f style="font:800 68px P;letter-spacing:-1px;white-space:nowrap;display:inline-block">x</div><div id=g style="font:600 43px/1.4 P;width:824px">x</div><div id=h style="font:700 48px/1.3 P;width:710px">x</div>`);
await p.evaluate(() => Promise.all(['800 68px P', '600 43px P'].map((f) => document.fonts.load(f))));
for (const s of merchantScripts) {
  const [title, subtitle] = await p.evaluate(([x, y]) => { d.textContent = x; g.textContent = y; return [Math.round(d.offsetHeight / 99.4), Math.round(g.offsetHeight / 60.2)]; }, [s.title, s.subtitle]); if (title > 3 || title + subtitle > 4) console.log(s.id, 'JUDUL', title, subtitle);
  for (const line of s.recap) { const lines = await p.evaluate((x) => { h.textContent = x; return Math.round(h.offsetHeight / 62.4); }, line); if (lines > 2) console.log(s.id, line, lines); }
  for (const x of s.steps) {
    const [t, c] = await p.evaluate(([t, c]) => { f.textContent = t; g.textContent = c; return [f.offsetWidth, Math.round(g.offsetHeight / 60.2)]; }, [x.title, x.caption]);
    if (t > 904 || c > 3) console.log(s.id, x.title, { t, c });
    if (!existsSync(`${root}public/shots/${s.flow}-merchant/${x.shot}.png`)) console.log(s.id, 'TANPA GAMBAR', x.shot);
  }
}
await b.close();

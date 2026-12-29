/** Lembar bingkai untuk memeriksa video sosial: node scripts/sheet.mjs <folder-hasil> <id>[:adegan,adegan] ... */
import { readFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { bundle } from '@remotion/bundler';
import { openBrowser, renderStill, selectComposition } from '@remotion/renderer';
const [out, ...jobs] = process.argv.slice(2);
const words = JSON.parse(readFileSync(new URL('../src/social/words.json', import.meta.url)));
const serveUrl = await bundle({ entryPoint: new URL('../src/index.ts', import.meta.url).pathname });
const exe = process.env.CHROME ?? undefined;
const tabs = await Promise.all([1, 2, 3, 4].map(() => openBrowser('chrome', { browserExecutable: exe })));
const queue = [], sheets = [];
for (const job of jobs) {
  const [id, only] = job.split(':');
  const composition = await selectComposition({ serveUrl, id, puppeteerInstance: tabs[0] });
  mkdirSync(`${out}/${id}`, { recursive: true });
  let from = 0; const files = [];
  words[id].forEach((line, i) => {
    const next = words[id][i + 1]?.[0][0];
    const length = next === undefined ? composition.durationInFrames - from : Math.round((next - line[0][0]) * 30) + 7;
    if (!only || only.split(',').includes(String(i + 1))) for (const at of [0.22, 0.5, 0.75, 0.97]) { const frame = Math.min(composition.durationInFrames - 1, from + Math.round(length * at)); const output = `${out}/${id}/${String(i + 1).padStart(2, '0')}-${at}.jpeg`; files.push(output); queue.push({ composition, frame, output }); }
    from += length;
  });
  sheets.push([id, files]);
}
await Promise.all(tabs.map(async (puppeteerInstance) => { for (let one; (one = queue.shift());) await renderStill({ ...one, serveUrl, puppeteerInstance, scale: 0.25, imageFormat: 'jpeg', jpegQuality: 85 }); }));
for (const [id, files] of sheets) execFileSync('montage', [...files, '-tile', '8x', '-geometry', '+6+6', `${out}/${id}.jpg`]);
await Promise.all(tabs.map((tab) => tab.close({ silent: true })));
process.exit(0);

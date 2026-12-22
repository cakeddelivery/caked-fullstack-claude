// Memotong satu rekaman narasi (public/audio/<id>.mp3) menjadi bagian per adegan.
// node --import tsx scripts/cut-voice.mjs [id ...]
// Batas kalimat dipilih dari jeda di rekaman yang paling cocok dengan panjang tiap kalimat naskah.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { adminNarration } from '../src/videos/admin/index.ts';
import { scripts } from '../src/videos/scripts.ts';

const root = join(import.meta.dirname, '..');
const target = join(root, 'src/videos/voices.json');
const voices = JSON.parse(readFileSync(target, 'utf8'));
const wanted = process.argv.slice(2);
const round = (n) => Math.round(n * 100) / 100;

for (const script of [...scripts, ...adminNarration].filter(({ id }) => !wanted.length || wanted.includes(id))) {
  const file = `audio/${script.id}.mp3`;
  if (!existsSync(join(root, 'public', file))) continue;
  const log = spawnSync('ffmpeg', ['-i', join(root, 'public', file), '-af', 'silencedetect=noise=-35dB:d=0.1', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
  const [, h, m, s] = /Duration: (\d+):(\d+):([\d.]+)/.exec(log);
  const total = h * 3600 + m * 60 + +s;
  const ends = [...log.matchAll(/silence_end: ([\d.]+)/g)].map((x) => +x[1]);
  const gaps = [...log.matchAll(/silence_start: ([-\d.]+)/g)].map((x, i) => ({ start: Math.max(0, +x[1]), end: ends[i] ?? total }));
  const from = gaps[0]?.start < 0.05 ? gaps.shift().end : 0;
  const to = gaps.at(-1)?.end > total - 0.05 ? gaps.pop().start : total;
  const texts = [script.intro, ...script.scenes.map(({ say }) => say), ...script.outro];
  const chars = texts.map((text) => text.length + 6);
  const pace = (to - from) / chars.reduce((a, b) => a + b, 0);
  const misfit = (length, k) => (length > 0 ? Math.abs(Math.log(length / (chars[k] * pace))) * 4 : Infinity);
  const reward = (gap) => Math.min(gap.end - gap.start, 0.6) * 6;
  // best[g]: susunan termurah bila kalimat ke-k berakhir di jeda ke-g.
  let best = gaps.map((gap) => ({ cost: misfit(gap.start - from, 0) - reward(gap), path: [gap] }));
  for (let k = 1; k < texts.length - 1; k++) best = gaps.map((gap, g) => {
    let pick = { cost: Infinity, path: [] };
    for (let p = 0; p < g; p++) {
      const cost = best[p].cost + misfit(gap.start - gaps[p].end, k) - reward(gap);
      if (cost < pick.cost) pick = { cost, path: [...best[p].path, gap] };
    }
    return pick;
  });
  const cuts = best.filter(({ cost }) => cost < Infinity).map(({ cost, path }) => ({ path, cost: cost + misfit(to - path.at(-1).end, texts.length - 1) })).sort((a, b) => a.cost - b.cost)[0].path;
  const all = texts.map((_, i) => [round(i ? cuts[i - 1].end - 0.05 : Math.max(0, from - 0.05)), round(i < cuts.length ? Math.min(cuts[i].start + 0.1, cuts[i].end) : Math.min(total, to + 0.2))]);
  const n = script.scenes.length + 1;
  voices[script.id] = { file, parts: [...all.slice(0, n), [all[n][0], all.at(-1)[1]]], cues: all.slice(n + 1).map(([start]) => start) };
  console.info(`\n${script.id} ${round(total)} dtk`);
  all.forEach(([a, b], i) => console.info(`${String(a).padStart(6)} ${String(b).padStart(6)}  laju ${round((b - a) / (chars[i] * pace))}  jeda ${cuts[i] ? round(cuts[i].end - cuts[i].start) : '-'}  ${texts[i].slice(0, 60)}`));
}
writeFileSync(target, JSON.stringify(voices, null, 2).replace(/\[\s+([\d.]+),\s+([\d.]+)\s+\]/g, '[$1, $2]') + '\n');

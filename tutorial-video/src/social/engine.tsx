import { createContext, useContext, type FC, type ReactNode } from 'react';
import { AbsoluteFill, Audio, Easing, Sequence, interpolate, staticFile, useCurrentFrame } from 'remotion';
import { FPS, color, font } from '../theme';
import { clamp } from '../Tutorial';
import { Bg, H, W, isLight, type BgKind } from './kit';
import { lines, type SocialId } from './narration';
import words from './words.json';

/** Cara adegan berikutnya menutup adegan sebelumnya. */
export type Wipe = 'circle' | 'up' | 'left' | 'diagonal' | 'bars' | 'iris' | 'drop';
export type SceneDef = { bg: BgKind; wipe?: Wipe; View: FC };

const WIPE = 14;
const LEAD = 9; // bingkai dari awal adegan sampai kata pertama
const REST = 7; // jeda tambahan antarkalimat
const TAIL = 62;
const f = (seconds: number) => Math.round(seconds * FPS);
const timing = (id: SocialId) => (words as unknown as Record<SocialId, [number, number][][]>)[id];

/** Panjang tiap adegan mengikuti kalimatnya. */
const plan = (id: SocialId) => {
  const all = timing(id);
  let from = 0;
  return all.map((line, i) => {
    const start = line[0][0];
    const next = all[i + 1]?.[0][0];
    const length = next === undefined ? LEAD + f(line.at(-1)![1] - start) + TAIL : f(next - start) + REST;
    const scene = { from, length, cutFrom: Math.max(0, start - 0.06), cutTo: next === undefined ? line.at(-1)![1] + 0.4 : next - 0.06 };
    from += length;
    return scene;
  });
};
export const lengthOf = (id: SocialId) => plan(id).reduce((sum, scene) => sum + scene.length, 0);

const Line = createContext<{ id: SocialId; index: number }>({ id: 'info-invoice', index: 0 });
const plain = (word: string) => word.toLowerCase().replace(/[^a-z0-9-]/g, '');
/** Bingkai (dalam adegan) saat sebuah kata diucapkan. `nth` untuk kata yang muncul lebih dari sekali. */
export const useSay = () => {
  const { id, index } = useContext(Line);
  const said = lines[id][index].split(' ').map(plain);
  const marks = timing(id)[index];
  return (word: string, nth = 0) => {
    const found = said.reduce<number[]>((list, one, i) => (one === word ? [...list, i] : list), [])[nth];
    if (found === undefined) throw new Error(`${id} kalimat ${index}: kata "${word}" tidak ada`);
    return LEAD + f(marks[found][0] - marks[0][0]);
  };
};

const Enter: FC<{ wipe: Wipe; children: ReactNode }> = ({ wipe, children }) => {
  const frame = useCurrentFrame();
  const p = interpolate(frame, [0, WIPE], [0, 1], { ...clamp, easing: Easing.bezier(0.6, 0, 0.2, 1) });
  if (p === 1) return <AbsoluteFill>{children}</AbsoluteFill>;
  const at = (x: number, y: number) => `${x}px ${y}px`;
  const bars = () => { const n = 5; const pts: string[] = [at(0, H)]; for (let i = 0; i < n; i++) { const q = interpolate(frame, [i * 1.4, i * 1.4 + 8], [0, 1], { ...clamp, easing: Easing.out(Easing.cubic) }); pts.push(at((i * W) / n, H * (1 - q)), at(((i + 1) * W) / n, H * (1 - q))); } return `polygon(${[...pts, at(W, H)].join(',')})`; };
  const slant = p * (W + 700);
  const clip = {
    circle: `circle(${p * 1500}px at 50% 88%)`, iris: `circle(${p * 1150}px at 50% 50%)`, up: undefined, left: undefined, drop: undefined,
    diagonal: `polygon(0 0, ${slant}px 0, ${slant - 700}px ${H}px, 0 ${H}px)`, bars: bars(),
  }[wipe];
  const move = { up: `translateY(${(1 - p) * H}px)`, left: `translateX(${(1 - p) * W}px)`, drop: `translateY(${(p - 1) * H}px)`, circle: undefined, iris: undefined, diagonal: undefined, bars: undefined }[wipe];
  return <AbsoluteFill style={{ clipPath: clip, transform: move, overflow: 'hidden' }}>{children}</AbsoluteFill>;
};

export const Social: FC<{ id: SocialId; scenes: SceneDef[] }> = ({ id, scenes }) => {
  const parts = plan(id);
  if (parts.length !== scenes.length) throw new Error(`${id}: ${scenes.length} adegan untuk ${parts.length} kalimat`);
  const total = lengthOf(id);
  const file = `audio/${id}.mp3`;
  return (
    <AbsoluteFill style={{ fontFamily: font, textWrap: 'balance', background: color.primary, color: color.white }}>
      <Audio loop src={staticFile('audio/bgm.mp3')} volume={(frame) => interpolate(frame, [0, 12, total - 40, total - 1], [0, 0.15, 0.15, 0], clamp)} loopVolumeCurveBehavior="extend" />
      {scenes.map(({ bg, wipe = 'circle', View }, i) => (
        <Sequence key={i} name={`${i + 1}`} from={parts[i].from} durationInFrames={parts[i].length + (i < scenes.length - 1 ? WIPE + 1 : 0)}>
          <Line.Provider value={{ id, index: i }}>
            {/* isolate: lapisan di dalam adegan lama tidak boleh menutupi adegan baru saat berganti. */}
            <AbsoluteFill style={{ isolation: 'isolate' }}>{i ? <Enter wipe={wipe}><Bg kind={bg} /><AbsoluteFill style={{ color: isLight(bg) ? color.ink : color.white }}><View /></AbsoluteFill></Enter> : <><Bg kind={bg} /><View /></>}</AbsoluteFill>
          </Line.Provider>
          {i ? <Audio src={staticFile('audio/sfx-whoosh.mp3')} volume={0.28} /> : null}
        </Sequence>
      ))}
      {parts.map((part) => <Sequence key={part.from} from={part.from + LEAD - 2} layout="none"><Audio src={staticFile(file)} trimBefore={f(part.cutFrom)} trimAfter={f(part.cutTo)} /></Sequence>)}
    </AbsoluteFill>
  );
};
export const Pop: FC<{ at: number; volume?: number }> = ({ at, volume = 0.4 }) => <Sequence from={at} layout="none"><Audio src={staticFile('audio/sfx-pop.mp3')} volume={volume} /></Sequence>;

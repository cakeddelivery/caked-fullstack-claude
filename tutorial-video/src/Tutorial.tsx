import type { CSSProperties, FC, ReactNode } from 'react';
import { AbsoluteFill, Audio, Easing, Img, Sequence, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { Backdrop, Rider } from './DriverBackdrop';
import { FPS, color, font } from './theme';

export type Box = { x: number; y: number; w: number; h: number };
export type Scene = { shot: string; title: string; caption: string; tap?: Box; look?: Box; done?: boolean };
/** Potongan [mulai, selesai] dalam detik di berkas narasi, urut: pembuka, tiap adegan, penutup. `cues`: saat tiap poin penutup lalu ajakan bertanya disebut. */
export type Voice = { file: string; parts: number[][]; cues: number[] };
export type Video = { id: string; title: string; subtitle: string; scenes: Scene[]; recap: string[]; closing?: string; voice: Voice };

/** Jeda sebelum suara mulai, dan setelah selesai. Adegan berketuk butuh waktu untuk gerak tangan. */
const LEAD = 0.35;
const REST = 0.6;
const TAP_REST = 1;
const OUTRO_REST = 2.2;
const MUSIC = 0.13;
const TYPE_FROM = 6;
const TYPE_SPEED = 2;
const SCREEN = { w: 390, h: 720 };
const SCREEN_W = 640;
const SCALE = SCREEN_W / SCREEN.w;
export const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;
export const ease = { ...clamp, easing: Easing.bezier(0.2, 0.8, 0.2, 1) };

const spoken = ([start, end]: number[]) => end - start;
const frames = (seconds: number) => Math.round(seconds * FPS);

/** Panjang tiap bagian mengikuti narasinya. */
const lengthsOf = ({ scenes, voice }: Video): number[] => {
  if (voice.parts.length !== scenes.length + 2) throw new Error(`${voice.file}: jumlah potongan narasi tidak sama dengan jumlah adegan`);
  return voice.parts.map((part, i) => frames(LEAD + spoken(part) + (i > scenes.length ? OUTRO_REST : scenes[i - 1]?.tap ? TAP_REST : REST)));
};
export const durationOf = (video: Video): number => lengthsOf(video).reduce((sum, length) => sum + length, 0);

const Say: FC<{ voice: Voice; part: number }> = ({ voice, part }) => {
  const [start, end] = voice.parts[part];
  return <Sequence from={frames(LEAD)} layout="none"><Audio src={staticFile(voice.file)} trimBefore={frames(start)} trimAfter={frames(end)} /></Sequence>;
};
export const Sfx: FC<{ name: 'click' | 'typing' | 'done'; at: number; length?: number; volume: number }> = ({ name, at, length, volume }) => (
  <Sequence from={at} durationInFrames={length} layout="none"><Audio src={staticFile(`audio/sfx-${name}.mp3`)} volume={volume} /></Sequence>
);

export const Rise: FC<{ delay?: number; children: ReactNode }> = ({ delay = 0, children }) => {
  const p = interpolate(useCurrentFrame(), [delay, delay + 14], [0, 1], ease);
  return <div style={{ opacity: p, position: 'relative', transform: `translateY(${(1 - p) * 28}px)` }}>{children}</div>;
};

const Intro: FC<{ video: Video }> = ({ video }) => {
  const { fps } = useVideoConfig();
  const frame = useCurrentFrame();
  const typed = Math.max(0, Math.floor((frame - TYPE_FROM) / TYPE_SPEED));
  const pop = spring({ frame, fps, config: { damping: 16 }, from: 0.94, to: 1 });
  return (
    <AbsoluteFill style={{ padding: '110px 88px 0' }}>
      <Backdrop horizon={1280} />
      <Rider height={1000} left={290} top={820} from={0} />
      <Img src={staticFile('logo-inverse.png')} style={{ position: 'relative', width: 420, marginBottom: 56, transform: `scale(${pop})`, transformOrigin: 'left' }} />
      <div style={{ position: 'relative', fontSize: 104, fontWeight: 800, lineHeight: 1.1, letterSpacing: -2, textWrap: 'wrap' }}>{video.title.slice(0, typed)}<span style={{ opacity: 0 }}>{video.title.slice(typed)}</span></div>
      <Sfx name="typing" at={TYPE_FROM} length={Math.ceil(video.title.length * TYPE_SPEED)} volume={0.5} />
      <Rise delay={12}><div style={{ fontSize: 44, lineHeight: 1.4, color: color.lavender, marginTop: 28, maxWidth: 820 }}>{video.subtitle}</div></Rise>
    </AbsoluteFill>
  );
};

const Hand: FC = () => (
  <svg width={104} height={104} viewBox="0 0 34 34" style={{ filter: 'drop-shadow(0 6px 10px rgb(38 34 55 / 35%))' }}>
    <path d="M10 3.5c-1.4 0-2.5 1.1-2.5 2.5v13.2l-1.5-1.6a2.3 2.3 0 0 0-3.4.1c-.8.9-.7 2.2.1 3l6.5 7.3c1.3 1.5 3.2 2.4 5.2 2.4h5.1c3.6 0 6.5-2.9 6.5-6.5v-7.1c0-1.2-1-2.1-2.1-2.1s-2.1.9-2.1 2.1v-1.4c0-1.2-1-2.1-2.1-2.1s-2.1.9-2.1 2.1v-1.9c0-1.2-1-2.1-2.1-2.1-.9 0-1.6.5-2 1.2V6c0-1.4-1.1-2.5-2.5-2.5z" fill="#fff" stroke={color.ink} strokeWidth={1.6} strokeLinejoin="round" />
  </svg>
);

/** `zoom`: pembesaran kamera di atasnya, supaya garis dan tangan tidak ikut membesar. */
export const Ring: FC<{ box: Box; from: number; scale?: number; zoom?: number; radius?: number }> = ({ box, from, scale = SCALE, zoom = 1, radius = 30 }) => {
  const p = interpolate(useCurrentFrame(), [from, from + 10], [0, 1], ease);
  const pad = 6 / zoom;
  return <div style={{ position: 'absolute', left: (box.x - pad) * scale, top: (box.y - pad) * scale, width: (box.w + pad * 2) * scale, height: (box.h + pad * 2) * scale, borderRadius: radius / zoom, border: `${7 / zoom}px solid ${color.accent}`, opacity: p, transform: `scale(${1.12 - p * 0.12})` }} />;
};

/** Tangan mengetuk tepat sebelum pindah layar, jadi setiap perubahan layar punya sebab yang terlihat. */
export const Tap: FC<{ box: Box; end: number; scale?: number; zoom?: number }> = ({ box, end, scale = SCALE, zoom = 1 }) => {
  const frame = useCurrentFrame();
  const at = end - 12;
  const x = (box.x + box.w * 0.6) * scale;
  const y = (box.y + box.h * 0.55) * scale;
  const move = interpolate(frame, [at - 34, at - 6], [0, 1], { ...clamp, easing: Easing.inOut(Easing.cubic) });
  const press = interpolate(frame, [at - 4, at, at + 6], [1, 0.84, 1], clamp);
  const ripple = interpolate(frame, [at, at + 12], [0, 1], clamp);
  return (
    <div style={{ position: 'absolute', left: x, top: y, transform: `scale(${1 / zoom})` }}>
      <div style={{ position: 'absolute', left: -90, top: -90, width: 180, height: 180, borderRadius: 90, background: color.accent, opacity: ripple ? 0.5 * (1 - ripple) : 0, transform: `scale(${ripple})` }} />
      <div style={{ position: 'absolute', left: (1 - move) * 130 - 30, top: (1 - move) * 230 - 12, opacity: interpolate(frame, [at - 34, at - 26], [0, 1], clamp), transform: `scale(${press})`, transformOrigin: '30px 12px' }}><Hand /></div>
    </div>
  );
};

const Step: FC<StepProps> = ({ videoId, scene, index, total, end }) => {
  const box = scene.tap ?? scene.look;
  return (
    <AbsoluteFill>
      {scene.tap ? <Sfx name="click" at={end - 12} volume={0.9} /> : null}
      {scene.done ? <Sfx name="done" at={4} volume={0.45} /> : null}
      <div style={{ position: 'absolute', top: 84, left: 88, right: 88 }}>
        <div style={{ display: 'flex', gap: 10, marginBottom: 30 }}>
          {Array.from({ length: total }, (_, i) => <div key={i} style={{ flex: 1, height: 10, borderRadius: 5, background: i <= index ? color.accent : 'rgb(255 255 255 / 22%)' }} />)}
        </div>
        <Rise><div style={{ fontSize: 66, fontWeight: 800, letterSpacing: -1, lineHeight: 1.15 }}>{scene.title}</div></Rise>
      </div>
      <div style={{ position: 'absolute', top: 256, left: (1080 - SCREEN_W) / 2 - 14, width: SCREEN_W + 28, height: SCREEN.h * SCALE + 28, borderRadius: 60, background: color.ink, boxShadow: '0 30px 70px rgb(20 4 45 / 45%)' }}>
        <div style={{ position: 'absolute', inset: 14, borderRadius: 46, overflow: 'hidden', background: '#fff' }}>
          <Img src={staticFile(`shots/${videoId}/${scene.shot}.png`)} style={{ width: SCREEN_W, display: 'block' }} />
          {box ? <Ring box={box} from={14} /> : null}
          {scene.tap ? <Tap box={scene.tap} end={end} /> : null}
        </div>
      </div>
      <div style={{ position: 'absolute', top: 1510, left: 344, right: 64, height: 310, display: 'flex', alignItems: 'center' }}>
        <Rise delay={5}>
          <div style={{ position: 'relative', background: color.white, color: color.ink, borderRadius: 44, padding: '34px 42px', fontSize: 43, fontWeight: 600, lineHeight: 1.36 }}>
            <div style={{ position: 'absolute', left: -28, top: '50%', marginTop: -22, borderTop: '22px solid transparent', borderBottom: '22px solid transparent', borderRight: '32px solid #fff' }} />
            {scene.caption}
          </div>
        </Rise>
      </div>
    </AbsoluteFill>
  );
};

/** Bingkai saat poin penutup ke-i disebut, dihitung dari awal penutup. */
export const cueOf = ({ voice }: Video, i: number) => frames(LEAD + voice.cues[i] - voice.parts[voice.parts.length - 1][0]) - 5;

const Outro: FC<{ video: Video }> = ({ video }) => {
  const cue = (i: number) => cueOf(video, i);
  return (
  <AbsoluteFill style={{ padding: '150px 88px 0' }}>
    <Backdrop horizon={1400} />
    <Rider height={680} left={700} top={1230} from={0} />
    <div style={{ position: 'relative', fontSize: 84, fontWeight: 800, letterSpacing: -1, marginBottom: 56 }}>Ingat, ya</div>
    {video.recap.map((line, i) => (
      <Rise key={line} delay={cue(i)}>
        <div style={{ display: 'flex', gap: 30, alignItems: 'flex-start', marginBottom: 40 }}>
          <div style={{ flex: 'none', width: 64, height: 64, borderRadius: 20, background: color.accent, color: color.ink, fontSize: 36, fontWeight: 800, display: 'grid', placeItems: 'center' }}>{i + 1}</div>
          <div style={{ fontSize: 46, lineHeight: 1.35, fontWeight: 600 }}>{line}</div>
        </div>
      </Rise>
    ))}
    <Rise delay={cue(video.recap.length)}>
      <div style={{ marginTop: 40, fontSize: 42, lineHeight: 1.45, color: color.lavender }}>Ada kendala? Buka Panduan Dan FAQ di Profil, atau hubungi Admin.</div>
      <Img src={staticFile('logo-inverse.png')} style={{ width: 360, marginTop: 56 }} />
    </Rise>
  </AbsoluteFill>
  );
};

export type StepProps = { videoId: string; scene: Scene; index: number; total: number; end: number };
/** Susunan waktu yang sama untuk semua gaya: pembuka, langkah, penutup, narasi, dan musik. */
export const Timeline: FC<{ video: Video; style: CSSProperties; Intro: FC<{ video: Video }>; Step: FC<StepProps>; Outro: FC<{ video: Video }>; backdrop: ReactNode }> = ({ video, style, Intro, Step, Outro, backdrop }) => {
  const lengths = lengthsOf(video);
  const starts = lengths.map((_, i) => lengths.slice(0, i).reduce((sum, length) => sum + length, 0));
  const total = durationOf(video);
  const last = lengths.length - 1;
  return (
    <AbsoluteFill style={{ fontFamily: font, textWrap: 'balance', ...style }}>
      <Audio loop src={staticFile('audio/bgm.mp3')} volume={(frame) => interpolate(frame, [0, 15, total - 45, total - 1], [0, MUSIC, MUSIC, 0], clamp)} loopVolumeCurveBehavior="extend" />
      <Sequence durationInFrames={lengths[0]}><Intro video={video} /></Sequence>
      <Sequence name="Latar langkah" from={starts[1]} durationInFrames={starts[last] - starts[1]}>{backdrop}</Sequence>
      {video.scenes.map((scene, i) => (
        <Sequence key={starts[i + 1]} name={scene.title} from={starts[i + 1]} durationInFrames={lengths[i + 1]}>
          <Step videoId={video.id} scene={scene} index={i} total={video.scenes.length} end={lengths[i + 1]} />
        </Sequence>
      ))}
      <Sequence from={starts[last]}><Outro video={video} /></Sequence>
      {starts.map((from, i) => <Sequence key={from} name={`Narasi ${i}`} from={from} durationInFrames={lengths[i]} layout="none"><Say voice={video.voice} part={i} /></Sequence>)}
    </AbsoluteFill>
  );
};

export const Tutorial: FC<{ video: Video }> = ({ video }) => (
  <Timeline video={video} style={{ background: color.primary, color: color.white }} Intro={Intro} Step={Step} Outro={Outro} backdrop={<><Backdrop horizon={1400} /><Rider height={560} left={56} top={1420} from={0} /></>} />
);

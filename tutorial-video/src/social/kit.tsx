import type { CSSProperties, FC, ReactNode } from 'react';
import { AbsoluteFill, Easing, Img, interpolate, spring, staticFile, useCurrentFrame } from 'remotion';
import { Backdrop } from '../DriverBackdrop';
import { FPS, color } from '../theme';
import { Ring, Sfx, Tap, clamp, ease, type Box } from '../Tutorial';
import targets from '../videos/sosialisasi.targets.json';

export const W = 1080;
export const H = 1920;
export const SCREEN = { w: 390, h: 720 };
type Rect = number[];
type Target = { h: number; cards?: Rect[]; tiles?: Rect[]; parts?: Rect[] } & Record<string, unknown>;
export type Shot = keyof typeof targets;
const target = (shot: Shot): Target => targets[shot] as unknown as Target;
export const boxOf = (shot: Shot, name: string): Box => {
  const box = target(shot)[name] as Box | undefined;
  if (!box) throw new Error(`${shot}: kotak "${name}" tidak ada`);
  return box;
};
export const pick = (shot: Shot, list: 'cards' | 'tiles' | 'parts', index: number): Box => {
  const rect = target(shot)[list]?.[index];
  if (!rect) throw new Error(`${shot}: ${list}[${index}] tidak ada`);
  return { x: rect[0], y: rect[1], w: rect[2], h: rect[3] };
};

/** Gerak masuk 0..1. `go` halus, `pop` memantul. */
export const useGo = (delay = 0, length = 16) => interpolate(useCurrentFrame(), [delay, delay + length], [0, 1], ease);
export const usePop = (delay = 0, damping = 11) => spring({ frame: useCurrentFrame() - delay, fps: FPS, config: { damping, stiffness: 130 } });
export const useBob = (speed = 20, size = 10, phase = 0) => Math.sin(useCurrentFrame() / speed + phase) * size;

// ---- Latar ---------------------------------------------------------------------------------------

const FLOWER = 'M0 0C-11 -12 -10 -34 0 -36C10 -34 11 -12 0 0C12 -11 34 -10 36 0C34 10 12 11 0 0C11 12 10 34 0 36C-10 34 -11 12 0 0C-12 11 -34 10 -36 0C-34 -10 -12 -11 0 0';
const Flowers: FC<{ fill: string; opacity: number }> = ({ fill, opacity }) => {
  const frame = useCurrentFrame();
  return (
    <svg width={W} height={H} style={{ position: 'absolute' }}>
      {Array.from({ length: 35 }, (_, i) => {
        const x = (i % 5) * 250 + (Math.floor(i / 5) % 2) * 125;
        const y = ((Math.floor(i / 5) * 320 + frame * 1.1) % 2240) - 160;
        return <path key={i} d={FLOWER} fill={fill} opacity={opacity} transform={`translate(${x} ${y}) rotate(${frame * 0.4 + i * 20}) scale(1.5)`} />;
      })}
    </svg>
  );
};

/** Jalan kota dari atas, dengan titik yang berjalan. */
const STREETS = ['M-40 420H620V980H1120', 'M200 -40V760H820V1980', 'M-40 1320H480V1980', 'M640 -40V420H1120', 'M-40 1650H820', 'M820 980V1320H480'];
const Streets: FC = () => {
  const frame = useCurrentFrame();
  return (
    <svg width={W} height={H} style={{ position: 'absolute' }}>
      {STREETS.map((d) => <path key={d} d={d} fill="none" stroke={color.city} strokeWidth={64} strokeLinejoin="round" />)}
      {STREETS.map((d, i) => <path key={d} d={d} fill="none" stroke={i % 2 ? color.lavender : color.accent} strokeWidth={9} strokeLinecap="round" strokeLinejoin="round" pathLength={100} strokeDasharray="7 93" strokeDashoffset={-((frame * 0.8 + i * 31) % 100)} opacity={0.85} />)}
    </svg>
  );
};

export type BgKind = 'night' | 'rays' | 'soft' | 'orange' | 'streets' | 'deep';
export const isLight = (kind: BgKind) => kind === 'soft' || kind === 'orange';
export const Bg: FC<{ kind: BgKind }> = ({ kind }) => {
  const frame = useCurrentFrame();
  if (kind === 'night') return <AbsoluteFill style={{ background: color.primary }}><Backdrop horizon={1330} /></AbsoluteFill>;
  if (kind === 'streets') return <AbsoluteFill style={{ background: color.primary }}><Streets /></AbsoluteFill>;
  if (kind === 'rays') return (
    <AbsoluteFill style={{ background: color.primary, overflow: 'hidden' }}>
      <div style={{ position: 'absolute', left: -900, top: -500, width: 2880, height: 2880, transform: `rotate(${frame * 0.25}deg)`, background: `repeating-conic-gradient(${color.glow} 0deg 10deg, transparent 10deg 20deg)`, WebkitMaskImage: 'radial-gradient(circle, #000 0%, transparent 68%)' }} />
    </AbsoluteFill>
  );
  if (kind === 'soft') return (
    <AbsoluteFill style={{ background: '#F3ECFC', overflow: 'hidden' }}>
      <Flowers fill={color.lavender} opacity={0.38} />
      <div style={{ position: 'absolute', width: 900, height: 900, borderRadius: 450, right: -420, top: -380 + Math.sin(frame / 40) * 24, background: color.accent }} />
    </AbsoluteFill>
  );
  if (kind === 'orange') return (
    <AbsoluteFill style={{ background: color.accent, overflow: 'hidden' }}>
      <div style={{ position: 'absolute', inset: -60, backgroundImage: 'radial-gradient(#E07F22 24%, transparent 26%)', backgroundSize: '54px 54px', backgroundPosition: `${frame * 0.7}px ${frame * 0.7}px`, WebkitMaskImage: 'linear-gradient(200deg, transparent 35%, #000 100%)', opacity: 0.75 }} />
      <div style={{ position: 'absolute', width: 1500, height: 1500, borderRadius: 750, left: -210, top: 1240 + Math.sin(frame / 36) * 20, background: color.primary }} />
    </AbsoluteFill>
  );
  return <AbsoluteFill style={{ background: color.deep, overflow: 'hidden' }}><Flowers fill={color.primary} opacity={0.75} /></AbsoluteFill>;
};

// ---- Huruf ---------------------------------------------------------------------------------------

/** Judul yang muncul kata demi kata. Kata di antara *bintang* diberi blok warna. */
export const Title: FC<{ text: string; size?: number; delay?: number; mode?: 'rise' | 'pop' | 'swing'; ink?: string; mark?: string; markInk?: string; align?: 'left' | 'center'; gap?: number; style?: CSSProperties }> = ({ text, size = 92, delay = 0, mode = 'rise', ink = color.white, mark = color.accent, markInk = color.ink, align = 'left', gap = 3, style }) => {
  const frame = useCurrentFrame();
  const words: { word: string; hot: boolean }[] = [];
  text.split('*').forEach((chunk, i) => chunk.split(' ').filter(Boolean).forEach((word) => words.push({ word, hot: i % 2 === 1 })));
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', columnGap: size * 0.24, rowGap: size * 0.1, justifyContent: align === 'center' ? 'center' : 'flex-start', fontSize: size, fontWeight: 800, letterSpacing: -size * 0.022, lineHeight: 1.12, color: ink, ...style }}>
      {words.map(({ word, hot }, i) => {
        const at = delay + i * gap;
        const p = spring({ frame: frame - at, fps: FPS, config: { damping: mode === 'rise' ? 18 : 10, stiffness: 150 } });
        const sweep = interpolate(frame, [at + 5, at + 14], [0, 1], ease);
        const move = mode === 'rise' ? `translateY(${(1 - p) * size * 0.7}px)` : mode === 'pop' ? `scale(${p})` : `rotate(${(1 - p) * -16}deg) translateX(${(1 - p) * -70}px)`;
        return (
          <span key={i} style={{ position: 'relative', display: 'inline-block', opacity: Math.min(1, p * 1.6), transform: move, transformOrigin: 'left bottom', padding: hot ? `0 ${size * 0.13}px` : 0, color: hot ? markInk : undefined }}>
            {hot ? <span style={{ position: 'absolute', inset: `${size * 0.02}px 0`, background: mark, borderRadius: size * 0.16, transform: `scaleX(${sweep})`, transformOrigin: 'left' }} /> : null}
            <span style={{ position: 'relative' }}>{word}</span>
          </span>
        );
      })}
    </div>
  );
};

export const Note: FC<{ children: ReactNode; delay?: number; ink?: string; size?: number; style?: CSSProperties }> = ({ children, delay = 10, ink = color.lavender, size = 44, style }) => {
  const p = useGo(delay);
  return <div style={{ fontSize: size, fontWeight: 600, lineHeight: 1.36, color: ink, opacity: p, transform: `translateY(${(1 - p) * 26}px)`, ...style }}>{children}</div>;
};

export const At: FC<{ x?: number; y: number; w?: number; children: ReactNode; style?: CSSProperties }> = ({ x = 80, y, w = W - 160, children, style }) => <div style={{ position: 'absolute', left: x, top: y, width: w, ...style }}>{children}</div>;

// ---- HP ------------------------------------------------------------------------------------------

/** Satu layar di HP. `scroll`: [bingkai, geser] dalam piksel layar. `at`: kapan layar ini menggantikan yang sebelumnya. */
export type Screen = { shot: Shot; at?: number; scroll?: [number, number][]; tapAt?: number; tap?: Box; look?: Box; lookAt?: number; nav?: boolean };
type Pose = { x?: number; y: number; w?: number; from?: 'below' | 'left' | 'right' | 'flip' | 'drop'; tilt?: [number, number, number]; delay?: number; settle?: boolean; push?: 'side' | 'up' | 'fade' };

export const scrollAt = (frame: number, keys: [number, number][] | undefined) => {
  if (!keys) return 0;
  if (keys.length === 1) return keys[0][1];
  return interpolate(frame, keys.map(([at]) => at), keys.map(([, y]) => y), { ...clamp, easing: Easing.inOut(Easing.cubic) });
};

export const Phone: FC<Pose & { screens: Screen[] }> = ({ screens, x, y, w = 560, from = 'below', tilt = [0, 0, 0], delay = 0, settle = true, push = 'side' }) => {
  const frame = useCurrentFrame();
  const p = spring({ frame: frame - delay, fps: FPS, config: { damping: 15, stiffness: 90 } });
  const q = 1 - p;
  const scale = w / SCREEN.w;
  const h = SCREEN.h * scale;
  const enter = { below: `translateY(${q * 1300}px) rotateX(${q * 40}deg)`, left: `translateX(${q * -1100}px) rotateY(${q * 60}deg)`, right: `translateX(${q * 1100}px) rotateY(${q * -60}deg)`, flip: `rotateY(${q * 180}deg) scale(${0.5 + p * 0.5})`, drop: `translateY(${q * -1700}px) rotateZ(${q * 24}deg)` }[from];
  // Kemiringan 3D perlahan lurus, supaya isinya tetap mudah dibaca.
  const ease3d = settle ? interpolate(frame, [delay + 14, delay + 50], [1, 0.18], { ...clamp, easing: Easing.inOut(Easing.cubic) }) : 1;
  const sway = Math.sin(frame / 34) * 1.6;
  return (
    <div style={{ position: 'absolute', left: x ?? (W - w) / 2, top: y, width: w, height: h, perspective: 2200, zIndex: 2 }}>
      <div style={{ width: w, height: h, transformStyle: 'preserve-3d', transform: `${enter} rotateX(${tilt[0] * ease3d}deg) rotateY(${tilt[1] * ease3d + sway}deg) rotateZ(${tilt[2] * ease3d}deg)` }}>
        <div style={{ position: 'absolute', inset: -14, borderRadius: 62, background: color.ink, boxShadow: '0 50px 90px rgb(20 4 45 / 45%)' }} />
        <div style={{ position: 'absolute', inset: 0, borderRadius: 48, overflow: 'hidden', background: '#fff', transform: 'translateZ(1px)' }}>
          {screens.map((screen, i) => {
            const at = screen.at ?? 0;
            const until = screens[i + 1]?.at ?? Infinity;
            if (frame < at || frame > until + 14) return null;
            const inn = i === 0 ? 1 : interpolate(frame, [at, at + 11], [0, 1], ease);
            const shift = (screens[i].scroll ? scrollAt(frame, screen.scroll) : 0) * scale;
            const slide = push === 'side' ? `translateX(${(1 - inn) * 100}%)` : push === 'up' ? `translateY(${(1 - inn) * 100}%)` : 'none';
            const box = screen.tap ?? screen.look;
            return (
              <div key={i} style={{ position: 'absolute', inset: 0, background: '#F7F8FC', transform: slide, opacity: push === 'fade' ? inn : 1 }}>
                <div style={{ position: 'absolute', left: 0, top: 0, width: w, transform: `translateY(${-shift}px)` }}>
                  <Img src={staticFile(`shots/sosialisasi/${screen.shot}.png`)} style={{ width: w, display: 'block' }} />
                  {box && frame >= (screen.lookAt ?? at + 12) ? <Ring box={box} from={screen.lookAt ?? at + 12} scale={scale} /> : null}
                  {screen.tap && screen.tapAt ? <Tap box={screen.tap} end={screen.tapAt + 12} scale={scale} /> : null}
                </div>
                {screen.nav ? <Img src={staticFile('shots/sosialisasi/nav.png')} style={{ position: 'absolute', left: 0, bottom: 0, width: w }} /> : null}
              </div>
            );
          })}
        </div>
      </div>
      {screens.map((screen, i) => (screen.tapAt ? <Sfx key={i} name="click" at={screen.tapAt} volume={0.9} /> : null))}
    </div>
  );
};

/** Potongan layar asli yang keluar dari HP: gambar yang sama, diperbesar. */
export const Crop: FC<{ shot: Shot; box: Box; w: number; radius?: number; shadow?: boolean; style?: CSSProperties }> = ({ shot, box, w, radius = 28, shadow = true, style }) => {
  const scale = w / box.w;
  return (
    <div style={{ width: w, height: box.h * scale, borderRadius: radius, overflow: 'hidden', position: 'relative', boxShadow: shadow ? '0 36px 70px rgb(20 4 45 / 38%)' : undefined, background: '#fff', ...style }}>
      <Img src={staticFile(`shots/sosialisasi/${shot}.png`)} style={{ position: 'absolute', width: SCREEN.w * scale, left: -box.x * scale, top: -box.y * scale, maxWidth: 'none' }} />
    </div>
  );
};

/** Kartu yang terbang masuk lalu mengambang. */
export const Fly: FC<{ x: number; y: number; delay?: number; dx?: number; dy?: number; spin?: number; rest?: number; phase?: number; z?: number; children: ReactNode }> = ({ x, y, delay = 0, dx = 0, dy = 500, spin = 20, rest = 0, phase = 0, z = 3, children }) => {
  const p = usePop(delay, 13);
  const bob = useBob(22, 9, phase);
  return <div style={{ position: 'absolute', left: x, top: y, zIndex: z, opacity: Math.min(1, p * 2), transform: `translate(${(1 - p) * dx}px, ${(1 - p) * dy + bob}px) rotate(${(1 - p) * spin + rest}deg) scale(${0.6 + p * 0.4})` }}>{children}</div>;
};

// ---- Hiasan --------------------------------------------------------------------------------------

const PAPER = [color.accent, color.lavender, color.white, '#FFD27A', color.glow];
export const Confetti: FC<{ from?: number; count?: number; y?: number }> = ({ from = 0, count = 70, y = 760 }) => {
  const t = useCurrentFrame() - from;
  if (t < 0) return null;
  return (
    <AbsoluteFill style={{ zIndex: 6, pointerEvents: 'none' }}>
      {Array.from({ length: count }, (_, i) => {
        const angle = (i * 137.5 * Math.PI) / 180;
        const speed = 13 + ((i * 53) % 23);
        const px = W / 2 + Math.cos(angle) * speed * 26 * (1 - Math.exp(-t / 13));
        const py = y + Math.sin(angle) * speed * 22 * (1 - Math.exp(-t / 13)) + t * t * 0.32;
        return <div key={i} style={{ position: 'absolute', left: px, top: py, width: 16 + (i % 3) * 7, height: i % 2 ? 12 : 26, borderRadius: i % 4 ? 4 : 13, background: PAPER[i % PAPER.length], transform: `rotate(${t * (6 + (i % 7)) + i * 40}deg) scaleY(${Math.cos(t / 5 + i)})` }} />;
      })}
    </AbsoluteFill>
  );
};

/** Maskot naik motor melintas; ekor garis kecepatan di belakangnya. */
export const Mascot: FC<{ height: number; x: number; y: number; delay?: number; from?: 'left' | 'right' | 'below'; exitAt?: number }> = ({ height, x, y, delay = 0, from = 'below', exitAt }) => {
  const frame = useCurrentFrame();
  const p = usePop(delay, 14);
  const out = exitAt ? interpolate(frame, [exitAt, exitAt + 16], [0, 1], { ...clamp, easing: Easing.in(Easing.cubic) }) : 0;
  const side = from === 'left' ? -1 : from === 'right' ? 1 : 0;
  const w = (height * 475) / 1100;
  return (
    <div style={{ position: 'absolute', left: x, top: y, width: w, height, zIndex: 4, transform: `translate(${(1 - p) * side * 900 - out * side * 1200}px, ${side ? 0 : (1 - p) * 900}px)` }}>
      <div style={{ position: 'absolute', left: '-6%', right: '-6%', bottom: -height * 0.02, height: height * 0.07, borderRadius: '50%', background: 'rgb(15 5 32 / 45%)' }} />
      <Img src={staticFile('rider.png')} style={{ position: 'absolute', width: w, height, transform: `translateY(${Math.sin(frame / 3) * height * 0.005}px) rotate(${Math.sin(frame / 17) * 1.8 + (1 - p) * side * 10}deg)`, transformOrigin: '50% 100%' }} />
    </div>
  );
};

/** Bilah alamat peramban dengan alamat yang diketik. */
export const AddressBar: FC<{ delay?: number; w?: number; speed?: number; typed?: string }> = ({ delay = 0, w = 860, speed = 3, typed = 'app.caked.id' }) => {
  const frame = useCurrentFrame();
  const p = usePop(delay, 13);
  const count = Math.max(0, Math.min(typed.length, Math.floor((frame - delay - 10) / speed)));
  return (
    <div style={{ width: w, height: 148, borderRadius: 74, background: '#fff', display: 'flex', alignItems: 'center', gap: 30, padding: '0 46px', boxShadow: '0 30px 60px rgb(20 4 45 / 35%)', transform: `scale(${p})` }}>
      <svg width={50} height={50} viewBox="0 0 24 24" fill="none" stroke={color.primary} strokeWidth={2.4} strokeLinecap="round"><rect x={4} y={10} width={16} height={11} rx={3} /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></svg>
      <div style={{ fontSize: 76, fontWeight: 800, color: color.primary, letterSpacing: -1.5 }}>{typed.slice(0, count)}<span style={{ display: 'inline-block', width: 6, height: 74, marginLeft: 6, background: color.accent, verticalAlign: '-12px', opacity: Math.floor(frame / 9) % 2 }} /></div>
      <Sfx name="typing" at={delay + 10} length={typed.length * speed} volume={0.55} />
    </div>
  );
};

export const WaIcon: FC<{ size: number }> = ({ size }) => (
  <svg width={size} height={size} viewBox="0 0 24 24"><circle cx={12} cy={12} r={12} fill="#25D366" /><path fill="#fff" d="M12 5a7 7 0 0 0-6 10.500L5 19l3.600-.9A7 7 0 1 0 12 5zm3.900 9.700c-.2.500-1 .9-1.400.9-.4.100-.9.100-1.400-.1a8.500 8.500 0 0 1-4.300-3.800c-.5-.7-.6-1.300-.6-1.700 0-.6.3-1 .6-1.300.2-.2.400-.2.500-.2h.4c.1 0 .3 0 .4.300l.6 1.400c0 .100.100.200 0 .3l-.5.7c-.1.100-.2.200-.1.400.500.900 1.300 1.600 2.300 2.100.2.100.3.100.4 0l.6-.7c.1-.200.200-.200.400-.1l1.300.6c.2.100.3.200.3.200.100.200.100.500 0 .9z" /></svg>
);

/** Gelembung pesan seperti di WhatsApp (bukan tangkapan layar). */
export const Bubble: FC<{ children: ReactNode; mine?: boolean; w?: number; time?: string }> = ({ children, mine, w = 780, time = '10.24' }) => (
  <div style={{ width: w, background: mine ? '#D9FDD3' : '#fff', borderRadius: 38, [mine ? 'borderTopRightRadius' : 'borderTopLeftRadius']: 8, padding: '34px 40px 26px', fontSize: 42, lineHeight: 1.42, color: '#1F2C33', boxShadow: '0 24px 50px rgb(20 4 45 / 28%)' }}>
    {children}<div style={{ textAlign: 'right', fontSize: 28, color: '#7B8A92', marginTop: 8 }}>{time}</div>
  </div>
);

export const Check: FC<{ size?: number; bg?: string; ink?: string }> = ({ size = 72, bg = color.accent, ink = color.ink }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" style={{ flex: 'none' }}><circle cx={12} cy={12} r={12} fill={bg} /><path d="M6.800 12.400l3.500 3.500 7-7.400" fill="none" stroke={ink} strokeWidth={2.500} strokeLinecap="round" strokeLinejoin="round" /></svg>
);

/** Foto besar yang bergerak pelan, dengan lapisan ungu supaya tulisan terbaca. */
export const Photo: FC<{ src: string; zoom?: [number, number]; shade?: string; position?: string }> = ({ src, zoom = [1.05, 1.25], shade = 'linear-gradient(180deg, rgb(42 15 79 / 82%) 0%, rgb(42 15 79 / 30%) 45%, rgb(42 15 79 / 88%) 100%)', position = '50% 50%' }) => {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill style={{ overflow: 'hidden', background: color.deep }}>
      <Img src={staticFile('foto/' + src)} style={{ width: W, height: H, objectFit: 'cover', objectPosition: position, transform: `scale(${interpolate(frame, [0, 180], zoom, { extrapolateRight: 'extend' })})` }} />
      <AbsoluteFill style={{ background: shade }} />
    </AbsoluteFill>
  );
};

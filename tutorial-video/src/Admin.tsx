import type { FC } from 'react';
import { AbsoluteFill, Easing, Img, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { type Box, Ring, Rise, Sfx, type StepProps, Tap, Timeline, type Video, clamp, cueOf } from './Tutorial';
import { color } from './theme';

const PAPER = '#F1EAFB';
const MUTED = '#5B5370';
type Point = [number, number];

export const Typed: FC<{ text: string }> = ({ text }) => {
  const typed = Math.max(0, Math.floor((useCurrentFrame() - 6) / 2));
  return <>{text.slice(0, typed)}<span style={{ opacity: 0 }}>{text.slice(typed)}</span><Sfx name="typing" at={6} length={text.length * 2} volume={0.5} /></>;
};
export const StepSounds: FC<StepProps> = ({ scene, end }) => <>{scene.tap ? <Sfx name="click" at={end - 12} volume={0.9} /> : null}{scene.done ? <Sfx name="done" at={4} volume={0.45} /> : null}</>;
const Bars: FC<{ index: number; total: number; on: string; off: string }> = ({ index, total, on, off }) => (
  <div style={{ display: 'flex', gap: 10 }}>{Array.from({ length: total }, (_, i) => <div key={i} style={{ flex: 1, height: 10, borderRadius: 5, background: i <= index ? on : off }} />)}</div>
);

/* ---------- Desktop: Peta Operasional ---------- */

const Streets: FC = () => {
  const [w, h] = [960, 540];
  return (
    <g stroke="#4A2585" fill="none" strokeLinecap="round">
      <path strokeWidth={20} d={`M-20 ${h * 0.72}C${w * 0.3} ${h * 0.6} ${w * 0.45} ${h * 0.95} ${w + 20} ${h * 0.62}M${w * 0.12} -20C${w * 0.2} ${h * 0.4} ${w * 0.05} ${h * 0.7} ${w * 0.22} ${h + 20}M${w * 0.78} -20C${w * 0.7} ${h * 0.4} ${w * 0.92} ${h * 0.6} ${w * 0.8} ${h + 20}`} />
      <g strokeWidth={8}>
        {Array.from({ length: 7 }, (_, i) => <path key={i} d={`M-20 ${h * (0.05 + i * 0.15)}C${w * 0.4} ${h * (0.02 + i * 0.16)} ${w * 0.6} ${h * (0.12 + i * 0.15)} ${w + 20} ${h * i * 0.16}`} />)}
        {Array.from({ length: 6 }, (_, i) => <path key={i} d={`M${w * (0.02 + i * 0.19)} -20C${w * (0.08 + i * 0.19)} ${h * 0.35} ${w * (-0.02 + i * 0.19)} ${h * 0.7} ${w * (0.05 + i * 0.19)} ${h + 20}`} />)}
      </g>
    </g>
  );
};
const Pin: FC<{ at: Point; fill: string; size: number }> = ({ at: [x, y], fill, size }) => (
  <g transform={`translate(${x} ${y}) scale(${size})`}><path d="M0 0C-6-14-20-20-20-36a20 20 0 0 1 40 0C20-20 6-14 0 0z" fill={fill} /><circle cy={-36} r={8} fill="#fff" /></g>
);
/** Titik pada kurva Bezier, t 0..1. */
const along = ([a, b, c, d]: Point[], t: number): Point => [0, 1].map((k) => (1 - t) ** 3 * a[k] + 3 * (1 - t) ** 2 * t * b[k] + 3 * (1 - t) * t * t * c[k] + t ** 3 * d[k]) as Point;
/** Rute oranye putus-putus yang mengalir, dengan maskot di posisi `t`. */
const Route: FC<{ curve: Point[]; t: number; size: number }> = ({ curve, t, size }) => {
  const frame = useCurrentFrame();
  const [a, b, c, d] = curve;
  const [x, y] = along(curve, t);
  return (
    <>
      <svg viewBox="0 0 960 540" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}>
        <path d={`M${a}C${b} ${c} ${d}`} fill="none" stroke={color.accent} strokeWidth={7} strokeDasharray="18 13" strokeDashoffset={-frame * 0.5} strokeLinecap="round" />
        <Pin at={a} fill={color.lavender} size={size > 150 ? 1.5 : size / 90} />
        <Pin at={d} fill={color.accent} size={size > 150 ? 2.1 : size / 74} />
      </svg>
      <Img src={staticFile('mark.png')} style={{ position: 'absolute', left: x * 2 - size / 2, top: y * 2 - size / 2 + Math.sin(frame / 12) * 4, width: size, height: size, boxSizing: 'border-box', borderRadius: '50%', border: `${size / 18}px solid #fff`, boxShadow: '0 16px 40px rgb(10 2 28 / 55%)' }} />
    </>
  );
};
const CityMap: FC<{ edge: [number, number]; opacity: number }> = ({ edge: [top, bottom], opacity }) => (
  <svg viewBox="0 0 960 540" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}>
    <Streets /><path d={`M0 0H${top}L${bottom} 540H0z`} fill={color.deep} opacity={opacity} />
  </svg>
);

const HERO: Point[] = [[560, 484], [640, 380], [640, 260], [860, 152]];
const DesktopIntro: FC<{ video: Video }> = ({ video }) => {
  const { fps, durationInFrames } = useVideoConfig();
  const frame = useCurrentFrame();
  const pop = spring({ frame, fps, config: { damping: 16 }, from: 0.94, to: 1 });
  return (
    <AbsoluteFill>
      <CityMap edge={[530, 460]} opacity={0.9} />
      <Route curve={HERO} t={interpolate(frame, [0, Math.min(150, durationInFrames - 20)], [0.12, 0.62], { ...clamp, easing: Easing.inOut(Easing.cubic) })} size={250} />
      <div style={{ position: 'absolute', left: 104, top: 0, bottom: 0, width: 800, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
        <Img src={staticFile('logo-inverse.png')} style={{ width: 360, marginBottom: 60, transform: `scale(${pop})`, transformOrigin: 'left' }} />
        <div style={{ fontSize: 108, fontWeight: 800, lineHeight: 1.08, letterSpacing: -2 }}><Typed text={video.title} /></div>
        <Rise delay={12}><div style={{ fontSize: 42, lineHeight: 1.4, color: color.lavender, marginTop: 32, maxWidth: 720 }}>{video.subtitle}</div></Rise>
      </div>
    </AbsoluteFill>
  );
};

const VIEW = { w: 1280, h: 760 };
const WIN = { left: 604, top: 124, w: 1240, bar: 60, frame: 6 };
/** Kamera mendekat ke bagian yang dibahas, tanpa pernah keluar dari tepi layar aplikasi. */
const cameraOf = (box: Box | undefined): { zoom: number; x: number; y: number } => {
  if (!box) return { zoom: 1, x: 0, y: 0 };
  const zoom = Math.max(1, Math.min(1.7, (VIEW.w * 0.78) / box.w, (VIEW.h * 0.78) / box.h));
  const edge = (center: number, size: number) => Math.min(Math.max(center - size / zoom / 2, 0), size - size / zoom);
  return { zoom, x: edge(box.x + box.w / 2, VIEW.w), y: edge(box.y + box.h / 2, VIEW.h) };
};
const TRIP: Point[] = [[46, 500], [96, 440], [160, 530], [232, 424]];

const DesktopStep: FC<StepProps> = (props) => {
  const { scene, index, total, end } = props;
  const frame = useCurrentFrame();
  const box = scene.tap ?? scene.look;
  const camera = cameraOf(box);
  const p = interpolate(frame, [10, 36], [0, 1], { ...clamp, easing: Easing.inOut(Easing.cubic) });
  const zoom = 1 + (camera.zoom - 1) * p;
  const scale = WIN.w / VIEW.w;
  const step = (i: number) => 0.08 + (0.84 * i) / Math.max(1, total - 1);
  return (
    <AbsoluteFill>
      <StepSounds {...props} />
      <Route curve={TRIP} t={interpolate(frame, [0, 24], [index ? step(index - 1) : 0.02, step(index)], { ...clamp, easing: Easing.inOut(Easing.cubic) })} size={104} />
      <div style={{ position: 'absolute', left: 80, top: 124, width: 460 }}>
        <Bars index={index} total={total} on={color.accent} off="rgb(255 255 255 / 24%)" />
        <Rise><div style={{ fontSize: 60, fontWeight: 800, letterSpacing: -1, lineHeight: 1.12, marginTop: 44 }}>{scene.title}</div></Rise>
        <Rise delay={5}><div style={{ fontSize: 38, fontWeight: 600, lineHeight: 1.42, color: color.lavender, marginTop: 28, width: 440 }}>{scene.caption}</div></Rise>
      </div>
      <div style={{ position: 'absolute', left: WIN.left, top: WIN.top, width: WIN.w, border: `${WIN.frame}px solid #fff`, borderRadius: 26, overflow: 'hidden', background: '#fff', boxShadow: '0 36px 80px rgb(10 2 28 / 55%)' }}>
        <div style={{ height: WIN.bar, background: '#E6E0EF', display: 'flex', alignItems: 'center', gap: 12, paddingLeft: 24 }}>
          {[color.accent, color.lavender, color.primary].map((fill) => <div key={fill} style={{ width: 18, height: 18, borderRadius: 9, background: fill }} />)}
          <div style={{ marginLeft: 20, padding: '6px 24px', borderRadius: 18, background: '#fff', color: MUTED, fontSize: 21, fontWeight: 600 }}>admin.caked.id</div>
        </div>
        <div style={{ position: 'relative', height: VIEW.h * scale, overflow: 'hidden' }}>
          <div style={{ position: 'absolute', left: 0, top: 0, width: WIN.w, transformOrigin: '0 0', transform: `scale(${zoom}) translate(${-camera.x * scale * p}px, ${-camera.y * scale * p}px)` }}>
            <Img src={staticFile(`shots/${scene.shot}.png`)} style={{ width: WIN.w, display: 'block' }} />
            {box ? <Ring box={box} from={26} scale={scale} zoom={zoom} radius={18} /> : null}
            {scene.tap ? <Tap box={scene.tap} end={end} scale={scale} zoom={zoom} /> : null}
          </div>
        </div>
      </div>
    </AbsoluteFill>
  );
};

const DesktopOutro: FC<{ video: Video }> = ({ video }) => (
  <AbsoluteFill>
    <CityMap edge={[640, 570]} opacity={0.9} />
    <Route curve={[[650, 470], [720, 380], [760, 280], [880, 150]]} t={interpolate(useCurrentFrame(), [0, cueOf(video, video.recap.length)], [0.1, 0.9], clamp)} size={210} />
    <div style={{ position: 'absolute', left: 104, top: 0, bottom: 0, width: 1040, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
      <div style={{ fontSize: 88, fontWeight: 800, letterSpacing: -2, marginBottom: 48 }}>Ingat, ya</div>
      {video.recap.map((line, i) => (
        <Rise key={line} delay={cueOf(video, i)}>
          <div style={{ display: 'flex', gap: 30, alignItems: 'center', marginBottom: 34 }}>
            <div style={{ flex: 'none', width: 68, height: 68, borderRadius: 34, background: color.accent, color: color.ink, fontSize: 36, fontWeight: 800, display: 'grid', placeItems: 'center' }}>{i + 1}</div>
            <div style={{ fontSize: 46, lineHeight: 1.3, fontWeight: 600 }}>{line}</div>
          </div>
        </Rise>
      ))}
      <Rise delay={cueOf(video, video.recap.length)}>
        <div style={{ marginTop: 26, fontSize: 36, lineHeight: 1.45, color: color.lavender, maxWidth: 860 }}>{video.closing}</div>
        <Img src={staticFile('logo-inverse.png')} style={{ width: 290, marginTop: 44 }} />
      </Rise>
    </div>
  </AbsoluteFill>
);

export const AdminDesktop: FC<{ video: Video }> = ({ video }) => (
  <Timeline video={video} style={{ background: color.deep, color: color.white }} Intro={DesktopIntro} Step={DesktopStep} Outro={DesktopOutro} backdrop={<CityMap edge={[306, 256]} opacity={0.85} />} />
);

/* ---------- HP: Kartu Tugas ---------- */

export const Flower: FC<{ x: number; y: number; size: number; fill: string; opacity: number }> = ({ x, y, size, fill, opacity }) => (
  <g transform={`translate(${x} ${y}) scale(${size}) rotate(${useCurrentFrame() * 0.12})`} fill={fill} opacity={opacity}>
    {[0, 90, 180, 270].map((a) => <ellipse key={a} cy={-18} rx={9} ry={17} transform={`rotate(${a})`} />)}
    <g opacity={0.6}>{[45, 135, 225, 315].map((a) => <ellipse key={a} cy={-14} rx={6} ry={11} transform={`rotate(${a})`} />)}</g>
    <circle r={4} />
  </g>
);
const Desk: FC<{ from: number }> = ({ from }) => (
  <svg viewBox="0 0 540 960" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}>
    <path d={`M0 ${from}H540V960H0z`} fill={color.lavender} />
    <Flower x={488} y={64} size={2.2} fill={color.primary} opacity={0.1} /><Flower x={42} y={from - 70} size={1.9} fill={color.primary} opacity={0.12} />
    <Flower x={502} y={from + 190} size={1.8} fill="#fff" opacity={0.6} /><Flower x={48} y={910} size={2.4} fill="#fff" opacity={0.6} />
  </svg>
);
const CARDS = [{ x: 96, turn: -4, bg: color.accent, ink: color.deep }, { x: 172, turn: 3, bg: '#fff', ink: color.deep }, { x: 104, turn: -2, bg: color.primary, ink: '#fff' }];
/** Kartu tugas miring yang jatuh ke meja satu per satu. */
const Card: FC<{ index: number; top: number; delay: number; children: string }> = ({ index, top, delay, children }) => {
  const { fps } = useVideoConfig();
  const p = spring({ frame: useCurrentFrame() - delay, fps, config: { damping: 14 } });
  const { x, turn, bg, ink } = CARDS[index % 3];
  return (
    <div style={{ position: 'absolute', left: x, top, width: 800, minHeight: 210, boxSizing: 'border-box', padding: '34px 44px', borderRadius: 36, background: bg, color: ink, display: 'flex', alignItems: 'center', gap: 32, opacity: Math.min(1, p * 2), transform: `translateY(${(1 - p) * -160}px) rotate(${turn + (1 - p) * 8}deg)`, boxShadow: '0 20px 48px rgb(42 15 79 / 20%)' }}>
      <div style={{ flex: 'none', width: 76, height: 76, borderRadius: 24, background: bg === '#fff' ? color.primary : '#fff', color: bg === '#fff' ? '#fff' : color.primary, fontSize: 40, fontWeight: 800, display: 'grid', placeItems: 'center' }}>{index + 1}</div>
      <div style={{ fontSize: 46, fontWeight: 800, lineHeight: 1.25 }}>{children}</div>
    </div>
  );
};
const Mark: FC<{ size: number; left: number; top: number }> = ({ size, left, top }) => (
  <Img src={staticFile('mark.png')} style={{ position: 'absolute', left, top: top + Math.sin(useCurrentFrame() / 14) * 6, width: size, borderRadius: size / 4, boxShadow: '0 0 0 10px #fff, 0 20px 40px rgb(42 15 79 / 25%)' }} />
);

const PhoneIntro: FC<{ video: Video }> = ({ video }) => (
  <AbsoluteFill>
    <Desk from={500} />
    <div style={{ position: 'absolute', left: 88, top: 108, width: 904 }}>
      <Img src={staticFile('logo-color.png')} style={{ width: 380, marginBottom: 56 }} />
      <div style={{ fontSize: 104, fontWeight: 800, lineHeight: 1.08, letterSpacing: -2, color: color.primary }}><Typed text={video.title} /></div>
      <Rise delay={12}><div style={{ fontSize: 44, fontWeight: 600, lineHeight: 1.4, color: MUTED, marginTop: 30, maxWidth: 820 }}>{video.subtitle}</div></Rise>
    </div>
    {video.scenes.slice(0, 3).map(({ title }, i) => <Card key={title} index={i} top={1040 + i * 232} delay={24 + i * 16}>{title}</Card>)}
    <Mark size={208} left={790} top={1640} />
  </AbsoluteFill>
);

const PHONE = { w: 604, left: 224, top: 252 };
const PhoneStep: FC<StepProps> = (props) => {
  const { scene, index, total, end } = props;
  const box = scene.tap ?? scene.look;
  const scale = PHONE.w / 390;
  return (
    <AbsoluteFill>
      <StepSounds {...props} />
      <div style={{ position: 'absolute', top: 84, left: 88, right: 88 }}>
        <Bars index={index} total={total} on={color.primary} off="#D9CBF1" />
        <Rise><div style={{ fontSize: 66, fontWeight: 800, letterSpacing: -1, lineHeight: 1.15, color: color.primary, marginTop: 30 }}>{scene.title}</div></Rise>
      </div>
      <div style={{ position: 'absolute', left: PHONE.left, top: PHONE.top, width: PHONE.w + 28, height: 720 * scale + 28, borderRadius: 60, background: color.deep, boxShadow: '0 30px 70px rgb(42 15 79 / 35%)' }}>
        <div style={{ position: 'absolute', inset: 14, borderRadius: 46, overflow: 'hidden', background: '#fff' }}>
          <Img src={staticFile(`shots/${scene.shot}.png`)} style={{ width: PHONE.w, display: 'block' }} />
          {box ? <Ring box={box} from={14} scale={scale} /> : null}
          {scene.tap ? <Tap box={scene.tap} end={end} scale={scale} /> : null}
        </div>
      </div>
      <div style={{ position: 'absolute', left: 64, right: 64, top: 1470, height: 370, display: 'flex', alignItems: 'center' }}>
        <div style={{ position: 'relative', width: '100%' }}>
          <Rise delay={5}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 38, background: '#fff', color: color.deep, borderRadius: 40, padding: '38px 44px', transform: `rotate(${index % 2 ? 0.8 : -0.8}deg)`, boxShadow: '0 20px 48px rgb(42 15 79 / 20%)' }}>
              <Img src={staticFile('mark.png')} style={{ flex: 'none', width: 170, borderRadius: 42 }} />
              <div style={{ fontSize: 42, fontWeight: 600, lineHeight: 1.4 }}>{scene.caption}</div>
            </div>
          </Rise>
        </div>
      </div>
    </AbsoluteFill>
  );
};

const PhoneOutro: FC<{ video: Video }> = ({ video }) => (
  <AbsoluteFill>
    <Desk from={330} />
    <div style={{ position: 'absolute', left: 88, top: 150, fontSize: 104, fontWeight: 800, letterSpacing: -2, color: color.primary }}>Ingat, ya</div>
    <Mark size={230} left={740} top={110} />
    {video.recap.map((line, i) => <Card key={line} index={i} top={450 + i * 270} delay={cueOf(video, i)}>{line}</Card>)}
    <div style={{ position: 'absolute', left: 88, right: 88, top: 1330 }}>
      <Rise delay={cueOf(video, video.recap.length)}>
        <div style={{ fontSize: 46, fontWeight: 600, lineHeight: 1.45, color: color.deep }}>{video.closing}</div>
        <Img src={staticFile('logo-color.png')} style={{ width: 380, marginTop: 60 }} />
      </Rise>
    </div>
  </AbsoluteFill>
);

export const AdminPhone: FC<{ video: Video }> = ({ video }) => (
  <Timeline video={video} style={{ background: PAPER, color: color.deep }} Intro={PhoneIntro} Step={PhoneStep} Outro={PhoneOutro} backdrop={<Desk from={420} />} />
);

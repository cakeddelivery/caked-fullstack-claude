import type { FC, ReactNode } from 'react';
import { AbsoluteFill, Img, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { Flower, StepSounds, Typed } from './Admin';
import { Ring, Rise, type StepProps, Tap, Timeline, type Video, clamp, cueOf } from './Tutorial';
import { color } from './theme';

/* ---------- Merchant: Foto dan Nota ---------- */

const CREAM = '#F9F2CD';
const MUTED = '#5B5370';
const DASH = '4px dashed #CFC6DE';

/** Foto etalase yang bergeser pelan supaya tidak terasa diam. */
const Stall: FC<{ height: number; shade: number }> = ({ height, shade }) => {
  const frame = useCurrentFrame();
  return (
    <div style={{ position: 'absolute', left: 0, top: 0, width: 1080, height, overflow: 'hidden' }}>
      <Img src={staticFile('etalase.jpg')} style={{ position: 'absolute', left: -380, top: 0, width: 2000, height: Math.max(height, 1334), objectFit: 'cover', transform: `translateX(${interpolate(frame, [0, 900], [0, -90], clamp)}px) scale(1.03)`, transformOrigin: '50% 0' }} />
      <div style={{ position: 'absolute', inset: 0, background: color.deep, opacity: shade }} />
    </div>
  );
};
const Petals: FC<{ at: [number, number, number][] }> = ({ at }) => (
  <svg viewBox="0 0 540 960" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}>{at.map(([x, y, size]) => <Flower key={y} x={x} y={y} size={size} fill={color.accent} opacity={0.5} />)}</svg>
);
/** Kertas nota dengan tepi bawah bergerigi. */
const Receipt: FC<{ left?: number; top: number; width?: number; height: number; children: ReactNode }> = ({ left = 72, top, width = 936, height, children }) => {
  const teeth = Math.round(width / 36);
  const edge = Array.from({ length: teeth * 2 + 1 }, (_, i) => `L${width - (i * width) / (teeth * 2)} ${height - (i % 2 ? 0 : 20)}`).join('');
  return (
    <div style={{ position: 'absolute', left, top, width, height, color: color.ink, filter: 'drop-shadow(0 16px 36px rgb(42 15 79 / 24%))' }}>
      <svg viewBox={`0 0 ${width} ${height}`} style={{ position: 'absolute', inset: 0, width, height }}><path d={`M0 0H${width}${edge}z`} fill="#fff" /></svg>
      <div style={{ position: 'relative', height: '100%', boxSizing: 'border-box', padding: '44px 56px' }}>{children}</div>
    </div>
  );
};
const usePrint = (distance: number): number => { const { fps } = useVideoConfig(); return (1 - spring({ frame: useCurrentFrame(), fps, config: { damping: 18 } })) * distance; };

const Intro: FC<{ video: Video }> = ({ video }) => (
  <AbsoluteFill style={{ background: color.deep }}>
    <Stall height={1334} shade={0.18} />
    <div style={{ position: 'absolute', left: 0, top: 900, width: 1080, height: 440, background: `linear-gradient(transparent, ${color.deep})` }} />
    <div style={{ position: 'absolute', inset: 0, transform: `translateY(${usePrint(500)}px)` }}>
      <Receipt top={960} height={800}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', height: 116 }}>
          <Img src={staticFile('logo-color.png')} style={{ width: 300 }} />
          <div style={{ fontSize: 34, fontWeight: 600, color: MUTED }}>Tutorial Merchant</div>
        </div>
        <div style={{ borderTop: DASH, margin: '28px 0 36px' }} />
        <div style={{ fontSize: 92, fontWeight: 800, lineHeight: 1.08, letterSpacing: -2 }}><Typed text={video.title} /></div>
        <div style={{ borderTop: DASH, margin: '40px 0 34px' }} />
        <Rise delay={12}><div style={{ fontSize: 44, fontWeight: 600, lineHeight: 1.4, color: MUTED }}>{video.subtitle}</div></Rise>
      </Receipt>
    </div>
  </AbsoluteFill>
);

const PHONE = { w: 584, left: 234, top: 226 };
const Step: FC<StepProps> = (props) => {
  const { scene, index, total, end } = props;
  const box = scene.tap ?? scene.look;
  const scale = PHONE.w / 390;
  return (
    <AbsoluteFill>
      <StepSounds {...props} />
      <Rise><div style={{ position: 'absolute', left: 88, top: 88, width: 904, fontSize: 68, fontWeight: 800, letterSpacing: -1, lineHeight: 1.15, color: '#fff', textAlign: 'center' }}>{scene.title}</div></Rise>
      <div style={{ position: 'absolute', left: PHONE.left, top: PHONE.top, width: PHONE.w + 28, height: 720 * scale + 28, borderRadius: 60, background: color.ink, boxShadow: '0 36px 80px rgb(20 4 45 / 35%)' }}>
        <div style={{ position: 'absolute', inset: 14, borderRadius: 46, overflow: 'hidden', background: '#fff' }}>
          <Img src={staticFile(`shots/${scene.shot}.png`)} style={{ width: PHONE.w, display: 'block' }} />
          {box ? <Ring box={box} from={14} scale={scale} /> : null}
          {scene.tap ? <Tap box={scene.tap} end={end} scale={scale} /> : null}
        </div>
      </div>
      <div style={{ position: 'absolute', inset: 0, transform: `translateY(${usePrint(120)}px)` }}>
        <Receipt top={1412} height={430}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 28, fontSize: 34, fontWeight: 600, color: MUTED }}>
            <span>Langkah {index + 1} dari {total}</span>
            <div style={{ flex: 1, height: 12, borderRadius: 6, background: '#EAE3F3' }}><div style={{ width: `${((index + 1) / total) * 100}%`, height: 12, borderRadius: 6, background: color.accent }} /></div>
          </div>
          <div style={{ borderTop: DASH, margin: '28px 0 30px' }} />
          <Rise delay={5}><div style={{ fontSize: 43, fontWeight: 600, lineHeight: 1.4 }}>{scene.caption}</div></Rise>
        </Receipt>
      </div>
    </AbsoluteFill>
  );
};

const Outro: FC<{ video: Video }> = ({ video }) => (
  <AbsoluteFill style={{ background: color.deep }}>
    <Stall height={1334} shade={0.55} />
    <div style={{ position: 'absolute', left: 0, top: 900, width: 1080, height: 440, background: `linear-gradient(transparent, ${color.deep})` }} />
    <div style={{ position: 'absolute', inset: 0, transform: `translateY(${usePrint(500)}px)` }}>
      <Receipt top={280} height={1290}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ fontSize: 100, fontWeight: 800, letterSpacing: -2 }}>Ingat, ya</div>
          <Img src={staticFile('mark.png')} style={{ width: 170, borderRadius: 42 }} />
        </div>
        <div style={{ borderTop: DASH, margin: '36px 0 14px' }} />
        {video.recap.map((line, i) => (
          <Rise key={line} delay={cueOf(video, i)}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 34, minHeight: 176, borderBottom: DASH }}>
              <div style={{ flex: 'none', width: 80, height: 80, borderRadius: 40, background: color.accent, fontSize: 40, fontWeight: 800, display: 'grid', placeItems: 'center' }}>{i + 1}</div>
              <div style={{ fontSize: 48, fontWeight: 700, lineHeight: 1.3 }}>{line}</div>
            </div>
          </Rise>
        ))}
        <Rise delay={cueOf(video, video.recap.length)}>
          <div style={{ marginTop: 54, fontSize: 43, fontWeight: 600, lineHeight: 1.45, color: MUTED }}>{video.closing}</div>
          <Img src={staticFile('logo-color.png')} style={{ width: 360, marginTop: 56 }} />
        </Rise>
      </Receipt>
    </div>
  </AbsoluteFill>
);

const Backdrop: FC = () => <><Stall height={840} shade={0.62} /><Petals at={[[48, 560, 1.8], [500, 660, 1.4]]} /></>;

export const Merchant: FC<{ video: Video }> = ({ video }) => (
  <Timeline video={video} style={{ background: CREAM, color: color.ink }} Intro={Intro} Step={Step} Outro={Outro} backdrop={<Backdrop />} />
);

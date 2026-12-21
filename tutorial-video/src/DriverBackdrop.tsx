import type { FC } from 'react';
import { AbsoluteFill, Easing, Img, interpolate, staticFile, useCurrentFrame } from 'remotion';
import { color } from './theme';

const spokes = Array.from({ length: 12 }, (_, i) => i * 30);
const TREES = [[8, 1.1], [160, 0.8], [372, 0.75], [470, 1.05], [530, 1.3]];

/** Kembang empat kelopak, sama dengan motif di aplikasi (--mp-flower-light). */
const Flower: FC<{ x: number; y: number; size: number; opacity: number }> = ({ x, y, size, opacity }) => (
  <g transform={`translate(${x} ${y}) scale(${size})`} fill="#fff" opacity={opacity}>
    {[0, 90, 180, 270].map((a) => <ellipse key={a} cy={-18} rx={9} ry={17} transform={`rotate(${a})`} />)}
    <g opacity={0.6}>{[45, 135, 225, 315].map((a) => <ellipse key={a} cy={-14} rx={6} ry={11} transform={`rotate(${a})`} />)}</g>
    <circle r={4} />
  </g>
);

const City: FC = () => {
  const frame = useCurrentFrame();
  const turn = frame * 0.25;
  return (
    <>
      <g fill={color.city}>
        <path d="M40 0V-190h6l5-26 5 26h6V0zM36 -140h30v8h-30zM112 0V-150h5l5-22 5 22h5V0zM66 0v-46c0-34 23-40 23-62 0 22 25 28 25 62v46z" />
      </g>
      <g stroke={color.city} strokeWidth={5} fill="none">
        <path d="M402 -118L360 0M402 -118L444 0" />
        <g transform={`translate(402 -118) rotate(${turn})`}>
          <circle r={78} />
          {spokes.map((a) => <g key={a} transform={`rotate(${a})`}><path d="M0 0V-78" /><circle cy={-78} r={8} fill={color.city} /></g>)}
        </g>
      </g>
      <g fill={color.deep}>
        <path d="M196 0v-92h-8v-14h12l6-20h20l4 20h80l4-20h20l6 20h12v14h-8v92h-34v-52c0-10-8-16-20-16h-40c-12 0-20 6-20 16v52zM250 -126l20-22 20 22z" />
        {TREES.map(([x, s]) => <g key={x} transform={`translate(${x} 0) scale(${s})`}><path d="M-4 0v-34h8v34z" /><circle cy={-46} r={22} /><circle cx={-16} cy={-34} r={15} /><circle cx={17} cy={-35} r={16} /></g>)}
      </g>
    </>
  );
};

/** Garis tengah jalan bergerak mendekat dengan perspektif, supaya motornya terasa melaju. */
const Road: FC<{ height: number }> = ({ height }) => {
  const frame = useCurrentFrame();
  const depth = (t: number) => height * t * t;
  return (
    <>
      <path d={`M0 0H540V${height}H0z`} fill={color.curb} />
      <path d={`M205 0h130L620 ${height}H-80z`} fill={color.road} />
      {Array.from({ length: 6 }, (_, i) => {
        const t = (i + (frame / 26) % 1) / 5;
        const [a, b] = [depth(t), depth(t + 0.1)];
        const half = (y: number) => 1.5 + (y / height) * 11;
        return <path key={i} d={`M${270 - half(a)} ${a}h${half(a) * 2}L${270 + half(b)} ${b}h${-half(b) * 2}z`} fill={color.accent} />;
      })}
    </>
  );
};

/** Jalan malam Lamongan: masjid, bianglala, gapura, pohon. `horizon` = letak garis jalan (px, dari atas). */
export const Backdrop: FC<{ horizon: number }> = ({ horizon }) => {
  const y = horizon / 2;
  return (
    <AbsoluteFill>
      <svg viewBox="0 0 540 960" width={1080} height={1920}>
        <circle cx={270} cy={y - 40} r={330} fill={color.glow} />
        <Flower x={476} y={110} size={2.6} opacity={0.1} />
        <Flower x={36} y={430} size={1.7} opacity={0.08} />
        <g transform={`translate(0 ${y})`}><City /><Road height={960 - y} /></g>
      </svg>
    </AbsoluteFill>
  );
};

export const Rider: FC<{ height: number; left: number; top: number; from: number }> = ({ height, left, top, from }) => {
  const frame = useCurrentFrame() - from;
  const enter = interpolate(frame, [0, 22], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.bezier(0.2, 0.8, 0.2, 1) });
  const bob = Math.sin(frame / 3.2) * height * 0.004;
  const sway = Math.sin(frame / 19) * 1.4;
  const width = (height * 475) / 1100;
  return (
    <div style={{ position: 'absolute', left, top, width, height, opacity: Math.min(1, enter * 3), transform: `scale(${0.72 + enter * 0.28})`, transformOrigin: '50% 100%' }}>
      <div style={{ position: 'absolute', left: '-6%', right: '-6%', bottom: -height * 0.02, height: height * 0.07, borderRadius: '50%', background: 'rgb(15 5 32 / 55%)' }} />
      <Img src={staticFile('rider.png')} style={{ position: 'absolute', width, height, transform: `translateY(${bob}px) rotate(${sway}deg)`, transformOrigin: '50% 100%' }} />
    </div>
  );
};

import type { CSSProperties, FC, ReactNode } from 'react';
import { AbsoluteFill, Easing, Img, interpolate, staticFile, useCurrentFrame } from 'remotion';
import { color } from '../theme';
import { clamp, ease } from '../Tutorial';
import { AddressBar, At, Mascot, Note, Title, W, WaIcon, useBob, usePop } from './kit';
import { Pop } from './engine';

export const Icon: FC<{ id: 'food' | 'shop' | 'bike' | 'send' | 'car' | 'random' | 'tunai'; size: number; style?: CSSProperties }> = ({ id, size, style }) => <Img src={staticFile(`shots/sosialisasi/ikon-${id}.png`)} style={{ width: size, display: 'block', filter: 'drop-shadow(0 24px 34px rgb(20 4 45 / 35%))', ...style }} />;

export const Star: FC<{ size: number; on?: boolean; at?: number }> = ({ size, on = true, at = 0 }) => {
  const p = usePop(at, 8);
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" style={{ flex: 'none', overflow: 'visible' }}>
      <path d="M12 2.300l3 6.200 6.800.9-5 4.700 1.300 6.800L12 17.600 5.900 20.900l1.300-6.800-5-4.700 6.800-.9z" fill="none" stroke={color.lavender} strokeWidth={1.300} strokeLinejoin="round" />
      {on ? <path d="M12 2.300l3 6.200 6.800.9-5 4.700 1.300 6.800L12 17.600 5.900 20.900l1.300-6.800-5-4.700 6.800-.9z" fill={color.accent} stroke={color.accent} strokeWidth={1.300} strokeLinejoin="round" style={{ transformOrigin: '12px 12px', transform: `scale(${p}) rotate(${(1 - p) * -90}deg)` }} /> : null}
    </svg>
  );
};

/** Label kecil berbentuk pil. */
export const Chip: FC<{ children: ReactNode; at?: number; bg?: string; ink?: string; size?: number; tilt?: number }> = ({ children, at = 0, bg = color.accent, ink = color.ink, size = 46, tilt = 0 }) => {
  const p = usePop(at, 10);
  return <div style={{ display: 'inline-flex', alignItems: 'center', gap: 18, background: bg, color: ink, fontSize: size, fontWeight: 800, borderRadius: size * 1.2, padding: `${size * 0.42}px ${size * 0.8}px`, transform: `scale(${p}) rotate(${tilt}deg)`, boxShadow: '0 20px 40px rgb(20 4 45 / 28%)', whiteSpace: 'nowrap' }}>{children}</div>;
};

export const Card: FC<{ children: ReactNode; style?: CSSProperties }> = ({ children, style }) => <div style={{ background: '#fff', color: color.ink, borderRadius: 40, padding: '36px 44px', boxShadow: '0 34px 70px rgb(20 4 45 / 32%)', ...style }}>{children}</div>;

/** Angka atau kata raksasa di belakang isi. */
export const Giant: FC<{ children: ReactNode; size: number; x: number; y: number; at?: number; ink?: string }> = ({ children, size, x, y, at = 0, ink = color.accent }) => {
  const p = usePop(at, 12);
  const drift = useBob(40, 14);
  return <div style={{ position: 'absolute', left: x, top: y, fontSize: size, fontWeight: 800, lineHeight: 0.8, letterSpacing: -size * 0.05, color: ink, transform: `translateY(${(1 - p) * 500 + drift}px) rotate(${(1 - p) * 14}deg)`, opacity: Math.min(1, p * 2) }}>{children}</div>;
};

/** Garis yang menggambar dirinya sendiri. */
export const Draw: FC<{ d: string; from: number; to: number; stroke?: string; width?: number; dash?: boolean }> = ({ d, from, to, stroke = color.accent, width = 14 }) => {
  const p = interpolate(useCurrentFrame(), [from, to], [0, 1], { ...clamp, easing: Easing.inOut(Easing.cubic) });
  return <path d={d} pathLength={1} fill="none" stroke={stroke} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={`${p} 1.01`} opacity={p > 0 ? 1 : 0} />;
};
export const Sheet: FC<{ children: ReactNode; z?: number }> = ({ children, z = 3 }) => <svg width={1080} height={1920} style={{ position: 'absolute', inset: 0, zIndex: z, overflow: 'visible' }}>{children}</svg>;

export const useMove = (from: number, to: number, a = 0, b = 1) => interpolate(useCurrentFrame(), [from, to], [a, b], { ...clamp, easing: Easing.inOut(Easing.cubic) });
export const useFade = (from: number, length = 10) => interpolate(useCurrentFrame(), [from, from + length], [0, 1], ease);

const Rise: FC<{ at: number; children: ReactNode }> = ({ at, children }) => { const p = useFade(at - 4, 9); return <div style={{ opacity: p, transform: `translateY(${(1 - p) * 40}px)` }}>{children}</div>; };

/** Penutup. `at` = kapan alamat atau tombol muncul, `terms` = kapan "syarat dan ketentuan" muncul. */
export const End: FC<{ title: string; note?: string; at?: number; addr?: boolean; wa?: boolean; side?: 'left' | 'right'; cta?: string; terms?: number; children?: ReactNode }> = ({ title, note, at = 14, addr, wa, side = 'right', cta, terms, children }) => {
  const p = usePop(0, 14);
  return (
    <AbsoluteFill>
      <At y={170}><Img src={staticFile('logo-inverse.png')} style={{ width: 400, transform: `scale(${p})`, transformOrigin: 'left' }} /></At>
      <At y={360}><Title text={title} size={104} delay={4} mode={side === 'right' ? 'rise' : 'pop'} />{note ? <Note delay={at + 10} style={{ marginTop: 30 }}>{note}</Note> : null}</At>
      <Mascot height={980} x={side === 'right' ? 560 : 90} y={800} from={side} delay={4} />
      {children}
      {addr ? <div style={{ position: 'absolute', left: (W - 900) / 2, top: 1520, zIndex: 6 }}><AddressBar w={900} delay={at} speed={2} /><Pop at={at} /></div> : null}
      {cta ? <div style={{ position: 'absolute', left: 90, top: 1540, zIndex: 6 }}><Chip at={at} size={56}>{cta}</Chip><Pop at={at} /></div> : null}
      {wa ? <div style={{ position: 'absolute', left: 120, top: 1700, zIndex: 6 }}><Chip at={at + 12} bg="#fff" ink={color.ink} size={40}><WaIcon size={52} />Lewat WhatsApp Tetap Bisa</Chip></div> : null}
      {terms === undefined ? null : <div style={{ position: 'absolute', left: 0, width: W, top: wa ? 1812 : 1720, textAlign: 'center', fontSize: 42, fontWeight: 700, color: '#fff', zIndex: 6 }}><Rise at={terms}>* Syarat Dan Ketentuan Berlaku</Rise></div>}
    </AbsoluteFill>
  );
};

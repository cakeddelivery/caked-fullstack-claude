import type { FC, ReactNode } from 'react';
import { AbsoluteFill, Img, staticFile, useCurrentFrame } from 'remotion';
import { color } from '../theme';
import { At, Confetti, Crop, Fly, Mascot, Phone, Title, boxOf, pick, usePop } from './kit';
import { Pop, useSay, type SceneDef } from './engine';
import { Card, Chip, End, Giant, Icon, Star, useMove } from './parts';

/** Angka 5 besar, lima kartu alasan mengipas di depannya. */
const Hook: FC = () => {
  const at = useSay();
  const go = at('lima');
  const p = useMove(go - 6, go + 12);
  return (
    <AbsoluteFill>
      <At y={170}><Title text="Kenapa Order Lewat *Website?*" size={118} mode="swing" /></At>
      <Giant size={1050} x={270} y={760} at={go - 4}>5</Giant>
      {[0, 1, 2, 3, 4].map((i) => <div key={i} style={{ position: 'absolute', left: 390, top: 1250, width: 300, height: 420, borderRadius: 40, background: i % 2 ? '#fff' : color.lavender, color: color.primary, fontSize: 120, fontWeight: 800, paddingLeft: 30, lineHeight: '150px', transformOrigin: '50% 160%', transform: `translateY(${(1 - p) * 900}px) rotate(${(i - 2) * 19 * p}deg)`, boxShadow: '0 30px 60px rgb(20 4 45 / 35%)', zIndex: 4 }}>{i + 1}</div>)}
      <div style={{ transform: `translateX(${p * 1100}px)` }}><Mascot height={900} x={320} y={680} delay={0} /></div>
      <Pop at={go - 4} volume={0.7} />
    </AbsoluteFill>
  );
};

/** Judul bernomor; letak angka berganti tiap adegan. */
const Head: FC<{ n: number; text: string; right?: boolean; dark?: boolean }> = ({ n, text, right, dark }) => <>
  <Giant size={430} x={right ? 730 : 70} y={150} at={0} ink={dark ? color.primary : color.accent}>{n}</Giant><Pop at={2} />
  <At x={right ? 80 : 370} y={170} w={640}><Title text={text} size={92} mode={right ? 'rise' : 'swing'} delay={6} ink={dark ? color.ink : color.white} mark={dark ? color.primary : color.accent} markInk={dark ? '#fff' : color.ink} /></At>
</>;

const Menu: FC = () => {
  const at = useSay();
  const row = boxOf('toko', 'tambah');
  return (
    <AbsoluteFill>
      <Head n={1} text="Foto, Menu, Dan *Harga Jelas*" />
      <Phone x={60} y={640} w={600} from="left" tilt={[6, 20, -4]} screens={[{ shot: 'toko' }]} />
      <Fly x={600} y={760} delay={at('foto') - 2} dx={700} dy={-200} spin={40} rest={6} z={5}><div style={{ padding: 14, background: '#fff', borderRadius: 60 }}><Crop shot="toko" box={{ x: row.x + row.w - 112, y: row.y + 12, w: 98, h: 72 }} w={390} radius={46} shadow={false} /></div></Fly>
      <Fly x={480} y={1160} delay={at('menu') - 2} dx={700} dy={0} spin={-16} rest={-4} phase={2} z={5}><Card style={{ fontSize: 58, fontWeight: 800 }}>Nasi Ayam Sayur</Card></Fly>
      <Fly x={510} y={1360} delay={at('harganya') - 2} dx={700} dy={200} spin={20} rest={5} phase={3} z={5}><Card style={{ fontSize: 86, fontWeight: 800, background: color.accent, whiteSpace: 'nowrap' }}>Rp 18.000</Card></Fly>
      <Pop at={at('foto') - 2} /><Pop at={at('menu') - 2} /><Pop at={at('harganya') - 2} />
    </AbsoluteFill>
  );
};

const Fee: FC = () => {
  const at = useSay();
  const go = at('ongkirnya');
  const p = usePop(go, 11);
  return (
    <AbsoluteFill>
      <Head n={2} text="Ongkir Terlihat *Sebelum Pesan*" right dark />
      <Phone y={640} w={640} from="below" tilt={[20, 0, 0]} screens={[{ shot: 'checkout-2' }]} />
      <div style={{ position: 'absolute', left: 60, top: 1130, zIndex: 5, transform: `scale(${0.6 + p * 0.4})`, opacity: Math.min(1, p * 2) }}><Crop shot="checkout-2" box={{ x: 16, y: 398, w: 358, h: 158 }} w={960} radius={44} /></div>
      <div style={{ position: 'absolute', left: 120, top: 1620, zIndex: 6 }}><Chip at={at('sebelum') - 2} size={58} bg="#fff">Tahu Totalnya Dari Awal</Chip></div>
      <Pop at={go} volume={0.6} /><Pop at={at('sebelum') - 2} />
    </AbsoluteFill>
  );
};

/** Tiga kartu toko asli jatuh ke satu keranjang. */
const Stores: FC = () => {
  const at = useSay();
  const frame = useCurrentFrame();
  const go = at('satu');
  const start = 8;
  const hop = usePop(go, 7);
  const spots = [[60, 600, -8], [560, 560, 7], [320, 820, -2]] as const;
  return (
    <AbsoluteFill>
      <Head n={3} text="Banyak Toko, *Sekali Pesan*" />
      {([['jelajah', 3], ['layanan-shop', 2], ['jelajah', 1]] as const).map(([shot, tile], i) => <Drop key={i} from={start + i * 5} to={go - 8 + i * 4} x={spots[i][0]} y={spots[i][1]} r={spots[i][2]}><Crop shot={shot} box={pick(shot, 'tiles', tile)} w={440} radius={36} /></Drop>)}
      <div style={{ position: 'absolute', left: 290, top: 1220, zIndex: 6, transform: `scale(${1 + (frame > go ? (1 - hop) * -0.15 : 0)})`, transformOrigin: '50% 100%' }}><svg width={500} height={440} viewBox="0 0 250 220"><path d="M10 20h34l30 120h124l30-88H56" fill="#fff" stroke={color.accent} strokeWidth={14} strokeLinejoin="round" strokeLinecap="round" /><circle cx={90} cy={184} r={18} fill={color.accent} /><circle cx={184} cy={184} r={18} fill={color.accent} /></svg></div>
      <div style={{ position: 'absolute', left: 205, top: 1690, zIndex: 7 }}><Chip at={go + 10} size={56}>Satu Kali Checkout</Chip></div>
      {[0, 1, 2].map((i) => <Pop key={i} at={go + i * 4} volume={0.5} />)}
    </AbsoluteFill>
  );
};
const Drop: FC<{ from: number; to: number; x: number; y: number; r: number; children: ReactNode }> = ({ from, to, x, y, r, children }) => {
  const p = usePop(from, 11); const q = useMove(to, to + 12);
  return <div style={{ position: 'absolute', left: x + (340 - x) * q, top: y + (1220 - y) * q * q, transform: `scale(${p * (1 - q * 0.75)}) rotate(${r + q * 40}deg)`, opacity: q > 0.96 ? 0 : 1, zIndex: 4 }}>{children}</div>;
};

/** Garis progres asli diperbesar, maskot bergerak di atasnya. */
const Track: FC = () => {
  const at = useSay();
  const p = useMove(at('pesanan'), at('invoice') + 6);
  return (
    <AbsoluteFill>
      <Head n={4} text="Pesanan *Bisa Dipantau*" right />
      <Img src={staticFile('rider.png')} style={{ position: 'absolute', height: 430, left: 60 + p * 390, top: 690, zIndex: 6 }} />
      <div style={{ position: 'absolute', left: 45, top: 1110, zIndex: 5 }}><Fly x={0} y={0} delay={6} dx={-1000} dy={0} spin={0}><Crop shot="inv-jalan" box={{ x: 24, y: 455, w: 342, h: 132 }} w={990} radius={44} /></Fly></div>
      <Phone x={300} y={1560} w={480} from="below" delay={10} screens={[{ shot: 'inv-jalan', scroll: [[0, 345]] }]} />
    </AbsoluteFill>
  );
};

const Stamps: FC = () => {
  const at = useSay();
  const from = at('selesai') - 10;
  return (
    <AbsoluteFill>
      <Head n={5} text="Kumpulkan *Gratis Ongkir*" dark />
      <div style={{ position: 'absolute', left: 60, top: 680, zIndex: 4 }}><Fly x={0} y={0} delay={4} dy={900} spin={14} rest={-2}><Crop shot="inv-sebagian" box={boxOf('inv-sebagian', 'reward')} w={960} radius={44} /></Fly></div>
      <div style={{ position: 'absolute', left: 60, top: 1330, width: 960, display: 'flex', flexWrap: 'wrap', gap: 24, justifyContent: 'center', zIndex: 5 }}>{Array.from({ length: 10 }, (_, i) => <Star key={i} size={168} on={i < 7} at={from + i * 5} />)}</div>
      {[0, 1, 2, 3, 4, 5, 6].map((i) => <Pop key={i} at={from + i * 5} volume={0.3} />)}
      <Confetti from={at('gratis')} y={1300} count={50} />
    </AbsoluteFill>
  );
};

const Last: FC = () => { const at = useSay(); return <End title="Coba *Sekarang!*" addr wa at={at('app') - 14} terms={at('syarat')}><div style={{ position: 'absolute', left: 80, top: 720 }}><Fly x={0} y={0} delay={12} dx={-500} spin={-60} rest={-8}><Icon id="food" size={260} /></Fly></div><div style={{ position: 'absolute', left: 250, top: 1040 }}><Fly x={0} y={0} delay={18} dx={-500} spin={-60} rest={8} phase={2}><Icon id="shop" size={230} /></Fly></div></End>; };

export const manfaatScenes: SceneDef[] = [
  { bg: 'rays', View: Hook }, { bg: 'night', wipe: 'left', View: Menu }, { bg: 'orange', wipe: 'up', View: Fee }, { bg: 'deep', wipe: 'diagonal', View: Stores },
  { bg: 'streets', wipe: 'bars', View: Track }, { bg: 'soft', wipe: 'circle', View: Stamps }, { bg: 'night', wipe: 'drop', View: Last },
];

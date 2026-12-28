import type { FC } from 'react';
import { AbsoluteFill, Img, staticFile, useCurrentFrame } from 'remotion';
import { color } from '../theme';
import { At, Confetti, Fly, Mascot, Note, Phone, Title, useBob, usePop, type Shot } from './kit';
import { Pop, useSay, type SceneDef } from './engine';
import { Chip, End, Icon } from './parts';

type Id = 'food' | 'shop' | 'bike' | 'send' | 'car' | 'random' | 'tunai';
const ALL: Id[] = ['food', 'shop', 'bike', 'send', 'car', 'random', 'tunai'];

/** Tujuh ikon berputar mengelilingi maskot. */
const Orbit: FC = () => {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill>
      <At y={150}><Title text="Semua Ini Ada Di *Website Cak Ed!*" size={106} mode="pop" align="center" /></At>
      <Mascot height={820} x={363} y={760} delay={0} />
      {ALL.map((id, i) => { const a = (i / 7) * Math.PI * 2 + frame / 60; return <OrbitIcon key={id} id={id} delay={5 + i * 4} x={540 + Math.cos(a) * 400} y={1170 + Math.sin(a) * 480} front={Math.sin(a) > -0.2} />; })}
      {ALL.map((id, i) => <Pop key={id} at={5 + i * 4} volume={0.25} />)}
    </AbsoluteFill>
  );
};
const OrbitIcon: FC<{ id: Id; delay: number; x: number; y: number; front: boolean }> = ({ id, delay, x, y, front }) => { const p = usePop(delay, 9); return <div style={{ position: 'absolute', left: x - 105, top: y - 105, transform: `scale(${p})`, zIndex: front ? 5 : 1 }}><Icon id={id} size={210} /></div>; };

/** Satu layanan: ikon raksasa, nama, dan layar aslinya. Susunannya berganti supaya tidak seragam. */
const Service: FC<{ id: Id; name: string; note: string; shot: Shot; tint: string; plan: 0 | 1 | 2 | 3; chip?: [string, string] }> = ({ id, name, note, shot, tint, plan, chip }) => {
  const at = useSay();
  const bob = useBob(16, 14);
  const disc = usePop(0, 16);
  const icon = [{ x: 560, y: 330 }, { x: 60, y: 1290 }, { x: 60, y: 330 }, { x: 640, y: 1270 }][plan];
  const phone = ([{ x: 90, y: 700, from: 'left', tilt: [6, 26, -6] }, { x: 390, y: 520, from: 'right', tilt: [6, -26, 6] }, { x: 400, y: 660, from: 'below', tilt: [22, -10, 4] }, { x: 80, y: 520, from: 'flip', tilt: [0, 20, -4] }] as const)[plan];
  return (
    <AbsoluteFill>
      <div style={{ position: 'absolute', left: icon.x - 260, top: icon.y - 260, width: 960, height: 960, borderRadius: 480, background: tint, transform: `scale(${disc})` }} />
      <At y={150} style={{ zIndex: 6 }}><Title text={name} size={name.length > 10 ? 108 : 150} mode={plan % 2 ? 'swing' : 'pop'} /><Note delay={8} size={52} ink="#fff" style={{ marginTop: 6, textShadow: '0 2px 14px rgb(20 4 45 / 60%)' }}>{note}</Note></At>
      <div style={{ position: 'absolute', left: icon.x, top: icon.y + 60 + bob, zIndex: 5 }}><Fly x={0} y={0} delay={3} dx={plan % 2 ? -500 : 500} dy={-200} spin={plan % 2 ? -90 : 90}><Icon id={id} size={390} /></Fly></div>
      <Phone x={phone.x} y={phone.y} w={600} from={phone.from} tilt={[...phone.tilt]} delay={4} screens={[{ shot }]} />
      {chip ? <div style={{ position: 'absolute', left: plan === 1 ? 170 : 90, top: plan === 1 ? 1745 : 1670, zIndex: 7 }}><Chip at={at(chip[0]) - 4} size={52}>{chip[1]}</Chip><Pop at={at(chip[0]) - 4} /></div> : null}
    </AbsoluteFill>
  );
};

const Game: FC = () => {
  const at = useSay();
  const frame = useCurrentFrame();
  const p = usePop(2, 13);
  const win = at('juara');
  return (
    <AbsoluteFill>
      <div style={{ position: 'absolute', left: 190, top: 500, width: 700, height: 1150, borderRadius: 60, overflow: 'hidden', border: `16px solid ${color.ink}`, transform: `scale(${p}) rotate(${Math.sin(frame / 9) * 2}deg)`, boxShadow: '0 50px 90px rgb(20 4 45 / 45%)' }}><Img src={staticFile('foto/game.jpg')} style={{ width: '104%', height: '104%', objectFit: 'cover', transform: `scale(${1.02 + (frame % 50) * 0.0012}) translateX(${Math.sin(frame / 12) * 10}px)` }} /></div>
      <At y={150}><Title text="Main *Balap Motor*" size={132} mode="swing" ink={color.ink} mark={color.primary} markInk="#fff" /></At>
      {frame > win - 8 ? <Fly x={90} y={1380} delay={win - 4} dy={500} spin={-20} rest={-4} z={6}><div style={{ width: 900, background: color.primary, color: '#fff', borderRadius: 44, padding: '40px 50px', display: 'flex', gap: 34, alignItems: 'center', boxShadow: '0 40px 70px rgb(20 4 45 / 45%)' }}><svg width={150} height={150} viewBox="0 0 24 24"><path d="M6 3h12v2h3v3a4 4 0 0 1-4 4h-.4A5 5 0 0 1 13 14.900V18h4v3H7v-3h4v-3.100A5 5 0 0 1 7.400 12H7a4 4 0 0 1-4-4V5h3zM5 7v1a2 2 0 0 0 1.200 1.800L6 7zm14 0h-1l-.2 2.800A2 2 0 0 0 19 8z" fill={color.accent} /></svg><div><div style={{ fontSize: 46, fontWeight: 600, color: color.lavender }}>Juara tiap bulan dapat</div><div style={{ fontSize: 82, fontWeight: 800, letterSpacing: -2 }}>Voucher Ongkir</div></div></div></Fly> : null}
      <Pop at={win - 4} volume={0.6} /><Confetti from={at('voucher') - 4} y={1400} count={60} />
    </AbsoluteFill>
  );
};

const service = (props: Parameters<typeof Service>[0]): FC => () => <Service {...props} />;
export const fiturScenes: SceneDef[] = [
  { bg: 'rays', View: Orbit },
  { bg: 'night', wipe: 'left', View: service({ id: 'food', name: 'Ed Food', note: 'Pesan makanan dan minuman', shot: 'toko', tint: '#B3243A', plan: 0 }) },
  { bg: 'deep', wipe: 'up', View: service({ id: 'shop', name: 'Ed Shop', note: 'Belanja kebutuhan', shot: 'layanan-shop', tint: '#C2600C', plan: 1 }) },
  { bg: 'streets', wipe: 'diagonal', View: service({ id: 'bike', name: 'Ed Bike', note: 'Antar jemput naik motor', shot: 'layanan-bike', tint: '#1F56B8', plan: 2 }) },
  { bg: 'rays', wipe: 'drop', View: service({ id: 'send', name: 'Ed Send', note: 'Kirim barang ke penerima', shot: 'layanan-send', tint: '#12804A', plan: 3 }) },
  { bg: 'night', wipe: 'left', View: service({ id: 'car', name: 'Ed Car', note: 'Booking mobil', shot: 'layanan-car', tint: '#7A5128', plan: 0, chip: ['dijadwalkan', 'Bisa Dijadwalkan'] }) },
  { bg: 'streets', wipe: 'bars', View: service({ id: 'random', name: 'Ed Random', note: 'Bantuan harian', shot: 'layanan-random', tint: '#0B7F8C', plan: 1, chip: ['pasang', 'Pasang Tabung LPG Pun Bisa'] }) },
  { bg: 'deep', wipe: 'iris', View: service({ id: 'tunai', name: 'Tarik/Setor Tunai', note: 'Tanpa keluar rumah', shot: 'layanan-tunai', tint: '#6326B5', plan: 2 }) },
  { bg: 'orange', wipe: 'circle', View: Game },
  { bg: 'night', wipe: 'diagonal', View: () => { const at = useSay(); return <End title="Buka *Sekarang!*" addr wa at={at('app') - 16} side="left" />; } },
];

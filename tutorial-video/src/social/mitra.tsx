import type { FC } from 'react';
import { AbsoluteFill, interpolate, useCurrentFrame } from 'remotion';
import { color } from '../theme';
import { Sfx, clamp } from '../Tutorial';
import { AddressBar, At, Check, Confetti, Crop, Fly, Mascot, Phone, Photo, Title, boxOf, pick, useBob, usePop, type Shot } from './kit';
import { Pop, useSay, type SceneDef } from './engine';
import { Card, Chip, Draw, End, Icon, Sheet, useMove } from './parts';
import { Postcard } from './website';

/* ---------- Merchant ---------- */
const ShopHook: FC = () => {
  const at = useSay();
  return (
    <AbsoluteFill>
      <Photo src="merchant-harga.jpg" />
      <At y={200}><Title text="Punya Usaha Di Lamongan Kota?" size={118} mode="rise" /></At>
      <Fly x={110} y={1180} delay={at('buka') - 4} dy={900} spin={-24} rest={-5} z={5}><div style={{ background: color.accent, color: color.ink, borderRadius: 54, padding: '50px 64px', boxShadow: '0 40px 80px rgb(0 0 0 / 45%)' }}><div style={{ fontSize: 60, fontWeight: 700 }}>Cak Ed Buka</div><div style={{ fontSize: 122, fontWeight: 800, letterSpacing: -4, lineHeight: 1 }}>Pendaftaran<br />Merchant</div></div></Fly>
      <Pop at={at('buka') - 4} volume={0.7} />
    </AbsoluteFill>
  );
};
const Kinds: FC = () => {
  const at = useSay();
  const list = [['warung', 'Warung', 'food', 70, 560, -6], ['toko', 'Toko', 'shop', 500, 860, 5], ['jasa', 'Usaha Jasa', 'random', 130, 1200, -3]] as const;
  return (
    <AbsoluteFill>
      <At y={170}><Title text="Semua Bisa *Bergabung*" size={118} mode="swing" ink={color.ink} mark={color.primary} markInk="#fff" /></At>
      {list.map(([word, label, icon, x, y, r], i) => <Fly key={word} x={x} y={y} delay={at(word) - 5} dx={i % 2 ? 900 : -900} dy={0} spin={i % 2 ? 40 : -40} rest={r} phase={i * 2} z={3 + i}><Card style={{ width: 510, textAlign: 'center', padding: '44px 30px' }}><Icon id={icon} size={220} style={{ margin: '0 auto' }} /><div style={{ fontSize: 74, fontWeight: 800, marginTop: 18 }}>{label}</div></Card></Fly>)}
      {list.map(([word]) => <Pop key={word} at={at(word) - 5} />)}
    </AbsoluteFill>
  );
};
/** 25% dicoret, lalu Rp0 menghantam. Angkanya dari halaman Gabung Merchant. */
const Free: FC = () => {
  const at = useSay();
  const frame = useCurrentFrame();
  const cut = at('gratis') - 4; const zero = at('nol') - 2;
  const hit = usePop(zero, 8);
  const shake = frame > zero + 3 && frame < zero + 14 ? Math.sin(frame * 2.6) * (zero + 14 - frame) : 0;
  const up = useMove(zero - 6, zero + 4);
  return (
    <AbsoluteFill style={{ transform: `translate(${shake}px, ${shake / 2}px)` }}>
      <At y={170}><Title text="Biaya Layanan *Khusus Kuliner*" size={106} mode="rise" /></At>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 760 - up * 240, textAlign: 'center', fontSize: 380 - up * 170, fontWeight: 800, letterSpacing: -12, color: color.lavender }}>25%</div>
      <Sheet z={4}><g transform={`translate(0 ${-up * 340})`} opacity={1}><Draw d={frame < zero ? 'M230 1080 C420 1000 660 1040 860 920' : 'M350 1030 C480 980 620 1000 740 940'} from={cut} to={cut + 8} width={30} /></g></Sheet>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 930, textAlign: 'center', fontSize: 470, fontWeight: 800, letterSpacing: -22, color: color.accent, opacity: Math.min(1, hit * 3), transform: `scale(${2.6 - hit * 1.6}) rotate(-4deg)`, zIndex: 5 }}>Rp0</div>
      <Pop at={zero + 2} volume={0.9} /><Confetti from={zero + 3} y={1250} count={80} />
    </AbsoluteFill>
  );
};
const Online: FC = () => {
  const at = useSay();
  return (
    <AbsoluteFill>
      <At y={170}><Title text="Tampil Di *Website*" size={104} mode="pop" /></At>
      <Phone x={80} y={560} w={660} from="flip" tilt={[4, 22, -4]} push="fade" screens={[{ shot: 'jelajah', look: pick('jelajah', 'tiles', 3), lookAt: at('tampil') + 4 }, { shot: 'toko', at: at('website') + 8 }]} />
      <Mascot height={860} x={560} y={960} from="right" delay={at('diantar') - 8} />
      <div style={{ position: 'absolute', left: 120, top: 1700, zIndex: 6 }}><Chip at={at('driver') - 2} size={56}>Diantar Driver Lokal</Chip></div><Pop at={at('driver') - 2} />
    </AbsoluteFill>
  );
};
/** Alamat diketik, halaman bergulir ke kartu gabung, lalu ketukan membuka halamannya. */
const Join: FC<{ tile: 14 | 15; next: Shot; title: string; type?: 'left' | 'right' }> = ({ tile, next, title, type }) => {
  const at = useSay();
  const go = at('gabung') - 2; const tap = go + 22;
  const card = pick('beranda-panjang', 'tiles', tile);
  const top = 662;
  return (
    <AbsoluteFill>
      <At y={160}><Title text={title} size={98} mode={type === 'left' ? 'swing' : 'rise'} ink={color.ink} mark={color.primary} markInk="#fff" /></At>
      <div style={{ position: 'absolute', left: 75, top: 440, zIndex: 8 }}><AddressBar w={930} delay={at('app') - 4} speed={3} /></div>
      <Phone y={640} w={640} from={type ?? 'below'} tilt={[12, type === 'left' ? 16 : -16, 0]} push="up" screens={[{ shot: 'beranda-panjang', nav: true, scroll: [[go - 26, 0], [go + 4, top]], tap: { ...card, y: card.y - top }, lookAt: go + 6, tapAt: tap }, { shot: next, at: tap + 5, look: boxOf(next, 'tombol'), lookAt: tap + 18 }]} />
    </AbsoluteFill>
  );
};
const Path: FC<{ title: string; steps: readonly (readonly [string, string])[]; dark?: boolean }> = ({ title, steps }) => {
  const at = useSay();
  const spots = [[70, 560], [500, 800], [70, 1060], [500, 1320]];
  const marks = steps.map(([word]) => at(word) - 4);
  const d = 'M300 660 C700 640 860 700 780 900 S220 940 280 1160 S860 1180 780 1420';
  return (
    <AbsoluteFill>
      <At y={170}><Title text={title} size={116} mode="pop" /></At>
      <Sheet z={2}><path d={d} fill="none" stroke="#fff" strokeOpacity={0.18} strokeWidth={26} strokeLinecap="round" /><Draw d={d} from={marks[0]} to={marks.at(-1)! + 6} width={26} /></Sheet>
      {steps.map(([word, label], i) => <Fly key={word} x={spots[i][0]} y={spots[i][1]} delay={marks[i]} dy={500} spin={i % 2 ? 30 : -30} rest={i % 2 ? 3 : -3} phase={i} z={4}><Card style={{ width: 510, display: 'flex', alignItems: 'center', gap: 28, padding: '34px 34px' }}><div style={{ flex: 'none', width: 120, height: 120, borderRadius: 60, background: i === steps.length - 1 ? color.accent : color.primary, color: i === steps.length - 1 ? color.ink : '#fff', fontSize: 76, fontWeight: 800, textAlign: 'center', lineHeight: '120px' }}>{i + 1}</div><div style={{ fontSize: 52, fontWeight: 800, lineHeight: 1.12 }}>{label}</div></Card></Fly>)}
      {marks.map((m) => <Pop key={m} at={m} />)}
      <Mascot height={400} x={110} y={1420} from="left" delay={6} />
    </AbsoluteFill>
  );
};
/** Dua label harga di timbangan yang seimbang. */
const Price: FC = () => {
  const at = useSay();
  const a = at('harga') - 2; const b = at('outlet') - 6;
  const frame = useCurrentFrame();
  const swing = interpolate(frame, [a, a + 10, b, b + 10], [0, -12, -12, 0], clamp);
  const eq = usePop(b + 8, 8);
  const tag = (text: string, x: number, delay: number, sign: number) => <Fly x={x} y={880 + sign * swing * 6} delay={delay} dy={-900} spin={0} z={4}><Card style={{ width: 430, textAlign: 'center', padding: '50px 24px' }}><div style={{ width: 44, height: 44, borderRadius: 22, background: color.accent, margin: '0 auto 26px' }} /><div style={{ fontSize: 46, fontWeight: 700, lineHeight: 1.15, height: 108 }}>{text}</div><div style={{ fontSize: 78, fontWeight: 800, letterSpacing: -3, color: color.primary }}>Rp 18.000</div></Card></Fly>;
  return (
    <AbsoluteFill>
      <At y={170}><Title text="Harga Harus *Sama*" size={132} mode="swing" ink={color.ink} mark={color.primary} markInk="#fff" /></At>
      {tag('Harga Di Cak Ed', 70, a, -1)}{tag('Harga Di Outlet', 580, b, 1)}
      <Sheet z={2}><g transform={`rotate(${swing} 540 1330)`}><path d="M150 1330H930" stroke={color.accent} strokeWidth={30} strokeLinecap="round" /></g><path d="M540 1330L430 1620H650Z" fill={color.accent} /></Sheet>
      <div style={{ position: 'absolute', left: 460, top: 1010, zIndex: 7, width: 160, height: 160, borderRadius: 80, background: color.accent, color: color.ink, fontSize: 130, fontWeight: 800, textAlign: 'center', lineHeight: '140px', transform: `scale(${eq})` }}>=</div>
      <Pop at={a} /><Pop at={b} /><Pop at={b + 8} volume={0.7} />
    </AbsoluteFill>
  );
};

/* ---------- Driver ---------- */
const RideHook: FC = () => {
  const at = useSay();
  const frame = useCurrentFrame();
  const open = at('cak') - 4;
  const p = useMove(open - 6, open + 10);
  const hand = useMove(4, at('sendiri') + 10, 0, 720);
  return (
    <AbsoluteFill>
      <Photo src="driver-hero.jpg" position="50% 30%" />
      <At y={180}>{frame < open ? <Title text="Atur *Waktu Kerjamu* Sendiri" size={122} mode="rise" /> : <Title key="d" text="Cak Ed Cari *Mitra Driver!*" size={128} mode="pop" delay={open} />}</At>
      <svg width={420} height={420} viewBox="0 0 100 100" style={{ position: 'absolute', left: 330, top: 1220 + p * 900, zIndex: 4 }}><circle cx={50} cy={50} r={46} fill="#fff" stroke={color.accent} strokeWidth={8} />{Array.from({ length: 12 }, (_, i) => <path key={i} d="M50 12v6" stroke={color.primary} strokeWidth={3} strokeLinecap="round" transform={`rotate(${i * 30} 50 50)`} />)}<path d="M50 50V26" stroke={color.primary} strokeWidth={5} strokeLinecap="round" transform={`rotate(${hand} 50 50)`} /><path d="M50 50V33" stroke={color.accent} strokeWidth={6} strokeLinecap="round" transform={`rotate(${hand / 12 + 60} 50 50)`} /></svg>
      {frame > open - 4 ? <Fly x={210} y={1120} delay={open + 2} dy={900} spin={-20} rest={-4} z={6}><Postcard src="lamongan-kota.jpg" w={660} h={420} label="Area Lamongan Kota" /></Fly> : null}
      <Pop at={open} volume={0.7} />
    </AbsoluteFill>
  );
};
/** Donat pembagian ongkir. */
const Share: FC = () => {
  const at = useSay();
  const go = at('lima');
  const p = useMove(go - 6, go + 20);
  const frame = useCurrentFrame();
  const r = 330; const c = 2 * Math.PI * r;
  return (
    <AbsoluteFill>
      <At y={170}><Title text="Potongan *Cuma 15%*" size={132} mode="pop" ink={color.ink} mark={color.primary} markInk="#fff" /></At>
      <svg width={900} height={900} style={{ position: 'absolute', left: 90, top: 580, transform: `rotate(${-90 + Math.sin(frame / 30) * 4}deg)` }}><circle cx={450} cy={450} r={r} fill="none" stroke="#fff" strokeWidth={170} /><circle cx={450} cy={450} r={r} fill="none" stroke={color.glow} strokeWidth={200} strokeDasharray={`${c * 0.15 * p} ${c}`} /></svg>
      <div style={{ position: 'absolute', left: 90, top: 905, width: 900, textAlign: 'center', color: color.ink }}><div style={{ fontSize: 160, fontWeight: 800, letterSpacing: -6, lineHeight: 1 }}>{100 - Math.round(p * 15)}%</div><div style={{ fontSize: 48, fontWeight: 800 }}>ongkir untukmu</div></div>
      <div style={{ position: 'absolute', left: 640, top: 540, zIndex: 5 }}><Chip at={go} size={56} bg={color.primary} ink="#fff" tilt={6}>15% Cak Ed</Chip></div>
      <Mascot height={420} x={390} y={1460} delay={4} /><Pop at={go} volume={0.6} />
    </AbsoluteFill>
  );
};
const Perks: FC = () => {
  const at = useSay();
  const list = [['dana', 1, 90, 520, -4], ['bpjs', 2, 580, 580, 4], ['reward', 3, 110, 1200, 3]] as const;
  return (
    <AbsoluteFill>
      <At y={170}><Title text="Fasilitas *Driver Cak Ed*" size={116} mode="swing" /></At>
      {list.map(([word, i, x, y, r], n) => <Fly key={word} x={x} y={y} delay={at(word) - 5} dy={-1000} spin={n % 2 ? 60 : -60} rest={r} phase={n * 2} z={3 + n}><div style={{ padding: 12, background: n === 2 ? color.accent : '#fff', borderRadius: 50 }}><Crop shot="gabung-driver" box={pick('gabung-driver', 'parts', i)} w={370} radius={40} shadow={false} /></div></Fly>)}
      {list.map(([word]) => <Pop key={word} at={at(word) - 5} />)}
      <Mascot height={560} x={600} y={1300} from="right" delay={at('reward') + 4} />
    </AbsoluteFill>
  );
};
/** Papan syarat: tiap berkas dicentang saat disebut. */
const Needs: FC = () => {
  const at = useSay();
  const list = [['ktp', 'KTP'], ['sim', 'SIM C'], ['motor', 'Motor, STNK Berlaku'], ['hp', 'HP Dengan GPS']] as const;
  const drop = usePop(2, 13);
  return (
    <AbsoluteFill>
      <At y={170}><Title text="Syaratnya *Mudah*" size={104} mode="rise" ink={color.primary} /></At>
      <div style={{ position: 'absolute', left: 80, top: 460, width: 920, transform: `translateY(${(1 - drop) * -1500}px) rotate(${(1 - drop) * 10 - 1.5}deg)`, zIndex: 3 }}>
        <div style={{ position: 'absolute', left: 330, top: -46, width: 260, height: 92, borderRadius: 30, background: color.accent, zIndex: 2 }} />
        <Card style={{ width: 920, padding: '90px 56px 50px', borderRadius: 56 }}>{list.map(([word, label], i) => <Need key={word} at={at(word)} label={label} last={i === 3} />)}</Card>
      </div>
      {list.map(([word]) => <Sfx key={word} name="click" at={at(word)} volume={0.8} />)}
      <Mascot height={480} x={680} y={1430} from="right" delay={at('hp')} />
    </AbsoluteFill>
  );
};
const Need: FC<{ at: number; label: string; last: boolean }> = ({ at, label, last }) => { const p = usePop(at, 8); return <div style={{ display: 'flex', alignItems: 'center', gap: 38, padding: '36px 0', borderBottom: last ? undefined : '5px dashed #E1D6F3' }}><div style={{ position: 'relative', width: 116, height: 116, borderRadius: 34, border: `8px solid ${color.lavender}`, flex: 'none' }}><div style={{ position: 'absolute', inset: -14, transform: `scale(${p}) rotate(${(1 - p) * -90}deg)` }}><Check size={128} bg={color.primary} ink="#fff" /></div></div><div style={{ fontSize: 66, fontWeight: 800, lineHeight: 1.1, opacity: 0.35 + Math.min(1, p) * 0.65 }}>{label}</div></div>; };

const Close: FC<{ title: string; side: 'left' | 'right' }> = ({ title, side }) => {
  const at = useSay();
  const bob = useBob(16, 10);
  return <End title={title} addr at={at('yuk') - 6} side={side}><div style={{ position: 'absolute', left: side === 'right' ? 90 : 555, top: 860 + bob, zIndex: 6 }}><Chip at={at('gratis') - 4} size={64} bg="#fff" tilt={-7}>Daftar Gratis</Chip></div><Pop at={at('gratis') - 4} /></End>;
};

export const merchantScenes: SceneDef[] = [
  { bg: 'deep', View: ShopHook }, { bg: 'orange', wipe: 'diagonal', View: Kinds }, { bg: 'rays', wipe: 'iris', View: Free }, { bg: 'night', wipe: 'left', View: Online },
  { bg: 'soft', wipe: 'up', View: () => <Join tile={15} next="gabung-merchant-atas" title="Pilih Gabung Di *Kartu Merchant*" /> },
  { bg: 'streets', wipe: 'circle', View: () => <Path title="Empat *Langkah*" steps={[['isi', 'Isi Formulir'], ['logo', 'Siapkan Logo Dan Foto Depan'], ['admin', 'Admin Memeriksa'], ['siap', 'Isi Menu, Terima Order']]} /> },
  { bg: 'orange', wipe: 'bars', View: Price }, { bg: 'night', wipe: 'drop', View: () => <Close title="Yuk, Jadi *Merchant Cak Ed!*" side="right" /> },
];
export const driverScenes: SceneDef[] = [
  { bg: 'deep', View: RideHook }, { bg: 'orange', wipe: 'circle', View: Share }, { bg: 'rays', wipe: 'left', View: Perks }, { bg: 'soft', wipe: 'drop', View: Needs },
  { bg: 'orange', wipe: 'diagonal', View: () => <Join tile={14} next="gabung-driver-atas" title="Pilih Gabung Di *Kartu Mitra Driver*" type="left" /> },
  { bg: 'streets', wipe: 'up', View: () => <Path title="Alur *Bergabung*" steps={[['isi', 'Isi Formulir'], ['interview', 'Interview'], ['training', 'Training'], ['mulai', 'Mulai Terima Order']]} /> },
  { bg: 'night', wipe: 'bars', View: () => <Close title="Yuk, Jadi *Driver Cak Ed!*" side="left" /> },
];

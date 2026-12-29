import type { ComponentProps, FC, ReactNode } from 'react';
import { AbsoluteFill, interpolate, useCurrentFrame } from 'remotion';
import { color } from '../theme';
import { Sfx, clamp, type Box } from '../Tutorial';
import { AddressBar, At, Check, Confetti, Crop, Fly, Mascot, Phone, Photo, Title, W, boxOf, pick, useBob, usePop, type BgKind, type Screen, type Shot } from './kit';
import { Pop, useSay, type SceneDef, type Wipe } from './engine';
import { Card, Chip, Draw, End, Icon, Sheet, useMove } from './parts';

/** Cara pesan tiap layanan dari sisi pelanggan. Semua layar diambil dari website, data di dalamnya contoh. */
type Service = 'food' | 'shop' | 'bike' | 'send' | 'car' | 'random' | 'tunai';
type At = ReturnType<typeof useSay>;
type Pose = Partial<Omit<ComponentProps<typeof Phone>, 'screens'>>;

const inks = (bg: BgKind) => (bg === 'orange' ? { ink: color.ink, mark: color.primary, markInk: '#fff' } : bg === 'soft' ? { ink: color.primary } : {});
const Head: FC<{ bg: BgKind; text: string; size?: number; mode?: 'rise' | 'pop' | 'swing'; y?: number; w?: number }> = ({ bg, text, size = 104, mode, y = 170, w }) => <At y={y} w={w}><Title text={text} size={size} mode={mode} {...inks(bg)} /></At>;

const POSES: Pose[] = [
  { from: 'below', tilt: [16, -14, 3] }, { from: 'right', tilt: [6, 20, -3] }, { from: 'flip', tilt: [6, -16, 2] }, { from: 'left', tilt: [6, -20, 3] }, { from: 'drop', tilt: [10, 12, -3] },
];
/** Judul di atas, HP di bawah: rangka dasar langkah-langkahnya. */
const step = (bg: BgKind, wipe: Wipe, title: string, pose: number, screens: (at: At) => Screen[], extra?: (at: At) => ReactNode, push: Pose['push'] = 'side'): SceneDef => ({
  bg, wipe, View: () => {
    const at = useSay();
    return <AbsoluteFill><Head bg={bg} text={title} mode={(['rise', 'pop', 'swing'] as const)[pose % 3]} /><Phone y={545} w={680} push={push} {...POSES[pose]} screens={screens(at)} />{extra?.(at)}</AbsoluteFill>;
  },
});
const Tag: FC<{ at: number; x?: number; y?: number; bg?: string; children: ReactNode; size?: number }> = ({ at, x = 90, y = 1690, bg, children, size = 52 }) => useCurrentFrame() > at - 3 ? <div style={{ position: 'absolute', left: x, top: y, zIndex: 7 }}><Chip at={at} bg={bg} size={size}>{children}</Chip><Pop at={at} /></div> : null;
const Zoom: FC<{ at: number; shot: Shot; box: Box; y: number; w?: number; side?: 1 | -1 }> = ({ at, shot, box, y, w = 940, side = 1 }) => useCurrentFrame() > at - 2 ? <><Fly x={(W - w) / 2} y={y} delay={at} dx={900 * side} dy={0} spin={8 * side} rest={-side} z={6}><Crop shot={shot} box={box} w={w} radius={36} /></Fly><Pop at={at} volume={0.6} /></> : null;
/** Kartu biaya beserta judulnya, tanpa ikut memotret tombol di bawahnya. */
const pad = (box: Box, x: number, top: number): Box => ({ x: box.x - x, y: box.y - top, w: box.w + x * 2, h: box.h + top + 14 });
const DRIVER: Box = { x: 39, y: 209, w: 312, h: 64 };

const ORDER: Service[] = ['food', 'shop', 'bike', 'send', 'car', 'random', 'tunai'];
const NAMES = { food: 'Food', shop: 'Shop', bike: 'Bike', send: 'Send', car: 'Car', random: 'Random', tunai: 'Tarik/Setor' };
const FIRST: Record<Service, Shot> = { food: 'jelajah', shop: 'layanan-shop', bike: 'layanan-bike', send: 'layanan-send', car: 'layanan-car', random: 'layanan-random', tunai: 'layanan-tunai' };
/** Buka website lalu ketuk layanannya. Urutan gerak dan latarnya berbeda di tiap video. */
const open = (id: Service, bg: BgKind, wipe: Wipe, pose: number): SceneDef => ({
  bg, wipe, View: () => {
    const at = useSay();
    const tap = at(id === 'tunai' ? 'tarik' : id) - 2;
    const low = pose % 2 === 1;
    return (
      <AbsoluteFill>
        <Head bg={low && bg === 'orange' ? 'night' : bg} text={`Buka Website, Ketuk *${NAMES[id]}*`} size={94} y={low ? 1590 : 170} />
        <div style={{ position: 'absolute', left: 110, top: low ? 150 : 470, zIndex: 6 }}><AddressBar delay={at('app') - 6} speed={2} /></div>
        <Phone y={low ? 350 : 670} w={low ? 640 : 630} {...POSES[pose]} delay={4} push={low ? 'up' : 'side'} screens={[{ shot: 'beranda', tap: pick('beranda', 'tiles', ORDER.indexOf(id)), lookAt: at('ketuk'), tapAt: tap }, { shot: FIRST[id], at: tap + 6 }]} />
        {useCurrentFrame() > tap + 6 ? <Fly x={low ? 730 : 40} y={low ? 1180 : 1540} delay={tap + 8} dy={300} spin={-40} rest={low ? 10 : -10} z={7}><Icon id={id} size={260} /></Fly> : null}
      </AbsoluteFill>
    );
  },
});
/** Ketuk Buat Pesanan, lalu layar Pesanan Diterima. */
const done = (at: At, id: Service, from = 0): Screen[] => { const tap = at('buat') + 6; return [{ shot: `${id}-ongkir` as Shot, at: from || undefined, tap: boxOf(`${id}-ongkir` as Shot, 'pesan'), lookAt: at('ketuk'), tapAt: tap }, { shot: `${id}-sukses` as Shot, at: tap + 7 }]; };
const Cheer: FC<{ at: number }> = ({ at }) => <><Confetti from={at} y={1000} count={60} /><Sfx name="done" at={at} volume={0.5} /></>;
const cheer = (at: At) => <Cheer at={at('buat') + 16} />;
const yuk = (title: string, side: 'left' | 'right', word: string): SceneDef['View'] => () => { const at = useSay(); return <End title={title} addr at={at(word) - 2} side={side} />; };

// ---- Gambar --------------------------------------------------------------------------------------

const Pin: FC<{ x: number; y: number; at: number; fill?: string; size?: number }> = ({ x, y, at, fill = color.accent, size = 1 }) => { const p = usePop(at, 9); return <g transform={`translate(${x} ${y - (1 - p) * 300}) scale(${p * size})`} opacity={Math.min(1, p * 2)}><ellipse cy={4} rx={34} ry={11} fill="rgb(15 5 32 / 40%)" /><path d="M0 0C-16-34-62-62-62-108a62 62 0 0 1 124 0C62-62 16-34 0 0z" fill={fill} /><circle cy={-108} r={25} fill="#fff" /></g>; };
const House: FC<{ x: number; y: number; at: number; wall?: string; s?: number }> = ({ x, y, at, wall = '#fff', s = 1 }) => { const p = usePop(at, 11); return <g transform={`translate(${x} ${y}) scale(${s * p})`}><path d="M-130 0V-150L0-262 130-150V0z" fill={wall} /><path d="M-160-134L0-272 160-134" fill="none" stroke={color.accent} strokeWidth={34} strokeLinecap="round" strokeLinejoin="round" /><rect x={-34} y={-100} width={68} height={100} rx={8} fill={color.primary} /><rect x={54} y={-124} width={50} height={50} rx={8} fill="#FFD27A" /><rect x={-104} y={-124} width={50} height={50} rx={8} fill="#FFD27A" /></g>; };
const Parcel: FC<{ size: number }> = ({ size }) => <svg width={size} height={size} viewBox="0 0 200 200" style={{ display: 'block', overflow: 'visible' }}><path d="M100 14L184 54V148L100 190 16 148V54z" fill="#D98A45" /><path d="M100 98L184 54V148L100 190z" fill="#B86C2C" /><path d="M100 14L184 54 100 98 16 54z" fill="#F2B071" /><path d="M58 34L142 76V108L120 118V88L36 46z" fill="#fff" opacity=".85" /><rect x={32} y={112} width={46} height={30} rx={4} fill="#fff" transform="skewY(27) translate(0 -36)" /></svg>;
const Gas: FC<{ size: number }> = ({ size }) => <svg width={size} height={size * 1.15} viewBox="0 0 200 230" style={{ display: 'block', overflow: 'visible' }}><path d="M62 66V24a12 12 0 0 1 12-12h52a12 12 0 0 1 12 12v42" fill="none" stroke="#3E9C5F" strokeWidth={15} /><rect x={86} y={34} width={28} height={30} rx={5} fill="#D7A845" /><rect x={70} y={26} width={60} height={14} rx={7} fill={color.ink} /><rect x={20} y={58} width={160} height={150} rx={54} fill="#5CC07D" /><path d="M146 60c20 8 34 26 34 52v42c0 32-20 54-54 54 22-40 34-100 20-148z" fill="#3E9C5F" /><path d="M20 122h160v30H20z" fill="#fff" opacity=".9" /><text x={100} y={146} textAnchor="middle" fontSize={26} fontWeight={800} fill="#2C7A48">3 KG</text><rect x={48} y={202} width={104} height={20} rx={8} fill="#3E9C5F" /></svg>;
const Cash: FC<{ w: number }> = ({ w }) => <svg width={w} height={w * 0.48} viewBox="0 0 250 120" style={{ display: 'block', filter: 'drop-shadow(0 16px 20px rgb(20 4 45 / 30%))' }}><rect width={250} height={120} rx={12} fill="#F2808C" /><rect x={10} y={10} width={230} height={100} rx={8} fill="none" stroke="#fff" strokeWidth={4} opacity=".7" /><circle cx={125} cy={60} r={34} fill="#fff" opacity=".9" /><text x={125} y={71} textAnchor="middle" fontSize={30} fontWeight={800} fill="#B8394A">Rp</text><circle cx={36} cy={60} r={9} fill="#fff" opacity=".7" /><circle cx={214} cy={60} r={9} fill="#fff" opacity=".7" /></svg>;
const Rain: FC = () => { const frame = useCurrentFrame(); return <Sheet z={1}>{Array.from({ length: 46 }, (_, i) => { const y = ((i * 173 + frame * (34 + (i % 5) * 5)) % 2200) - 150; const x = (i * 97) % 1160; return <path key={i} d={`M${x - y * 0.12 + 100} ${y}l-10 76`} stroke={color.lavender} strokeWidth={6} strokeLinecap="round" opacity={0.55} />; })}</Sheet>; };
/** Titik yang bergerak di sepanjang garis lurus antar titik. */
const along = (points: [number, number][], p: number): [number, number] => { const n = points.length - 1, i = Math.min(n - 1, Math.floor(p * n)), t = p * n - i; return [points[i][0] + (points[i + 1][0] - points[i][0]) * t, points[i][1] + (points[i + 1][1] - points[i][1]) * t]; };

// ---- Ed Food -------------------------------------------------------------------------------------

/** Foto menu dan toko asli dari website, berputar mengelilingi ikon layanan. */
const Dishes: FC<{ id: 'food' | 'shop'; shot: Shot; boxes: number[] }> = ({ id, shot, boxes }) => {
  const frame = useCurrentFrame();
  const p = usePop(4, 9);
  return (
    <>
      {boxes.map((index, i) => { const a = (i / boxes.length) * Math.PI * 2 + frame / 70; const box = pick(shot, 'tiles', index); return <div key={i} style={{ position: 'absolute', left: 540 + Math.cos(a) * 380 - 180, top: 1240 + Math.sin(a) * 400 - 130, zIndex: 3 }}><Fly x={0} y={0} delay={3 + i * 4} dy={500} spin={40} rest={Math.cos(a) * 7}><Crop shot={shot} box={{ ...box, h: 98 }} w={360} radius={44} /></Fly></div>; })}
      <div style={{ position: 'absolute', left: 320, top: 1000, zIndex: 5, transform: `scale(${p}) rotate(${(1 - p) * -60 + Math.sin(frame / 12) * 5}deg)` }}><Icon id={id} size={440} /></div>
    </>
  );
};
export const foodScenes: SceneDef[] = [
  { bg: 'orange', View: () => { const at = useSay(); return <AbsoluteFill><Head bg="orange" text="Lapar, Tapi *Malas Keluar?*" size={136} mode="pop" /><Dishes id="food" shot="jelajah" boxes={[0, 1, 2, 3]} /><Tag at={at('food') - 4} x={250} y={1740} bg="#fff" size={58}>Pesan Ed Food Aja</Tag></AbsoluteFill>; } },
  open('food', 'streets', 'up', 0),
  step('soft', 'diagonal', 'Pilih Outlet, *Tambah Menu*', 1, (at) => [{ shot: 'jelajah', lookAt: at('outletnya') - 6, tap: pick('jelajah', 'tiles', 3), tapAt: at('lalu') - 6 }, { shot: 'toko', at: at('lalu'), tap: boxOf('toko', 'tambah'), lookAt: at('ketuk') + 2, tapAt: at('tambah') + 8 }, { shot: 'toko-isi', at: at('tambah') + 16 }]),
  step('deep', 'circle', 'Beda Warung? *Satu Keranjang*', 2, (at) => [{ shot: 'food-lain-isi', tap: boxOf('food-lain-isi', 'tambah'), lookAt: at('bisa') - 14, tapAt: at('bisa') }, { shot: 'food-lain', at: at('bisa') + 6 }], (at) => <Zoom at={at('satu') - 6} shot="food-lain" box={{ x: 10, y: 640, w: 370, h: 76 }} y={1560} />),
  step('night', 'bars', 'Checkout, Lalu *Isi Alamat*', 3, (at) => [{ shot: 'food-lain', tap: boxOf('food-lain', 'checkout'), lookAt: 6, tapAt: at('checkout') + 6 }, { shot: 'food-alamat', at: at('checkout') + 13, look: { x: 39, y: 146, w: 312, h: 100 }, lookAt: at('alamat') }], (at) => <Zoom at={at('wilayahnya') - 8} shot="food-alamat" box={{ x: 28, y: 430, w: 334, h: 64 }} y={1500} side={-1} />),
  { bg: 'orange', wipe: 'left', View: () => { const at = useSay(); return <AbsoluteFill><Head bg="orange" text="Ongkirnya *Langsung Kelihatan*" size={124} mode="swing" /><Zoom at={4} shot="food-ongkir" box={pad(boxOf('food-ongkir', 'biaya'), 18, 46)} y={760} w={960} /><Mascot height={540} x={720} y={1340} from="right" delay={8} /><Tag at={at('kelihatan') - 6} x={70} y={1560} bg="#fff" size={46}>Tahu Dulu, Baru Pesan</Tag></AbsoluteFill>; } },
  step('soft', 'iris', 'Pilih *Driver Sendiri*', 4, () => [{ shot: 'food-driver' }], (at) => <><Zoom at={at('sendiri') - 2} shot="food-driver" box={DRIVER} y={1160} /><Tag at={at('kami') - 4} x={150} y={1700} size={50}>Kosongkan, Kami Carikan</Tag></>),
  step('streets', 'drop', 'Cek Total, *Buat Pesanan*', 0, (at) => done(at, 'food'), cheer, 'up'),
  { bg: 'night', wipe: 'diagonal', View: () => { const at = useSay(); return <AbsoluteFill><Head bg="night" text="Kamu *Tinggal Makan!*" size={140} mode="pop" /><Mascot height={1000} x={90} y={810} from="left" delay={0} /><Fly x={560} y={960} delay={at('kamu') - 6} dx={500} dy={0} spin={60} rest={8} z={5}><Icon id="food" size={430} /></Fly><Cheer at={at('makan') - 2} /></AbsoluteFill>; } },
  { bg: 'rays', wipe: 'circle', View: yuk('Yuk, Pesan *Ed Food Sekarang!*', 'right', 'food') },
];

// ---- Ed Shop -------------------------------------------------------------------------------------

export const shopScenes: SceneDef[] = [
  { bg: 'soft', View: () => { const at = useSay(); return <AbsoluteFill><Head bg="soft" text="Butuh Belanja, *Tidak Sempat?*" size={112} mode="swing" /><Dishes id="shop" shot="layanan-shop" boxes={[0, 1, 2]} /><Tag at={at('titip') - 4} x={230} y={1740} size={58}>Titip Lewat Ed Shop</Tag></AbsoluteFill>; } },
  open('shop', 'night', 'left', 1),
  step('orange', 'circle', 'Pilih Toko, *Tambah Barang*', 2, (at) => [{ shot: 'layanan-shop', tap: pick('layanan-shop', 'tiles', 2), lookAt: 4, tapAt: at('tokonya') + 10 }, { shot: 'shop-toko', at: at('tokonya') + 17, tap: boxOf('shop-toko', 'tambah'), lookAt: at('tambahkan') - 4, tapAt: at('tambahkan') + 10 }, { shot: 'shop-isi', at: at('tambahkan') + 17 }]),
  step('streets', 'up', 'Tokonya *Belum Ada?*', 0, (at) => [{ shot: 'shop-lain', tap: boxOf('shop-lain', 'tombol'), lookAt: at('ketuk') - 4, tapAt: at('toko') + 4 }, { shot: 'shop-nama', at: at('toko') + 12 }], (at) => <Tag at={at('daftar') - 2} x={150} y={470} bg="#fff" size={44}>Toko Mana Pun Bisa Dititip</Tag>),
  step('deep', 'diagonal', 'Tulis *Toko Dan Barangnya*', 3, (at) => [{ shot: 'shop-nama', look: boxOf('shop-nama', 'nama'), lookAt: at('nama') }, { shot: 'shop-barang', at: at('barang') - 5 }], (at) => <Zoom at={at('barang') + 6} shot="shop-barang" box={{ x: 32, y: 160, w: 326, h: 190 }} y={1060} />),
  step('soft', 'bars', 'Isi Alamat, *Cek Ongkir*', 4, (at) => [{ shot: 'shop-antar', look: boxOf('shop-antar', 'alamat'), lookAt: at('alamat') }, { shot: 'shop-ongkir', at: at('cek') - 4 }], (at) => <Zoom at={at('ongkirnya') - 8} shot="shop-ongkir" box={pad(boxOf('shop-ongkir', 'biaya'), 18, 40)} y={1130} side={-1} />, 'up'),
  step('night', 'iris', 'Driver Yang *Belanja*', 1, (at) => done(at, 'shop'), cheer),
  { bg: 'orange', wipe: 'drop', View: () => { const at = useSay(); const frame = useCurrentFrame(); const line = (text: string, when: number, y: number) => frame > when - 2 ? <Fly x={70} y={y} delay={when} dx={-900} dy={0} spin={-10}><Card style={{ width: 860, display: 'flex', alignItems: 'center', gap: 34, fontSize: 76, fontWeight: 800 }}><Check size={110} bg={color.primary} ink="#fff" />{text}</Card></Fly> : null; return <AbsoluteFill><Head bg="orange" text="Belanja *Beres!*" size={150} mode="pop" />{line('Tidak Antre', at('antre') - 6, 540)}{line('Tetap Di Rumah', at('keluar') - 6, 790)}<Mascot height={820} x={610} y={1060} from="right" delay={4} /><Fly x={110} y={1220} delay={8} dy={500} spin={-40} rest={-8}><Icon id="shop" size={400} /></Fly><Pop at={at('antre') - 6} /><Pop at={at('keluar') - 6} /></AbsoluteFill>; } },
  { bg: 'night', wipe: 'circle', View: yuk('Yuk, *Coba Ed Shop!*', 'left', 'ed') },
];

// ---- Ed Bike -------------------------------------------------------------------------------------

const TRIP: [number, number][] = [[250, 1640], [250, 1240], [820, 1240], [820, 960]];
const TripMap: FC<{ from: number; to: number; ride?: ReactNode }> = ({ from, to, ride }) => {
  const [x, y] = along(TRIP, useMove(from, to));
  return <><Sheet z={2}><path d="M250 1640V1240H820V960" fill="none" stroke={color.deep} strokeWidth={70} strokeLinecap="round" strokeLinejoin="round" opacity={0.55} /><Draw d="M250 1640V1240H820V960" from={from - 14} to={from + 14} width={20} /><Pin x={250} y={1640} at={from - 18} fill="#fff" size={1.2} /><Pin x={820} y={960} at={from - 8} size={1.2} /></Sheet>{ride ? <div style={{ position: 'absolute', left: x, top: y, zIndex: 4, transform: 'translate(-50%, -88%)' }}>{ride}</div> : null}</>;
};
export const bikeScenes: SceneDef[] = [
  { bg: 'streets', View: () => { const at = useSay(); return <AbsoluteFill><Head bg="streets" text="Mau Pergi, *Tidak Ada Kendaraan?*" size={116} mode="rise" /><TripMap from={20} to={at('bike') + 20} ride={<Icon id="bike" size={290} />} /><Tag at={at('naik') - 4} x={400} y={1690} size={66} bg="#fff">Naik Ed Bike!</Tag></AbsoluteFill>; } },
  open('bike', 'soft', 'diagonal', 2),
  step('night', 'up', 'Isi *Titik Jemput*', 3, (at) => [{ shot: 'bike-awal', tap: boxOf('bike-awal', 'dari'), lookAt: at('ketuk'), tapAt: at('jemput') + 4 }, { shot: 'bike-jemput', at: at('jemput') + 11, tap: boxOf('bike-jemput', 'pakai'), lookAt: at('ketuk', 1), tapAt: at('ini') + 6 }], (at) => <><Zoom at={at('alamatnya') - 8} shot="bike-jemput" box={{ x: 10, y: 296, w: 370, h: 90 }} y={800} /><Zoom at={at('wilayah') - 6} shot="bike-jemput" box={{ x: 10, y: 556, w: 370, h: 88 }} y={1130} side={-1} /></>, 'up'),
  step('deep', 'left', 'Lalu *Tujuan*', 1, () => [{ shot: 'bike-tujuan', tap: boxOf('bike-tujuan', 'pakai'), lookAt: 14, tapAt: 32 }, { shot: 'bike-rute', at: 40 }], undefined, 'up'),
  { bg: 'orange', wipe: 'circle', View: () => { const at = useSay(); return <AbsoluteFill><Head bg="orange" text="Ongkosnya *Langsung Muncul*" size={128} mode="pop" /><Zoom at={at('langsung') - 6} shot="bike-ongkir" box={pad(boxOf('bike-ongkir', 'biaya'), 18, 44)} y={700} w={960} /><Tag at={at('sebelum') - 4} y={1190} bg={color.primary} size={46}><span style={{ color: '#fff' }}>Tahu Sebelum Berangkat</span></Tag><Mascot height={620} x={700} y={1290} from="right" delay={10} /><Fly x={100} y={1410} delay={16} dy={400} spin={-30} rest={-6}><Icon id="bike" size={340} /></Fly></AbsoluteFill>; } },
  step('streets', 'bars', 'Pilih Driver, *Buat Pesanan*', 0, (at) => [{ shot: 'bike-driver', look: DRIVER, lookAt: at('driver') }, ...done(at, 'bike', at('lalu') - 4)], cheer),
  { bg: 'deep', wipe: 'iris', View: () => { const at = useSay(); return <AbsoluteFill><Photo src="driver-hero.jpg" /><Head bg="night" text="Driver Menjemput, *Tinggal Naik*" size={128} mode="swing" /><Tag at={at('naik') - 4} y={1640} size={60}>Sampai Tujuan</Tag></AbsoluteFill>; } },
  { bg: 'rays', wipe: 'diagonal', View: yuk('Yuk, Jalan Bareng *Ed Bike!*', 'right', 'ed') },
];

// ---- Ed Send -------------------------------------------------------------------------------------

const Drop: FC<{ from: number; to: number; y?: number }> = ({ from, to, y = 1500 }) => {
  const p = useMove(from, to), bob = useBob(5, 6);
  return <><Sheet z={2}><path d={`M-20 ${y + 6}H1100`} stroke={color.deep} strokeWidth={60} opacity={0.6} /><path d={`M-20 ${y + 6}H1100`} stroke={color.accent} strokeWidth={8} strokeDasharray="40 34" /><House x={200} y={y - 26} at={2} s={1.2} /><House x={880} y={y - 26} at={8} s={1.2} wall="#EFE6FB" /></Sheet><div style={{ position: 'absolute', left: 240 + p * 480 - 130, top: y - 300 - Math.sin(p * Math.PI) * 420 + bob, zIndex: 5, transform: `rotate(${p * 360}deg)` }}><Parcel size={250} /></div></>;
};
export const sendScenes: SceneDef[] = [
  { bg: 'rays', View: () => { const at = useSay(); return <AbsoluteFill><Head bg="rays" text="Kirim Barang *Tanpa Keluar Rumah*" size={122} mode="pop" /><Drop from={14} to={at('pakai') + 6} /><Tag at={at('pakai') - 2} x={300} y={1660} size={68} bg="#fff">Pakai Ed Send!</Tag></AbsoluteFill>; } },
  open('send', 'orange', 'left', 3),
  step('soft', 'up', 'Kamu *Pengirim Atau Penerima?*', 1, (at) => [{ shot: 'send-peran', look: boxOf('send-peran', 'pengirim'), lookAt: at('pengirim'), tap: boxOf('send-peran', 'pengirim'), tapAt: at('pengirim') + 10 }], (at) => <Zoom at={at('penerima') - 6} shot="send-peran" box={{ x: 10, y: 334, w: 370, h: 96 }} y={1440} />),
  step('streets', 'diagonal', 'Alamat *Ambil Dan Tujuan*', 0, (at) => [{ shot: 'send-ambil', look: boxOf('send-ambil', 'alamat'), lookAt: at('pengambilan') - 8 }, { shot: 'send-tujuan', at: at('lalu') - 2, look: boxOf('send-tujuan', 'alamat'), lookAt: at('tujuannya') - 8 }, { shot: 'send-rute', at: at('tujuannya') + 16 }], undefined, 'side'),
  step('night', 'circle', 'Tambah *Data Penerima*', 2, (at) => [{ shot: 'send-penerima', look: boxOf('send-penerima', 'nama'), lookAt: at('nama') - 4 }], (at) => <><Zoom at={at('nama') + 2} shot="send-penerima" box={{ x: 28, y: 138, w: 334, h: 92 }} y={860} /><Zoom at={at('whatsapp') + 2} shot="send-penerima" box={{ x: 28, y: 238, w: 334, h: 92 }} y={1160} side={-1} /></>),
  { bg: 'soft', wipe: 'bars', View: () => { const at = useSay(); return <AbsoluteFill><Head bg="soft" text="Jelaskan *Barangnya*" size={126} w={800} mode="swing" /><Zoom at={4} shot="send-barang" box={{ x: 12, y: 222, w: 366, h: 150 }} y={560} w={960} /><Fly x={360} y={1020} delay={8} dy={500} spin={-60} rest={0}><Parcel size={360} /></Fly><Tag at={at('jenis') - 4} x={80} y={1470} size={58}>Jenis</Tag><Tag at={at('ukuran') - 4} x={400} y={1530} size={58} bg="#fff">Ukuran</Tag><Tag at={at('perkiraan') - 4} x={690} y={1440} size={58}>Berat</Tag></AbsoluteFill>; } },
  step('deep', 'left', 'Cek Ongkos, *Buat Pesanan*', 4, (at) => done(at, 'send'), cheer, 'up'),
  { bg: 'orange', wipe: 'iris', View: () => { const at = useSay(); return <AbsoluteFill><Head bg="orange" text="Dijemput, Lalu *Diantar*" size={134} /><Mascot height={900} x={350} y={640} from="left" delay={2} exitAt={at('sampai') + 24} /><Sheet z={2}><House x={200} y={1530} at={4} /><House x={890} y={1530} at={at('sampai') - 6} wall="#EFE6FB" /></Sheet><Fly x={600} y={1040} delay={10} dx={-500} dy={-300} spin={80} rest={8} z={6}><Parcel size={220} /></Fly><Tag at={at('penerima') - 4} x={250} y={1640} size={60} bg="#fff">Sampai Ke Penerima</Tag></AbsoluteFill>; } },
  { bg: 'night', wipe: 'circle', View: yuk('Yuk, *Kirim Lewat Ed Send!*', 'left', 'ed') },
];

// ---- Ed Car --------------------------------------------------------------------------------------

const Drive: FC<{ delay?: number; y: number; size?: number }> = ({ delay = 0, y, size = 620 }) => { const p = usePop(delay, 16), bob = useBob(3, 5); return <div style={{ position: 'absolute', left: (W - size) / 2 + (1 - p) * -1300, top: y + bob, zIndex: 4 }}><Icon id="car" size={size} /></div>; };
export const carScenes: SceneDef[] = [
  { bg: 'deep', View: () => { const at = useSay(); return <AbsoluteFill><Rain /><Head bg="deep" text="Pergi Ramai, *Takut Kehujanan?*" size={124} mode="swing" /><Drive y={820} delay={4} size={700} /><Tag at={at('booking') - 4} x={220} y={1640} size={68}>Booking Ed Car!</Tag></AbsoluteFill>; } },
  open('car', 'rays', 'circle', 4),
  step('soft', 'left', 'Isi *Jemput Dan Tujuan*', 0, (at) => [{ shot: 'car-jemput' }, { shot: 'car-rute', at: at('tujuannya') - 8, look: boxOf('car-rute', 'ke'), lookAt: at('tujuannya') + 4 }], undefined, 'up'),
  { bg: 'orange', wipe: 'bars', View: () => { const at = useSay(); const from = at('sampai') - 10; return <AbsoluteFill><Head bg="orange" text="Bisa Sampai *6 Orang*" size={138} mode="pop" /><Zoom at={3} shot="car-penumpang" box={{ x: 10, y: 186, w: 370, h: 92 }} y={620} w={960} />
    <div style={{ position: 'absolute', left: 130, top: 1010, width: 820, display: 'flex', flexWrap: 'wrap', gap: 50, zIndex: 4 }}>{Array.from({ length: 6 }, (_, i) => <Person key={i} at={from + i * 4} n={i} />)}</div>{[0, 2, 4].map((i) => <Pop key={i} at={from + i * 4} />)}</AbsoluteFill>; } },
  step('night', 'up', 'Berangkat *Nanti Atau Sekarang*', 1, (at) => [{ shot: 'car-penumpang', look: boxOf('car-penumpang', 'jadwal'), lookAt: at('isi') - 6 }, { shot: 'car-jadwal', at: at('jadwal') + 6, look: boxOf('car-jadwal', 'jadwal') }], (at) => <><Zoom at={at('jemput') + 2} shot="car-jadwal" box={{ x: 10, y: 286, w: 370, h: 96 }} y={1000} /><Tag at={at('sekarang') - 4} x={130} y={1700} size={52}>Sekarang? Kosongkan Saja</Tag></>, 'fade'),
  step('streets', 'diagonal', 'Cek Ongkos, *Buat Pesanan*', 2, (at) => done(at, 'car'), cheer, 'up'),
  { bg: 'deep', wipe: 'iris', View: () => <AbsoluteFill><Photo src="lamongan-kota.jpg" position="65% 50%" /><Head bg="night" text="Duduk Nyaman, *Sampai Tujuan*" size={128} mode="rise" /><Drive y={1080} delay={2} size={600} /></AbsoluteFill> },
  { bg: 'night', wipe: 'drop', View: yuk('Yuk, *Booking Ed Car!*', 'right', 'ed') },
];
const Person: FC<{ at: number; n: number }> = ({ at, n }) => { const p = usePop(at, 9); const shirt = [color.primary, '#fff', color.primary, color.lavender, '#FFD27A', '#fff'][n]; return <svg width={240} height={270} viewBox="0 0 120 135" style={{ transform: `scale(${p})`, filter: 'drop-shadow(0 12px 16px rgb(20 4 45 / 28%))' }}><path d="M14 132c0-34 18-54 46-54s46 20 46 54z" fill={shirt} /><circle cx={60} cy={44} r={30} fill={['#F5C79B', '#E8B184', '#F8D4AE'][n % 3]} /><path d="M29 44c-3-28 14-40 31-40s34 12 31 40c-8-12-16-17-31-17s-23 5-31 17z" fill={color.ink} /><path d="M50 54q10 9 20 0" fill="none" stroke={color.ink} strokeWidth={3.500} strokeLinecap="round" /><circle cx={49} cy={43} r={3} fill={color.ink} /><circle cx={71} cy={43} r={3} fill={color.ink} /></svg>; };

// ---- Ed Random -----------------------------------------------------------------------------------

export const randomScenes: SceneDef[] = [
  { bg: 'orange', View: () => { const at = useSay(); const frame = useCurrentFrame(); const shake = Math.sin(frame * 1.3) * (frame % 34 < 14 ? 5 : 0); return <AbsoluteFill><Head bg="orange" text="Elpiji Habis, *Tidak Bisa Pasang?*" size={124} mode="rise" /><Fly x={290} y={760} delay={4} dy={-900} spin={30} z={4}><div style={{ transform: `rotate(${shake}deg)`, transformOrigin: '50% 100%' }}><Gas size={500} /></div></Fly>{['?', '?', '?'].map((mark, i) => <Fly key={i} x={[120, 830, 800][i]} y={[880, 760, 1160][i]} delay={14 + i * 6} dy={200} spin={60} rest={[-14, 10, 18][i]} phase={i}><div style={{ fontSize: [220, 260, 180][i], fontWeight: 800, color: i === 1 ? '#fff' : color.primary, lineHeight: 1 }}>{mark}</div></Fly>)}<Tag at={at('panggil') - 4} x={180} y={1660} size={66} bg="#fff">Panggil Ed Random!</Tag></AbsoluteFill>; } },
  open('random', 'deep', 'up', 1),
  step('soft', 'circle', 'Pilih Saran, *Atau Tulis Sendiri*', 2, (at) => [{ shot: 'random-saran', tap: boxOf('random-saran', 'saran'), lookAt: at('saran') - 4, tapAt: at('bantuannya') + 4 }, { shot: 'random-isi', at: at('bantuannya') + 10, look: boxOf('random-isi', 'isi'), lookAt: at('tulis') }], (at) => <Zoom at={at('atau') - 2} shot="random-isi" box={{ x: 28, y: 280, w: 184, h: 188 }} y={1130} w={580} />, 'fade'),
  step('streets', 'left', 'Isi *Lokasi Bantuan*', 0, () => [{ shot: 'random-lokasi', look: boxOf('random-lokasi', 'alamat'), lookAt: 14 }]),
  step('rays', 'bars', 'Sekarang Atau *Dijadwalkan*', 3, (at) => [{ shot: 'random-jadwal', look: boxOf('random-jadwal', 'jadwal'), lookAt: at('isi') - 6 }, { shot: 'random-jadwal-isi', at: at('jadwalnya') + 2 }], (at) => <><Zoom at={at('jadwalnya') + 6} shot="random-jadwal-isi" box={{ x: 10, y: 296, w: 370, h: 96 }} y={930} side={-1} /><Tag at={at('secepatnya') - 8} x={130} y={1700} size={52}>Kosong = Secepatnya</Tag></>, 'fade'),
  step('soft', 'diagonal', 'Cek Biaya, *Buat Pesanan*', 1, (at) => done(at, 'random'), cheer),
  { bg: 'night', wipe: 'iris', View: () => { const at = useSay(); return <AbsoluteFill><Head bg="night" text="Urusan Kecil, *Biar Cak Ed*" size={138} mode="pop" /><Mascot height={1000} x={80} y={810} from="left" delay={4} /><Fly x={620} y={1060} delay={10} dx={600} dy={0} spin={40} rest={6} z={5}><Gas size={330} /></Fly><div style={{ position: 'absolute', left: 860, top: 1010, zIndex: 6 }}><Fly x={0} y={0} delay={at('bantu') - 4} dy={0} spin={-180}><Check size={170} /></Fly></div><Cheer at={at('bantu') - 4} /></AbsoluteFill>; } },
  { bg: 'rays', wipe: 'drop', View: yuk('Yuk, *Coba Ed Random!*', 'left', 'ed') },
];

// ---- Tarik/Setor Tunai ---------------------------------------------------------------------------

/** Uang berpindah dari kiri ke kanan. */
const Flow: FC<{ from: number; left: string; right: string; y: number }> = ({ from, left, right, y }) => {
  const frame = useCurrentFrame();
  const label = (text: string, x: number, at: number) => <Fly x={x} y={y + 250} delay={at} dy={200} spin={0}><div style={{ width: 380, textAlign: 'center', background: '#fff', color: color.ink, borderRadius: 34, padding: '24px 10px', fontSize: 44, fontWeight: 800 }}>{text}</div></Fly>;
  return <>{label(left, 60, from)}{label(right, 640, from + 6)}{[0, 1, 2, 3].map((i) => { const p = interpolate((frame - from - i * 9) % 60, [0, 40], [0, 1], clamp); return frame < from + i * 9 ? null : <div key={i} style={{ position: 'absolute', left: 130 + p * 590, top: y + 40 - Math.sin(p * Math.PI) * 180, zIndex: 5, opacity: Math.min(1, Math.sin(p * Math.PI) * 4), transform: `rotate(${-14 + p * 28}deg)` }}><Cash w={240} /></div>; })}</>;
};
const bank = (bg: BgKind, wipe: Wipe, title: string, shot: 'tunai-setor' | 'tunai-tarik', box: 'setor' | 'tarik', crop: Box, word: string, sides: [string, string]): SceneDef => ({ bg, wipe, View: () => {
  const at = useSay();
  return <AbsoluteFill><Head bg={bg} text={title} size={150} mode="pop" /><div style={{ position: 'absolute', inset: 0, transform: 'translateY(-10px)' }}><Zoom at={4} shot={shot} box={{ x: 28, y: 86, w: 334, h: 92 }} y={390} w={920} /><Zoom at={at(word) - 6} shot={shot} box={crop} y={720} w={920} side={-1} /></div><Flow from={at(box === 'setor' ? 'mengambil' : 'transfer') - 4} left={sides[0]} right={sides[1]} y={1410} /></AbsoluteFill>;
} });
export const tunaiScenes: SceneDef[] = [
  { bg: 'night', View: () => { const at = useSay(); return <AbsoluteFill><Head bg="night" text="Butuh Uang Tunai, *ATM Jauh?*" size={132} mode="pop" />{[0, 1, 2, 3, 4, 5].map((i) => <Fly key={i} x={[60, 640, 110, 690, 30, 610][i]} y={[730, 690, 1040, 1000, 1360, 1410][i]} delay={4 + i * 4} dy={-1100} spin={90} rest={[-16, 12, 10, -12, -6, 18][i]} phase={i}><Cash w={360} /></Fly>)}<Fly x={300} y={870} delay={10} dy={600} spin={-30} z={5}><Icon id="tunai" size={480} /></Fly><Tag at={at('panggil') - 4} x={170} y={1660} size={66}>Panggil Cak Ed Aja!</Tag></AbsoluteFill>; } },
  open('tunai', 'orange', 'bars', 0),
  step('soft', 'left', 'Alamat, Lalu *Jenisnya*', 4, (at) => [{ shot: 'tunai-alamat', look: boxOf('tunai-alamat', 'alamat'), lookAt: at('alamat') }, { shot: 'tunai-jenis', at: at('lalu') }], (at) => <Zoom at={at('jenis') - 4} shot="tunai-jenis" box={{ x: 28, y: 86, w: 334, h: 92 }} y={1000} />, 'up'),
  bank('deep', 'circle', '*Setor* Tunai', 'tunai-setor', 'setor', { x: 28, y: 276, w: 334, h: 192 }, 'ditransfer', ['Dari Rumah', 'Ke Rekening']),
  bank('orange', 'diagonal', '*Tarik* Tunai', 'tunai-tarik', 'tarik', { x: 28, y: 276, w: 334, h: 92 }, 'rekening', ['Kamu Transfer', 'Uang Diantar']),
  step('streets', 'up', 'Biaya *Kelihatan Dulu*', 1, () => [{ shot: 'tunai-ongkir' }], (at) => <Zoom at={at('biaya') - 10} shot="tunai-ongkir" box={pad(boxOf('tunai-ongkir', 'biaya'), 18, 42)} y={1050} />),
  { bg: 'soft', wipe: 'iris', View: () => { const at = useSay(); const frame = useCurrentFrame(); const p = usePop(2, 10); const row = (when: number, y: number, side: number, good: boolean, text: string) => frame > when - 2 ? <Fly x={70} y={y} delay={when} dx={side * 900} dy={0} spin={side * 10}><Card style={{ width: 940, boxSizing: 'border-box', display: 'flex', alignItems: 'center', gap: 36, fontSize: 58, fontWeight: 800, lineHeight: 1.2 }}>{good ? <Check size={130} bg="#1E7F4F" ink="#fff" /> : <svg width={130} height={130} viewBox="0 0 24 24" style={{ flex: 'none' }}><circle cx={12} cy={12} r={12} fill="#C4243B" /><path d="M7.500 7.500l9 9M16.500 7.500l-9 9" stroke="#fff" strokeWidth={2.600} strokeLinecap="round" /></svg>}<span>{text}</span></Card></Fly> : null; return <AbsoluteFill><Head bg="soft" text="Ingat, *Biar Aman*" size={136} w={760} mode="swing" /><svg width={420} height={480} viewBox="0 0 100 114" style={{ position: 'absolute', left: 330, top: 520, transform: `scale(${p})`, filter: 'drop-shadow(0 26px 30px rgb(20 4 45 / 30%))' }}><path d="M50 4L94 20V54c0 30-20 48-44 56C26 102 6 84 6 54V20z" fill={color.primary} /><path d="M50 4L94 20V54c0 30-20 48-44 56z" fill={color.glow} /><rect x={32} y={50} width={36} height={30} rx={6} fill={color.accent} /><path d="M39 50V41a11 11 0 0 1 22 0v9" fill="none" stroke="#fff" strokeWidth={6} /></svg>{row(at('transfer') - 6, 1090, -1, true, 'Transfer Ke Rekening Di Website')}{row(at('jangan') - 6, 1390, 1, false, 'Jangan Berikan Kode WhatsApp')}<Pop at={at('transfer') - 6} volume={0.6} /><Pop at={at('jangan') - 6} volume={0.6} /></AbsoluteFill>; } },
  { bg: 'night', wipe: 'left', View: () => <AbsoluteFill><Head bg="night" text="Diurus *Dari Rumah*" size={146} mode="pop" /><Mascot height={1000} x={560} y={810} from="right" delay={0} /><Sheet z={2}><House x={320} y={1560} at={4} s={1.700} /></Sheet><Fly x={150} y={840} delay={10} dy={-600} spin={60} rest={-10} z={5}><Cash w={340} /></Fly></AbsoluteFill> },
  { bg: 'rays', wipe: 'circle', View: yuk('Yuk, Coba *Tarik Setor Tunai!*', 'right', 'tarik') },
];

import type { FC, ReactNode } from 'react';
import { AbsoluteFill, Easing, Img, Sequence, interpolate, staticFile, useCurrentFrame } from 'remotion';
import { color } from '../theme';
import { Sfx, clamp } from '../Tutorial';
import { AddressBar, At, Bubble, Check, Confetti, Crop, Fly, H, Mascot, Phone, Title, W, WaIcon, boxOf, pick, useBob, usePop } from './kit';
import { Pop, useSay, type SceneDef } from './engine';
import { Chip, Draw, End, Icon, Sheet, useMove } from './parts';

/** Kartu pos dengan foto Lamongan Kota. */
export const Postcard: FC<{ src: string; w: number; h: number; label?: string; position?: string }> = ({ src, w, h, label, position = '50% 50%' }) => {
  const frame = useCurrentFrame();
  return (
    <div style={{ width: w, background: '#fff', padding: 22, paddingBottom: label ? 0 : 22, borderRadius: 34, boxShadow: '0 40px 80px rgb(20 4 45 / 45%)' }}>
      <div style={{ height: h, borderRadius: 18, overflow: 'hidden' }}><Img src={staticFile('foto/' + src)} style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: position, transform: `scale(${1.05 + frame * 0.0009})` }} /></div>
      {label ? <div style={{ color: color.ink, fontSize: 46, fontWeight: 800, textAlign: 'center', padding: '20px 0 24px' }}>{label}</div> : null}
    </div>
  );
};

/** Jendela peramban berisi beranda asli. */
const Browser: FC<{ w: number; h: number }> = ({ w, h }) => (
  <div style={{ width: w, height: h, borderRadius: 40, overflow: 'hidden', background: '#fff', boxShadow: '0 50px 90px rgb(20 4 45 / 45%)' }}>
    <div style={{ height: 96, background: '#EFE8FA', display: 'flex', alignItems: 'center', gap: 16, padding: '0 34px' }}>{['#F59B46', '#CDB8F0', '#51159B'].map((c) => <div key={c} style={{ width: 26, height: 26, borderRadius: 13, background: c }} />)}<div style={{ marginLeft: 20, flex: 1, height: 58, borderRadius: 29, background: '#fff', color: color.primary, fontSize: 34, fontWeight: 800, lineHeight: '58px', paddingLeft: 30 }}>app.caked.id</div></div>
    <Img src={staticFile('shots/sosialisasi/beranda.png')} style={{ width: w, display: 'block' }} />
  </div>
);

const Hello: FC = () => {
  const at = useSay();
  const p = usePop(at('punya') - 8, 13);
  return (
    <AbsoluteFill>
      <At y={170}><Title text="Warga Lamongan Kota," size={62} ink={color.lavender} /><Title text="Cak Ed Punya *Website!*" size={124} delay={6} mode="swing" style={{ marginTop: 16 }} /></At>
      <Fly x={60} y={620} delay={4} dx={-900} dy={100} spin={-30} rest={-6}><Postcard src="lamongan-kota.jpg" w={760} h={520} label="Lamongan Kota" /></Fly>
      <div style={{ position: 'absolute', left: 330, top: 990, transform: `translateY(${(1 - p) * 1100}px) rotate(${(1 - p) * 26 + 3}deg)`, zIndex: 4 }}><Browser w={680} h={860} /></div>
      <Mascot height={600} x={40} y={1270} from="left" delay={at('sekarang')} />
      <Pop at={at('punya') - 8} volume={0.7} />
    </AbsoluteFill>
  );
};

const Type: FC = () => {
  const at = useSay();
  const no = at('perlu');
  return (
    <AbsoluteFill>
      <At y={190}><Title text="Buka Dari HP Kamu" size={92} mode="rise" ink={color.ink} align="center" /></At>
      <div style={{ position: 'absolute', left: 75, top: 400, zIndex: 6 }}><AddressBar w={930} delay={at('app') - 14} speed={4} /></div>
      <Phone y={650} w={630} from="below" delay={at('dari') - 8} tilt={[26, 0, 0]} screens={[{ shot: 'beranda' }]} />
      <div style={{ position: 'absolute', left: 130, top: 1540, zIndex: 6 }}><Chip at={no - 4} size={56} bg="#fff" tilt={-3}><Check size={76} bg={color.primary} ink="#fff" />Tanpa Pasang Aplikasi</Chip></div>
      <Pop at={no - 4} />
    </AbsoluteFill>
  );
};

/** Empat layanan muncul saat disebut, lalu masuk ke satu halaman. */
const Services: FC = () => {
  const at = useSay();
  const frame = useCurrentFrame();
  const all = at('semuanya');
  const p = useMove(all - 2, all + 14);
  const list = [['food', 'Makan', 'makan', 90, 520], ['shop', 'Belanja', 'belanja', 570, 640], ['bike', 'Antar Jemput', 'antar', 90, 1080], ['send', 'Kirim Barang', 'kirim', 570, 1200]] as const;
  return (
    <AbsoluteFill>
      <At y={170}>{frame < all ? <Title text="Mau Apa *Hari Ini?*" size={128} mode="pop" ink={color.ink} mark={color.primary} markInk="#fff" /> : <Title key="b" text="Semua Di *Satu Halaman*" size={116} mode="pop" ink={color.ink} mark={color.primary} markInk="#fff" delay={all} />}</At>
      {list.map(([id, label, word, x, y], i) => {
        const tile = pick('beranda', 'tiles', i);
        const k = 620 / 390;
        const tx = 230 + tile.x * k - 60; const ty = 560 + tile.y * k - 60;
        return (
          <div key={id} style={{ position: 'absolute', left: x + (tx - x) * p, top: y + (ty - y) * p, transform: `scale(${1 - p * 0.72})`, transformOrigin: '30% 30%', opacity: 1 - Math.max(0, p - 0.85) * 6.6, zIndex: 5 }}>
            <Fly x={0} y={0} delay={at(word) - 4} dy={400} spin={i % 2 ? 40 : -40} phase={i}><div style={{ width: 420, textAlign: 'center' }}><Icon id={id} size={330} style={{ margin: '0 auto' }} /><div style={{ fontSize: 58, fontWeight: 800, marginTop: 20, opacity: 1 - p }}>{label}</div></div></Fly>
            <Pop at={at(word) - 4} />
          </div>
        );
      })}
      {frame > all - 6 ? <Phone y={560} w={620} from="drop" delay={all - 4} screens={[{ shot: 'beranda', look: boxOf('beranda', 'layanan'), lookAt: all + 18 }]} /> : null}
    </AbsoluteFill>
  );
};

/** Kamera bergeser melewati tiga HP. */
const Steps: FC = () => {
  const at = useSay();
  const frame = useCurrentFrame();
  const a = at('menunya') - 10; const b = at('buat') - 8;
  const x = interpolate(frame, [a, a + 14, b, b + 14], [0, 1, 1, 2], { ...clamp, easing: Easing.inOut(Easing.cubic) });
  const steps = ['Pilih Toko', 'Pilih Menu', 'Buat Pesanan'];
  return (
    <AbsoluteFill>
      <div style={{ position: 'absolute', inset: 0, transform: `translateX(${-x * W}px)` }}>
        {steps.map((step, i) => (
          <div key={step} style={{ position: 'absolute', left: i * W, width: W, height: H }}>
            <div style={{ position: 'absolute', left: 80, top: 170, display: 'flex', alignItems: 'center', gap: 40 }}><div style={{ width: 200, height: 200, borderRadius: 100, background: color.accent, color: color.ink, fontSize: 140, fontWeight: 800, textAlign: 'center', lineHeight: '200px', transform: `rotate(${(x - i) * 180}deg)` }}>{i + 1}</div><div style={{ fontSize: 100, fontWeight: 800, letterSpacing: -2 }}>{step}</div></div>
          </div>
        ))}
        <svg width={W * 3} height={H} style={{ position: 'absolute' }}><path d={`M-100 1500 C400 1200 700 1800 1080 1500 S1900 1200 2160 1500 S3000 1700 3400 1400`} fill="none" stroke={color.accent} strokeWidth={16} strokeDasharray="4 46" strokeLinecap="round" /></svg>
        <Phone x={210} y={480} w={660} from="right" tilt={[4, -20, 2]} screens={[{ shot: 'jelajah', look: pick('jelajah', 'tiles', 3), lookAt: at('tokonya') }]} />
        <Phone x={W + 210} y={480} w={660} from="flip" delay={a - 6} screens={[{ shot: 'toko', look: boxOf('toko', 'tambah'), lookAt: a + 14 }]} />
        <Phone x={W * 2 + 210} y={480} w={660} from="flip" delay={b - 6} screens={[{ shot: 'checkout-2', look: boxOf('checkout-2', 'pesan'), lookAt: b + 12 }]} />
      </div>
      <Sfx name="click" at={at('tokonya') + 4} volume={0.8} /><Sfx name="click" at={at('menunya') + 6} volume={0.8} /><Sfx name="click" at={at('pesanan') + 2} volume={0.8} />
    </AbsoluteFill>
  );
};

/** Rute dari toko ke rumah; maskot berjalan di sepanjang garis. */
const Ride: FC = () => {
  const at = useSay();
  const end = at('kamu') - 4;
  const p = useMove(4, end);
  const d = 'M190 1620 C520 1660 940 1560 860 1320 S180 1280 240 1060 S640 880 850 960';
  const pt = (t: number) => { const c = [[190, 1620, 520, 1660, 940, 1560, 860, 1320], [860, 1320, 780, 1080, 180, 1280, 240, 1060], [240, 1060, 300, 840, 640, 880, 850, 960]]; const s = Math.min(2, Math.floor(t * 3)); const u = t * 3 - s; const q = c[s]; const v = 1 - u; const m = (i: number) => v * v * v * q[i] + 3 * v * v * u * q[i + 2] + 3 * v * u * u * q[i + 4] + u * u * u * q[i + 6]; return [m(0), m(1)]; };
  const [x, y] = pt(p);
  const home = usePop(end - 4, 8);
  return (
    <AbsoluteFill>
      <At y={170}><Title text="Diantar *Driver Cak Ed*" size={124} mode="rise" /></At>
      <Sheet z={2}><path d={d} fill="none" stroke="#fff" strokeOpacity={0.25} strokeWidth={30} strokeLinecap="round" /><Draw d={d} from={4} to={end} width={30} /></Sheet>
      <div style={{ position: 'absolute', left: 60, top: 1500, zIndex: 3 }}><Icon id="food" size={230} /></div>
      <div style={{ position: 'absolute', left: 790, top: 700, zIndex: 3, transform: `scale(${0.7 + home * 0.3})` }}><svg width={250} height={250} viewBox="0 0 24 24"><path d="M12 2L1.500 11.500h3V22h15V11.500h3z" fill="#fff" stroke={color.accent} strokeWidth={1.200} strokeLinejoin="round" /><rect x={9.500} y={14} width={5} height={8} rx={1} fill={color.accent} /></svg></div>
      <Img src={staticFile('rider.png')} style={{ position: 'absolute', height: 460, left: x - 160, top: y - 400, zIndex: 4, transform: `rotate(${Math.sin(p * 18) * 6}deg)` }} />
      {p >= 0.99 ? <Confetti from={end} y={900} count={40} /> : null}
      <div style={{ position: 'absolute', left: 340, top: 1720, zIndex: 5 }}><Chip at={end} size={48}>Sampai Ke Tempat Kamu</Chip></div>
      <Sfx name="done" at={end} volume={0.5} />
    </AbsoluteFill>
  );
};

/** Percakapan contoh: order lewat WhatsApp seperti biasa. */
const Chat: FC = () => {
  const at = useSay();
  return (
    <AbsoluteFill>
      <At y={170}><Title text="Order Lewat *WhatsApp* Tetap Bisa" size={104} mode="swing" ink={color.ink} mark="#25D366" /></At>
      <Fly x={210} y={600} delay={at('suka') - 4} dx={600} dy={60} spin={8}><Bubble mine w={790}>Halo Cak Ed, mau pesan nasi ayam sayur 2 dari Warung Bu Ani, diantar ke Jetis ya.</Bubble></Fly>
      <Fly x={80} y={960} delay={at('tenang')} dx={-600} dy={60} spin={-8} phase={2}><Bubble w={700}>Siap, Kak! Pesanannya kami proses, ya.</Bubble></Fly>
      <Fly x={600} y={1240} delay={at('tetap')} dy={600} spin={30} rest={-8} phase={3}><WaIcon size={400} /></Fly>
      <Mascot height={680} x={90} y={1200} from="left" delay={at('order')} />
      <Pop at={at('suka') - 4} /><Pop at={at('tenang')} /><Pop at={at('tetap')} volume={0.6} />
    </AbsoluteFill>
  );
};

/** Layar terbagi dua, lalu menyatu di logo. */
const Both: FC = () => {
  const at = useSay();
  const frame = useCurrentFrame();
  const l = usePop(3, 14); const r = usePop(at('whatsapp') - 5, 14); const join = at('sama-sama');
  const p = useMove(join - 2, join + 10);
  const bob = useBob(18, 8);
  return (
    <AbsoluteFill>
      <div style={{ opacity: 1 - p }}>
        <div style={{ position: 'absolute', inset: 0, clipPath: `polygon(0 0, 100% 0, 100% 42%, 0 58%)`, background: color.accent, transform: `translateX(${(l - 1) * W}px)` }}><div style={{ position: 'absolute', left: 80, top: 200, color: color.ink, fontSize: 150, fontWeight: 800 }}>Website</div><div style={{ position: 'absolute', left: 100, top: 430 }}><Crop shot="beranda" box={{ x: 0, y: 0, w: 390, h: 190 }} w={880} /></div></div>
        <div style={{ position: 'absolute', inset: 0, clipPath: `polygon(0 58%, 100% 42%, 100% 100%, 0 100%)`, background: '#128C4B', transform: `translateX(${(1 - r) * W}px)` }}><div style={{ position: 'absolute', right: 80, top: 1080, fontSize: 150, fontWeight: 800 }}>WhatsApp</div><div style={{ position: 'absolute', left: 400, top: 1290 + bob }}><WaIcon size={340} /></div></div>
      </div>
      {frame > join - 4 ? <Late from={join - 2}><End title="Yuk, *Pesan Sekarang!*" addr wa at={at('yuk') - join} /></Late> : null}
    </AbsoluteFill>
  );
};
export const Late: FC<{ from: number; children: ReactNode }> = ({ from, children }) => <Sequence from={from}>{children}</Sequence>;

export const websiteScenes: SceneDef[] = [
  { bg: 'night', View: Hello }, { bg: 'orange', wipe: 'circle', View: Type }, { bg: 'soft', wipe: 'left', View: Services }, { bg: 'deep', wipe: 'diagonal', View: Steps },
  { bg: 'streets', wipe: 'up', View: Ride }, { bg: 'soft', wipe: 'iris', View: Chat }, { bg: 'night', wipe: 'bars', View: Both },
];

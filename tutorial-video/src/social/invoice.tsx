import type { FC } from 'react';
import { AbsoluteFill, Img, interpolate, staticFile, useCurrentFrame } from 'remotion';
import { color } from '../theme';
import { Sfx, clamp } from '../Tutorial';
import { At, Bubble, Check, Crop, Fly, Mascot, Phone, Title, W, WaIcon, boxOf, pick, useBob, usePop } from './kit';
import { Pop, useSay, type SceneDef } from './engine';
import { Card, Chip, Draw, End, Sheet, Star, useMove } from './parts';

export const LinkBubble: FC<{ w?: number }> = ({ w = 820 }) => <Bubble w={w}>Halo Rina, berikut invoice pesanan Anda di Cak Ed (CED-261229-0051):<br /><span style={{ color: '#027EB5', textDecoration: 'underline' }}>app.caked.id/portal/...</span></Bubble>;

const Hook: FC = () => {
  const at = useSay();
  const frame = useCurrentFrame();
  const shake = frame > at('jangan') && frame < at('jangan') + 24 ? Math.sin(frame * 1.7) * 14 : 0;
  return (
    <AbsoluteFill>
      <At y={170}><Title text="Dapat *Link Invoice* Dari Cak Ed?" size={112} mode="pop" /></At>
      <div style={{ transform: `translateX(${shake}px)` }}><Fly x={90} y={640} delay={6} dy={-900} spin={-14} rest={-3}><div style={{ position: 'relative' }}><LinkBubble w={900} /><div style={{ position: 'absolute', right: -36, top: -50 }}><WaIcon size={140} /></div></div></Fly></div>
      <Mascot height={820} x={320} y={1040} delay={4} />
      <div style={{ position: 'absolute', left: 70, top: 1500, zIndex: 6 }}><Chip at={at('jangan') - 2} size={60} tilt={-6}>Jangan Diabaikan!</Chip></div>
      <div style={{ position: 'absolute', left: 520, top: 1680, zIndex: 6 }}><Chip at={at('banyak') - 2} size={54} bg="#fff" tilt={4}>Banyak Gunanya</Chip></div>
      <Pop at={6} volume={0.7} /><Pop at={at('jangan') - 2} /><Pop at={at('banyak') - 2} />
    </AbsoluteFill>
  );
};

const NODES = ['Tiba Di Outlet', 'Pesanan Diambil', 'Menuju Pelanggan', 'Tiba Di Pelanggan', 'Selesai'];
const Progress: FC = () => {
  const at = useSay();
  const frame = useCurrentFrame();
  const a = 10; const b = at('mana');
  const p = useMove(a, b, 0, 2);
  return (
    <AbsoluteFill>
      <At y={170}><Title text="Pantau *Sudah Sampai Mana*" size={104} mode="rise" /></At>
      <div style={{ position: 'absolute', left: 190, top: 560, width: 18, height: 1080, borderRadius: 9, background: 'rgb(255 255 255 / 22%)' }}><div style={{ width: 18, borderRadius: 9, height: 60 + p * 245, background: color.accent }} /></div>
      {NODES.map((name, i) => { const on = p >= i - 0.05 && i <= 2; return <div key={name} style={{ position: 'absolute', left: 150, top: 560 + i * 245, display: 'flex', alignItems: 'center', gap: 34, zIndex: 3 }}><div style={{ width: 98, height: 98, borderRadius: 49, background: on ? color.accent : color.deep, border: `8px solid ${on ? color.accent : color.lavender}`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{on ? <Check size={82} bg="transparent" /> : null}</div><div style={{ fontSize: on && i === 2 ? 52 : 44, fontWeight: 800, width: 230, lineHeight: 1.1, opacity: on ? 1 : 0.55 }}>{name}</div></div>; })}
      <Phone x={575} y={620} w={480} from="right" tilt={[4, -24, 4]} screens={[{ shot: 'inv-jalan', scroll: [[0, 330]], look: { x: 24, y: 125, w: 342, h: 132 }, lookAt: at('melihat') }]} />
      <Img src={staticFile('rider.png')} style={{ position: 'absolute', height: 230, left: 10, top: 470 + p * 245, zIndex: 5 }} />
      {frame >= 0 && [0, 1, 2].map((i) => <Pop key={i} at={Math.round(a + ((b - a) * i) / 2)} volume={0.35} />)}
    </AbsoluteFill>
  );
};

const Contact: FC = () => {
  const at = useSay();
  const chat = at('chat'); const wa = at('whatsapp');
  const c = usePop(chat - 2, 10); const w = usePop(wa - 2, 10);
  const bob = useBob(14, 10);
  return (
    <AbsoluteFill>
      <At y={170}><Title text="Hubungi Driver *Sekali Ketuk*" size={108} mode="swing" ink={color.ink} mark={color.primary} markInk="#fff" /></At>
      <Fly x={50} y={600} delay={4} dx={-1100} dy={0} spin={-10}><Crop shot="inv-jalan" box={pick('inv-jalan', 'cards', 1)} w={980} radius={44} /></Fly>
      <Sheet z={2}><Draw d="M230 960 C230 1130 270 1130 280 1200" from={chat - 10} to={chat} stroke={color.primary} /><Draw d="M470 960 C470 1100 760 1080 790 1200" from={wa - 10} to={wa} stroke="#1E7F4F" /></Sheet>
      <div style={{ position: 'absolute', left: 70, top: 1190 + bob, width: 440, transform: `scale(${c})`, zIndex: 4 }}><Card style={{ padding: 40, textAlign: 'center', background: color.primary, color: '#fff' }}><svg width={200} height={200} viewBox="0 0 24 24"><path d="M4 3h16a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H9l-5 4v-4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" fill={color.accent} /><path d="M7 8.500h10M7 12.500h6" stroke={color.primary} strokeWidth={1.800} strokeLinecap="round" /></svg><div style={{ fontSize: 56, fontWeight: 800, lineHeight: 1.1, marginTop: 16 }}>Chat Dengan Driver</div></Card></div>
      <div style={{ position: 'absolute', left: 570, top: 1190 - bob, width: 440, transform: `scale(${w})`, zIndex: 4 }}><Card style={{ padding: 40, textAlign: 'center' }}><div style={{ display: 'flex', justifyContent: 'center' }}><WaIcon size={200} /></div><div style={{ fontSize: 56, fontWeight: 800, lineHeight: 1.1, marginTop: 24 }}>WhatsApp Driver</div></Card></div>
      <Sfx name="click" at={chat - 2} volume={0.9} /><Sfx name="click" at={wa - 2} volume={0.9} />
    </AbsoluteFill>
  );
};

/** Rincian tagihan asli keluar dari celah printer. */
const Bill: FC = () => {
  const at = useSay();
  const frame = useCurrentFrame();
  const stops = [6, at('ongkos'), at('biaya'), at('totalnya')];
  const y = interpolate(frame, [stops[0], stops[0] + 8, stops[1], stops[1] + 8, stops[2], stops[2] + 8, stops[3], stops[3] + 8], [0, 0.16, 0.16, 0.4, 0.4, 0.57, 0.57, 1], clamp);
  const box = { x: 16, y: 880, w: 358, h: 283 };
  const h = (box.h * 860) / box.w;
  const total = usePop(stops[3] + 6, 9);
  return (
    <AbsoluteFill>
      <At y={170}><Title text="Tagihannya *Jelas*" size={130} mode="pop" /></At>
      <div style={{ position: 'absolute', left: 60, top: 560, width: 960, height: 130, borderRadius: 40, background: color.glow, boxShadow: '0 30px 60px rgb(0 0 0 / 40%)', zIndex: 3 }}><div style={{ position: 'absolute', left: 40, right: 40, bottom: 30, height: 26, borderRadius: 13, background: color.deep }} /></div>
      <div style={{ position: 'absolute', left: 110, top: 645, width: 860, height: h * y, overflow: 'hidden', zIndex: 4 }}><div><Crop shot="inv-jalan" box={box} w={860} radius={0} shadow={false} /></div></div>
      <Fly x={150} y={1420} delay={stops[3] + 4} dy={600} spin={-20} rest={-4} z={6}><div style={{ transform: `scale(${0.8 + total * 0.2})`, background: color.accent, color: color.ink, borderRadius: 60, padding: '44px 70px', fontSize: 130, fontWeight: 800, letterSpacing: -4 }}>Rp 20.000</div></Fly>
      {stops.slice(1).map((s) => <Sfx key={s} name="typing" at={s} length={9} volume={0.6} />)}
    </AbsoluteFill>
  );
};

const RateSave: FC = () => {
  const at = useSay();
  const stars = at('bintang') - 4; const save = at('unduh') - 4;
  const p = useMove(save, save + 12);
  const frame = useCurrentFrame();
  const drop = usePop(at('gambar') - 6, 10);
  return (
    <AbsoluteFill>
      <At y={170}>{frame < save + 4 ? <Title text="Beri *Bintang*" size={150} mode="pop" ink={color.primary} align="center" /> : <Title key="s" text="Lalu *Unduh* Invoicenya" size={118} mode="pop" ink={color.primary} align="center" delay={save + 4} />}</At>
      <div style={{ position: 'absolute', left: 55, top: 560 - p * 60, display: 'flex', gap: 10, zIndex: 4, transform: `scale(${1 - p * 0.35})` }}>{[0, 1, 2, 3, 4].map((i) => <Star key={i} size={186} at={stars + i * 4} />)}</div>
      {[0, 1, 2, 3, 4].map((i) => <Pop key={i} at={stars + i * 4} volume={0.35} />)}
      <Phone x={80} y={810} w={540} from="left" tilt={[4, 20, -4]} screens={[{ shot: 'nilai-5', look: { x: 90, y: 598, w: 210, h: 44 }, lookAt: save + 2 }]} />
      <div style={{ position: 'absolute', left: 560, top: 900, zIndex: 6, opacity: Math.min(1, drop * 2), transform: `translateY(${(1 - drop) * -300}px) rotate(${6 - (1 - drop) * 30}deg)` }}><div style={{ background: '#fff', padding: 20, borderRadius: 30, boxShadow: '0 40px 70px rgb(20 4 45 / 40%)' }}><Crop shot="inv-siap" box={{ x: 0, y: 0, w: 390, h: 540 }} w={400} radius={14} shadow={false} /></div></div>
      <div style={{ position: 'absolute', left: 620, top: 1590, zIndex: 7 }}><Chip at={at('gambar')} size={50} bg={color.primary} ink="#fff">Gambar JPG</Chip></div>
      <Sfx name="click" at={save + 4} volume={0.9} /><Pop at={at('gambar') - 6} />
    </AbsoluteFill>
  );
};

/** Kartu riwayat bertumpuk melengkung, disusul kartu gratis ongkir. */
const Records: FC = () => {
  const at = useSay();
  const frame = useCurrentFrame();
  const slide = frame * 3.2;
  const bonus = at('gratis') - 4;
  return (
    <AbsoluteFill>
      <At y={170}><Title text="Riwayat Dan *Gratis Ongkir*" size={112} mode="rise" /></At>
      <div style={{ position: 'absolute', left: 0, top: 560, width: W, height: 780, overflow: 'hidden', WebkitMaskImage: 'linear-gradient(transparent, #000 12%, #000 86%, transparent)' }}>
        {Array.from({ length: 10 }, (_, i) => { const y = 120 + i * 268 - slide * 1.6; const k = (y - 300) / 400; return <div key={i} style={{ position: 'absolute', left: 90 + k * k * 90, top: y, transform: `rotate(${k * 4}deg)` }}><Crop shot="riwayat" box={pick('riwayat', 'parts', i)} w={880} radius={36} /></div>; })}
      </div>
      <Fly x={60} y={1230} delay={bonus} dy={700} spin={12} rest={-2} z={6}><Crop shot="inv-sebagian" box={boxOf('inv-sebagian', 'reward')} w={960} radius={44} /></Fly>
      <Pop at={bonus} volume={0.6} />
    </AbsoluteFill>
  );
};

/** Peringatan: gembok menutup di depan gelembung link. */
const Safe: FC = () => {
  const at = useSay();
  const frame = useCurrentFrame();
  const lock = at('khusus'); const code = at('kode') - 6;
  const s = usePop(lock, 9); const shut = useMove(lock + 6, lock + 12);
  const p = useMove(code - 6, code + 8);
  return (
    <AbsoluteFill>
      <At y={170}>{frame < code ? <Title text="Link Ini *Khusus Kamu*" size={124} mode="pop" ink={color.ink} mark={color.primary} markInk="#fff" /> : <Title key="k" text="Kode WhatsApp *Rahasia*" size={124} mode="pop" ink={color.ink} mark={color.primary} markInk="#fff" delay={code} />}</At>
      <div style={{ position: 'absolute', inset: 0, transform: `translateX(${-p * W}px)` }}>
        <Fly x={130} y={620} delay={2} dx={900} dy={0} spin={8} rest={3}><LinkBubble /></Fly>
        <div style={{ position: 'absolute', left: 330, top: 940, transform: `scale(${s})`, zIndex: 6 }}><svg width={420} height={500} viewBox="0 0 84 100"><path d={`M22 46V30a20 20 0 0 1 40 0v16`} fill="none" stroke={color.primary} strokeWidth={10} strokeLinecap="round" transform={`translate(0 ${-12 + shut * 12})`} /><rect x={8} y={42} width={68} height={52} rx={12} fill="#fff" /><circle cx={42} cy={64} r={7} fill={color.primary} /><rect x={39} y={66} width={6} height={14} rx={3} fill={color.primary} /></svg></div>
        {frame > at('disebar') - 6 ? <div style={{ position: 'absolute', left: 230, top: 1560, zIndex: 7 }}><Chip at={at('disebar') - 4} size={64} bg="#fff" tilt={-3}>Jangan Disebar</Chip></div> : null}
      </div>
      <div style={{ position: 'absolute', inset: 0, transform: `translateX(${(1 - p) * W}px)` }}>
        <div style={{ position: 'absolute', left: 62, top: 860, display: 'flex', gap: 18 }}>{[...'••••••'].map((dot, i) => <div key={i} style={{ width: 146, height: 210, borderRadius: 34, background: color.primary, color: '#fff', fontSize: 150, fontWeight: 800, textAlign: 'center', lineHeight: '200px', boxShadow: `0 16px 0 ${color.deep}`, transform: `translateY(${Math.sin(frame / 6 + i) * 14}px)` }}>{dot}</div>)}</div>
        <div style={{ position: 'absolute', left: 110, top: 1290 }}><Chip at={at('siapa') - 6} size={56} bg="#fff" tilt={2}>Jangan Beri Ke Siapa Pun</Chip></div>
      </div>
      <Pop at={lock} volume={0.7} /><Sfx name="click" at={lock + 11} volume={0.9} /><Pop at={at('disebar') - 4} /><Pop at={at('siapa') - 6} />
    </AbsoluteFill>
  );
};

const Help: FC = () => {
  const at = useSay();
  const p = usePop(at('butuh') - 4, 10);
  return <End title="Ada Kendala? *Kami Bantu!*" cta="Cak Ed Siap Membantu" at={at('siap') - 4} terms={at('syarat')} side="left"><div style={{ position: 'absolute', left: 60, top: 700, transform: `scale(${p})`, zIndex: 6 }}><Crop shot="nilai-1" box={{ x: 16, y: 534, w: 358, h: 44 }} w={960} radius={34} /></div><Sfx name="click" at={at('butuh') + 6} volume={0.9} /></End>;
};
export const invoiceScenes: SceneDef[] = [
  { bg: 'rays', View: Hook }, { bg: 'deep', wipe: 'left', View: Progress }, { bg: 'orange', wipe: 'circle', View: Contact }, { bg: 'streets', wipe: 'drop', View: Bill },
  { bg: 'soft', wipe: 'diagonal', View: RateSave }, { bg: 'night', wipe: 'up', View: Records }, { bg: 'orange', wipe: 'iris', View: Safe }, { bg: 'night', wipe: 'bars', View: Help },
];

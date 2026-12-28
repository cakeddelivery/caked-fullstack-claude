import type { FC } from 'react';
import { AbsoluteFill, interpolate, useCurrentFrame } from 'remotion';
import { color } from '../theme';
import { Sfx, clamp } from '../Tutorial';
import { At, Bubble, Check, Confetti, Crop, Fly, Mascot, Phone, Title, WaIcon, boxOf, pick, useBob, usePop } from './kit';
import { Pop, useSay, type SceneDef } from './engine';
import { Card, Chip, Draw, End, Icon, Sheet, Star, useMove } from './parts';

/* ---------- Rating driver ---------- */
const RateHook: FC = () => {
  const at = useSay();
  const go = at('bintang') - 6;
  return (
    <AbsoluteFill>
      <At y={170}><Title text="Pesanan Sampai? *Beri Bintang!*" size={116} mode="pop" align="center" /></At>
      <Mascot height={880} x={350} y={900} delay={2} />
      {[0, 1, 2, 3, 4].map((i) => { const a = ((200 + 35 * i) * Math.PI) / 180; return <Fly key={i} x={540 + Math.cos(a) * 410 - 100} y={1240 + Math.sin(a) * 450 - 100} delay={go + i * 5} dy={700} spin={-120} rest={(i - 2) * 10} phase={i} z={6}><Star size={200} at={go + i * 5} /></Fly>; })}
      {[0, 1, 2, 3, 4].map((i) => <Pop key={i} at={go + i * 5} volume={0.4} />)}
    </AbsoluteFill>
  );
};
const FindCard: FC = () => {
  const at = useSay();
  const go = at('beri') - 4;
  const p = usePop(go + 6, 12);
  return (
    <AbsoluteFill>
      <At y={170}><Title text="Buka *Link Invoice*" size={128} mode="rise" /></At>
      <Phone x={60} y={530} w={600} from="left" tilt={[4, 18, -3]} screens={[{ shot: 'inv-sebagian', scroll: [[at('invoice'), 0], [go + 6, 640]], look: { x: 16, y: 235, w: 358, h: 285 }, lookAt: go + 6 }]} />
      <div style={{ position: 'absolute', left: 250, top: 1130, transform: `scale(${p})`, transformOrigin: '20% 30%', zIndex: 6 }}><Crop shot="nilai-1" box={{ x: 16, y: 228, w: 358, h: 120 }} w={780} radius={44} /></div>
      <div style={{ position: 'absolute', left: 390, top: 1450, zIndex: 7 }}><Chip at={go + 14} size={50}>Cari Kartu Ini</Chip></div>
      <Pop at={go + 6} volume={0.6} />
    </AbsoluteFill>
  );
};
/** Bintang diketuk satu per satu di layar asli, dan versi besarnya ikut menyala. */
const TapStars: FC = () => {
  const at = useSay();
  const frame = useCurrentFrame();
  const five = at('lima'); const less = at('kurangi');
  return (
    <AbsoluteFill>
      <At y={160}>{frame < less - 3 ? <Title text="Puas? *Beri Lima*" size={128} mode="swing" /> : <Title key="l" text="Kurang Puas? *Kurangi*" size={118} mode="swing" delay={less - 3} />}</At>
      <div style={{ position: 'absolute', left: 65, top: 510, display: 'flex', gap: 10, zIndex: 6 }}>{[0, 1, 2, 3, 4].map((i) => <Star key={i} size={182} at={five - 8 + i * 4} on={frame >= five - 8 + i * 4 && (frame < less + 4 || i < 2)} />)}</div>
      <Phone y={770} w={620} from="below" tilt={[16, 0, 0]} push="fade" screens={[{ shot: 'nilai-1', tap: boxOf('nilai-1', 's5'), lookAt: at('bintangnya') - 4, tapAt: five + 2 }, { shot: 'nilai-5', at: five + 5, tap: boxOf('nilai-5', 's2'), lookAt: less - 8, tapAt: less + 4 }, { shot: 'nilai-2', at: less + 7 }]} />
      {[0, 1, 2, 3, 4].map((i) => <Pop key={i} at={five - 8 + i * 4} volume={0.3} />)}
    </AbsoluteFill>
  );
};
const Reasons: FC = () => {
  const at = useSay();
  const go = at('pilih') - 2;
  const list = ['Driver Lambat', 'Driver Kurang Ramah', 'Masalah Lain Dari Driver'];
  return (
    <AbsoluteFill>
      <At y={170}><Title text="Bintang 1–3? *Pilih Alasannya*" size={108} mode="pop" /></At>
      <Phone x={420} y={560} w={600} from="right" tilt={[4, -20, 3]} screens={[{ shot: 'nilai-2', look: boxOf('nilai-2', 'alasan'), lookAt: go }]} />
      {list.map((text, i) => <Fly key={text} x={50 + i * 22} y={760 + i * 210} delay={go + i * 7} dx={-900} dy={0} spin={-12} rest={i % 2 ? 2 : -3} phase={i} z={6}><div style={{ background: i === 1 ? color.accent : '#fff', color: color.ink, borderRadius: 80, padding: '34px 52px', fontSize: 50, fontWeight: 800, boxShadow: '0 24px 50px rgb(20 4 45 / 40%)', whiteSpace: 'nowrap' }}>{text}</div></Fly>)}
      {list.map((text, i) => <Pop key={text} at={go + i * 7} />)}
      <div style={{ position: 'absolute', left: 70, top: 1690, zIndex: 7 }}><Chip at={at('kurang') - 6} size={48} bg={color.lavender}>Supaya Kami Bisa Memperbaiki</Chip></div>
    </AbsoluteFill>
  );
};
/** Alasan di luar kendali driver memantul di perisai; nilai driver tetap. */
const Shield: FC = () => {
  const at = useSay();
  const frame = useCurrentFrame();
  const list = [['toko', 'Merchant Lama Menyiapkan', 90, -1], ['cuaca', 'Cuaca Atau Jalan', 330, 1], ['ongkir', 'Ongkir Terasa Mahal', 200, -1]] as const;
  const safe = at('nilai') - 6;
  const s = usePop(4, 11); const glow = usePop(safe, 8);
  return (
    <AbsoluteFill>
      <At y={160}><Title text="Bukan Salah Driver? *Nilainya Aman*" size={88} mode="rise" ink={color.primary} /></At>
      <div style={{ position: 'absolute', left: 190, top: 1010, transform: `scale(${s * (1 + glow * 0.06)})`, zIndex: 3 }}><svg width={700} height={780} viewBox="0 0 100 112"><path d="M50 3L94 18v34c0 28-18 46-44 57C24 98 6 80 6 52V18z" fill={color.primary} stroke={color.accent} strokeWidth={5} strokeLinejoin="round" /></svg></div>
      <Mascot height={560} x={390} y={1110} delay={6} />
      {list.map(([word, text, x, dir], i) => { const a = at(word) - 6; const fall = interpolate(frame, [a, a + 10], [0, 1], clamp); const off = interpolate(frame, [a + 11, a + 28], [0, 1], clamp); const rest = 500 + i * 140; return frame < a ? null : <div key={word} style={{ position: 'absolute', left: x - (off < 1 ? Math.sin(off * Math.PI) * 60 * -dir : 0), top: off > 0 ? 930 - (930 - rest) * Math.sin((off * Math.PI) / 2) : -200 + fall * fall * 1130, transform: `rotate(${Math.sin(off * Math.PI) * 12 * dir}deg)`, zIndex: 5, background: '#fff', color: color.ink, border: `6px solid ${color.lavender}`, borderRadius: 70, padding: '26px 46px', fontSize: 48, fontWeight: 800, whiteSpace: 'nowrap', boxShadow: '0 20px 40px rgb(20 4 45 / 22%)' }}>{text}</div>; })}
      {list.map(([word]) => <Pop key={word} at={at(word) + 4} volume={0.6} />)}
      <div style={{ position: 'absolute', left: 125, top: 1720, zIndex: 7 }}><Chip at={safe} size={54}><Check size={68} bg={color.primary} ink="#fff" />Nilai Driver Tidak Turun</Chip></div><Pop at={safe} volume={0.6} />
    </AbsoluteFill>
  );
};
/** Tiga layar berurutan dalam satu HP, dengan nomor langkah di samping. */
const Stepper: FC<{ title: string; steps: [string, string, number][]; screens: Parameters<typeof Phone>[0]['screens']; side: 'left' | 'right' }> = ({ title, steps, screens, side }) => {
  const frame = useCurrentFrame();
  const now = steps.filter(([, , a]) => frame >= a).length - 1;
  return (
    <AbsoluteFill>
      <At y={170}><Title text={title} size={106} mode="swing" /></At>
      <Phone x={side === 'right' ? 420 : 60} y={540} w={600} from={side} tilt={[2, side === 'right' ? -14 : 14, 0]} push="up" screens={screens} />
      <div style={{ position: 'absolute', [side === 'right' ? 'left' : 'right']: 40, top: 700, width: 360, display: 'flex', flexDirection: 'column', gap: 40, zIndex: 5 }}>{steps.map(([n, label], i) => <div key={n} style={{ opacity: i <= now ? 1 : 0.35, transform: `scale(${i === now ? 1.06 : 0.94})`, transformOrigin: side === 'right' ? 'left' : 'right', textAlign: side === 'right' ? 'left' : 'right' }}><div style={{ width: 120, height: 120, borderRadius: 60, background: i <= now ? color.accent : color.glow, color: i <= now ? color.ink : '#fff', fontSize: 72, fontWeight: 800, textAlign: 'center', lineHeight: '120px', display: 'inline-block' }}>{n}</div><div style={{ fontSize: 50, fontWeight: 800, lineHeight: 1.12, marginTop: 14, textAlign: side === 'right' ? 'left' : 'right' }}>{label}</div></div>)}</div>
    </AbsoluteFill>
  );
};
const SendRate: FC = () => {
  const at = useSay();
  const a = at('ketuk'); const b = at('masuk') - 4; const c = at('kode');
  return <Stepper title="Tulis Ulasan, *Lalu Kirim*" side="right" steps={[['1', 'Tulis Ulasan', 0], ['2', 'Ketuk Kirim', a], ['3', 'Kode WhatsApp', b]]} screens={[{ shot: 'nilai-ulasan', look: boxOf('nilai-ulasan', 'ulasan'), lookAt: 10, tap: boxOf('nilai-ulasan', 'kirim'), tapAt: a + 14 }, { shot: 'nilai-nomor', at: b, look: boxOf('nilai-nomor', 'nomor'), lookAt: b + 6 }, { shot: 'nilai-kode', at: Math.max(c, b + 16), look: boxOf('nilai-kode', 'kode'), lookAt: c + 14 }]} />;
};
const Change: FC = () => {
  const at = useSay();
  const one = at('satu') - 4; const seven = at('tujuh') - 4;
  const go = at('diubah');
  const badge = (at0: number, big: string, small: string, x: number, y: number, bg: string, ink: string) => <Fly x={x} y={y} delay={at0} dy={600} spin={-60} rest={x > 500 ? 7 : -7} z={7}><div style={{ width: 400, height: 400, borderRadius: 200, background: bg, color: ink, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', boxShadow: '0 30px 60px rgb(20 4 45 / 45%)' }}><div style={{ fontSize: 200, fontWeight: 800, lineHeight: 0.95 }}>{big}</div><div style={{ fontSize: 48, fontWeight: 800 }}>{small}</div></div></Fly>;
  return (
    <AbsoluteFill>
      <At y={170}><Title text="Bisa *Diubah*" size={150} mode="pop" ink={color.ink} mark={color.primary} markInk="#fff" /></At>
      <Phone y={430} w={620} from="flip" tilt={[0, 0, -3]} push="fade" screens={[{ shot: 'nilai-selesai', tap: boxOf('nilai-selesai', 'ubah'), lookAt: 8, tapAt: go + 4 }, { shot: 'nilai-ubah', at: go + 8 }]} />
      {badge(one, '1x', 'ubah', 70, 1330, color.accent, color.ink)}{badge(seven, '7', 'hari', 610, 1330, '#fff', color.primary)}
      <Pop at={one} volume={0.6} /><Pop at={seven} volume={0.6} />
    </AbsoluteFill>
  );
};
const RateEnd: FC = () => { const at = useSay(); return <End title="Penilaianmu *Berarti!*" cta="Yuk, Beri Bintang" at={at('yuk') - 4}><div style={{ position: 'absolute', left: 80, top: 760, width: 480, display: 'flex', flexWrap: 'wrap', gap: 6 }}>{[0, 1, 2, 3, 4].map((i) => <Star key={i} size={150} at={at('jujur') + i * 5} />)}</div><Confetti from={at('yuk')} y={1100} count={50} /></End>; };

/* ---------- Butuh Bantuan ---------- */
const HelpHook: FC = () => {
  const at = useSay();
  const frame = useCurrentFrame();
  const calm = at('tenang') - 4;
  const p = useMove(calm - 4, calm + 10);
  const list = [['terlambat', 'Pesanan Terlambat', 60, 540, -7], ['bermasalah', 'Barang Bermasalah', 240, 780, 6], ['tagihan', 'Tagihan Tidak Sesuai', 90, 1020, -4]] as const;
  return (
    <AbsoluteFill>
      <At y={170}>{frame < calm ? <Title text="Pesanan Ada *Masalah?*" size={112} mode="swing" /> : <Title key="t" text="Tenang, Ada *Butuh Bantuan!*" size={112} mode="pop" delay={calm} />}</At>
      {list.map(([word, text, x, y, r], i) => <div key={word} style={{ position: 'absolute', left: 0, top: 0, transform: `translateY(${p * (2100 + i * 200)}px) rotate(${p * (i % 2 ? 20 : -20)}deg)`, zIndex: 4 + i }}><Fly x={x} y={y} delay={(i ? at(word) : 6) - 6} dy={-1100} spin={r * 5} rest={r} phase={i}><Card style={{ width: 780, display: 'flex', gap: 30, alignItems: 'center' }}><div style={{ width: 110, height: 110, borderRadius: 55, background: color.accent, fontSize: 84, fontWeight: 800, textAlign: 'center', lineHeight: '108px', flex: 'none' }}>!</div><div style={{ fontSize: 58, fontWeight: 800, lineHeight: 1.1 }}>{text}</div></Card></Fly><Pop at={(i ? at(word) : 6) - 6} /></div>)}
      <Fly x={60} y={620} delay={calm + 4} dx={-1100} dy={0} spin={0} z={8}><Crop shot="bantuan-1" box={{ x: 16, y: 532, w: 358, h: 44 }} w={960} radius={36} /></Fly>
      <Mascot height={960} x={260} y={840} from="right" delay={calm} />
      <Pop at={calm + 4} volume={0.7} />
    </AbsoluteFill>
  );
};
const OpenHelp: FC = () => {
  const at = useSay();
  const go = at('ketuk');
  return (
    <AbsoluteFill>
      <At y={170}><Title text="Di *Invoice* Pesanan Itu" size={118} mode="rise" ink={color.ink} mark={color.primary} markInk="#fff" /></At>
      <Phone y={500} w={680} from="flip" tilt={[8, 14, -2]} push="up" screens={[{ shot: 'inv-sebagian', scroll: [[at('invoice'), 0], [go - 6, 630]] }, { shot: 'bantuan-1', at: go - 4, tap: boxOf('bantuan-1', 'tombol'), lookAt: go, tapAt: at('bantuan') + 6 }, { shot: 'bantuan-2', at: at('bantuan') + 11 }]} />
    </AbsoluteFill>
  );
};
const Kind: FC = () => {
  const list = ['Pesanan Terlambat', 'Barang Bermasalah', 'Masalah Dengan Driver', 'Pembayaran Atau Tagihan', 'Lainnya'];
  const bob = useBob(14, 6);
  return (
    <AbsoluteFill>
      <At y={170}><Title text="1. Pilih *Jenis Masalah*" size={112} mode="pop" /></At>
      <Fly x={50} y={540} delay={2} dx={1000} dy={0} spin={0}><Crop shot="bantuan-3" box={{ x: 22, y: 212, w: 346, h: 60 }} w={980} radius={36} /></Fly>
      {list.map((text, i) => <Fly key={text} x={i % 2 ? 230 : 70} y={780 + i * 175 + (i === 1 ? bob : 0)} delay={8 + i * 5} dx={i % 2 ? 900 : -900} dy={0} spin={i % 2 ? 14 : -14} z={i === 1 ? 6 : 4}><div style={{ width: 780, background: i === 1 ? color.accent : '#fff', color: color.ink, borderRadius: 70, padding: '34px 50px', fontSize: 54, fontWeight: 800, display: 'flex', justifyContent: 'space-between', alignItems: 'center', boxShadow: '0 24px 50px rgb(20 4 45 / 35%)' }}>{text}{i === 1 ? <Check size={70} bg={color.primary} ink="#fff" /> : null}</div></Fly>)}
      {list.map((text, i) => <Pop key={text} at={8 + i * 5} volume={0.35} />)}
    </AbsoluteFill>
  );
};
/** Tiga tujuan bercabang dari satu komplain. */
const Target: FC = () => {
  const at = useSay();
  const frame = useCurrentFrame();
  const a = [at('driver') - 4, at('admin') - 4, at('cak') - 4];
  const warn = at('karena') - 4;
  const note = useMove(at('memengaruhi') - 4, at('memengaruhi') + 14);
  const nodes = [['Driver', 190], ['Admin', 540], ['Cak Ed Delivery', 890]] as const;
  return (
    <AbsoluteFill>
      <At y={170}><Title text="2. Komplain *Untuk Siapa?*" size={112} mode="swing" ink={color.primary} /></At>
      <div style={{ position: 'absolute', left: 290, top: 510, zIndex: 5 }}><Chip at={3} size={64} bg={color.primary} ink="#fff">Komplain Kamu</Chip></div>
      <Sheet z={2}>{nodes.map(([name, x], i) => <Draw key={name} d={`M540 620 C540 760 ${x} 700 ${x} 860`} from={a[i] - 8} to={a[i] + 2} />)}</Sheet>
      {nodes.map(([name, x], i) => <Fly key={name} x={x - 155} y={860} delay={a[i]} dy={400} spin={i ? 20 : -20} phase={i} z={4}><Card style={{ width: 310, height: 380, padding: 26, textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: i === 0 && frame > warn ? '#FFE4C8' : '#fff' }}>{i === 0 ? <Icon id="bike" size={150} style={{ filter: 'none' }} /> : i === 1 ? <svg width={150} height={150} viewBox="0 0 24 24"><circle cx={12} cy={7.500} r={4.500} fill={color.primary} /><path d="M3 22c0-5 4-8 9-8s9 3 9 8z" fill={color.primary} /></svg> : <Icon id="send" size={150} style={{ filter: 'none' }} />}<div style={{ fontSize: 46, fontWeight: 800, lineHeight: 1.1, marginTop: 22 }}>{name}</div></Card></Fly>)}
      {a.map((x) => <Pop key={x} at={x} />)}
      {frame > warn - 2 ? <Fly x={70} y={1320} delay={warn} dy={600} spin={-8} rest={-1} z={6}><Card style={{ width: 940, background: color.primary, color: '#fff' }}><div style={{ fontSize: 54, fontWeight: 800, lineHeight: 1.15 }}>Komplain Untuk Driver ikut memengaruhi nilainya</div><div style={{ marginTop: 30, height: 40, borderRadius: 20, background: color.glow, overflow: 'hidden' }}><div style={{ width: `${92 - note * 26}%`, height: 40, borderRadius: 20, background: color.accent }} /></div><div style={{ fontSize: 42, fontWeight: 700, color: color.lavender, marginTop: 24 }}>Jadi, pilih yang tepat ya.</div></Card></Fly> : null}
      <Pop at={warn} volume={0.6} />
    </AbsoluteFill>
  );
};
const SendHelp: FC = () => {
  const at = useSay();
  const a = at('kirim') - 4; const b = at('masuk') - 4;
  return <Stepper title="3. Ceritakan, *Lalu Kirim*" side="left" steps={[['1', 'Tulis Jelas', 0], ['2', 'Ketuk Kirim', a], ['3', 'Kode WhatsApp', b]]} screens={[{ shot: 'bantuan-4' }, { shot: 'bantuan-5', at: 16, look: boxOf('bantuan-5', 'isi'), lookAt: 20, tap: boxOf('bantuan-5', 'kirim'), tapAt: a + 14 }, { shot: 'bantuan-6', at: at('whatsapp') + 8 }]} />;
};
const Reply: FC = () => {
  const at = useSay();
  const wa = at('whatsapp') - 6;
  return (
    <AbsoluteFill>
      <At y={170}><Title text="Tim Cak Ed *Membalas*" size={118} mode="pop" ink={color.ink} mark={color.primary} markInk="#fff" /></At>
      <Fly x={60} y={480} delay={4} dx={-1100} dy={0} spin={-10} rest={-1}><Crop shot="bantuan-7" box={pick('bantuan-7', 'cards', 4)} w={760} radius={44} /></Fly>
      <Fly x={210} y={1420} delay={wa} dx={900} dy={100} spin={12} rest={2} z={6}><div style={{ position: 'relative' }}><Bubble w={780}>Halo Pak Hadi, tim Cak Ed sudah membalas keluhan CS-261229-0003. Baca balasan di:<br /><span style={{ color: '#027EB5', textDecoration: 'underline' }}>app.caked.id/portal/...</span></Bubble><div style={{ position: 'absolute', left: -130, top: -90 }}><WaIcon size={170} /></div></div></Fly>
      <Pop at={6} /><Pop at={wa} volume={0.7} />
    </AbsoluteFill>
  );
};
const Status: FC = () => {
  const at = useSay();
  const done = at('selesai') - 4;
  const marks = [6, Math.round((6 + done) / 2), done];
  const list = ['Menunggu Balasan', 'Sedang Ditangani', 'Selesai'];
  const again = at('balas') - 6;
  return (
    <AbsoluteFill>
      <At y={170}><Title text="Pantau *Sampai Selesai*" size={116} mode="rise" /></At>
      {list.map((text, i) => <Fly key={text} x={70 + i * 130} y={500 + i * 190} delay={marks[i]} dy={-400} spin={-20} z={4 + i}><div style={{ width: 680, borderRadius: 50, padding: '36px 44px', background: i === 2 ? color.accent : i === 1 ? color.lavender : '#fff', color: color.ink, fontSize: 60, fontWeight: 800, display: 'flex', justifyContent: 'space-between', alignItems: 'center', boxShadow: '0 24px 50px rgb(0 0 0 / 35%)' }}>{text}{i === 2 ? <Check size={76} bg={color.primary} ink="#fff" /> : null}</div></Fly>)}
      {marks.map((m) => <Pop key={m} at={m} />)}
      <Phone x={90} y={1120} w={560} from="below" delay={10} tilt={[14, 12, -4]} push="fade" screens={[{ shot: 'bantuan-7' }, { shot: 'bantuan-8', at: done }]} />
      <Fly x={420} y={1420} delay={again} dx={900} dy={0} spin={20} rest={3} z={8}><Bubble mine w={600}>Masih ada yang kurang, Kak.</Bubble></Fly><Pop at={again} />
      <div style={{ position: 'absolute', left: 560, top: 1620, zIndex: 9 }}><Chip at={again + 8} size={52}>Balas Di Situ</Chip></div>
    </AbsoluteFill>
  );
};

export const ratingScenes: SceneDef[] = [
  { bg: 'rays', View: RateHook }, { bg: 'night', wipe: 'up', View: FindCard }, { bg: 'rays', wipe: 'circle', View: TapStars }, { bg: 'deep', wipe: 'left', View: Reasons },
  { bg: 'soft', wipe: 'drop', View: Shield }, { bg: 'streets', wipe: 'diagonal', View: SendRate }, { bg: 'orange', wipe: 'iris', View: Change }, { bg: 'night', wipe: 'bars', View: RateEnd },
];
export const bantuanScenes: SceneDef[] = [
  { bg: 'deep', View: HelpHook }, { bg: 'orange', wipe: 'diagonal', View: OpenHelp }, { bg: 'rays', wipe: 'left', View: Kind }, { bg: 'soft', wipe: 'iris', View: Target },
  { bg: 'streets', wipe: 'up', View: SendHelp }, { bg: 'orange', wipe: 'circle', View: Reply }, { bg: 'deep', wipe: 'bars', View: Status },
  { bg: 'night', wipe: 'drop', View: () => { const at = useSay(); return <End title="Jangan Ragu *Bertanya!*" cta="Butuh Bantuan? Hubungi Kami" at={at('siap') - 6} side="right" />; } },
];

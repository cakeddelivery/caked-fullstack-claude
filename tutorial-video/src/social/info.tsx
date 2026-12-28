import type { FC } from 'react';
import { AbsoluteFill, interpolate, useCurrentFrame } from 'remotion';
import { color } from '../theme';
import { Sfx, clamp } from '../Tutorial';
import { At, Bubble, Check, Confetti, Crop, Fly, H, Mascot, Phone, Title, W, WaIcon, boxOf, pick, useBob, usePop } from './kit';
import { Pop, useSay, type SceneDef } from './engine';
import { Card, Chip, End, Giant, Star, useMove } from './parts';

/** Nota kertas lama: gambar, bukan layar aplikasi. */
const Paper: FC = () => (
  <div style={{ width: 430, background: '#FFFDF6', color: color.ink, padding: '44px 40px 70px', clipPath: `polygon(0 0, 100% 0, 100% 96%, ${Array.from({ length: 12 }, (_, i) => `${100 - ((i + 0.5) * 100) / 12}% 100%, ${100 - ((i + 1) * 100) / 12}% 96%`).join(', ')})` }}>
    <div style={{ fontSize: 62, fontWeight: 800, textAlign: 'center' }}>NOTA</div>
    {[78, 60, 88, 52].map((w, i) => <div key={i} style={{ display: 'flex', justifyContent: 'space-between', marginTop: 32 }}><div style={{ width: w * 2.2, height: 18, borderRadius: 9, background: '#D9D2C4' }} /><div style={{ width: 74, height: 18, borderRadius: 9, background: '#D9D2C4' }} /></div>)}
    <div style={{ borderTop: '5px dashed #D9D2C4', marginTop: 36, paddingTop: 28, display: 'flex', justifyContent: 'space-between', fontSize: 40, fontWeight: 800 }}><span>Total</span><span>Rp</span></div>
  </div>
);
const Ticket: FC = () => (
  <div style={{ width: 520, height: 260, background: color.accent, color: color.ink, borderRadius: 34, display: 'flex', alignItems: 'center', gap: 26, padding: '0 56px', WebkitMaskImage: 'radial-gradient(circle 34px at 0 50%, transparent 97%, #000), radial-gradient(circle 34px at 100% 50%, transparent 97%, #000)', WebkitMaskComposite: 'source-in', maskComposite: 'intersect' }}>
    <svg width={96} height={96} viewBox="0 0 24 24"><path d="M12 2.300l3 6.200 6.800.9-5 4.700 1.300 6.800L12 17.600 5.900 20.900l1.300-6.800-5-4.700 6.800-.9z" fill={color.primary} /></svg>
    <div style={{ fontSize: 64, fontWeight: 800, lineHeight: 1.05 }}>Gratis Ongkir</div>
  </div>
);

const Merge: FC = () => {
  const at = useSay();
  const frame = useCurrentFrame();
  const join = at('satu');
  const p = useMove(join - 16, join);
  const gone = interpolate(frame, [join - 2, join + 4], [1, 0], clamp);
  const flash = interpolate(frame, [join, join + 16], [0, 1], clamp);
  const born = usePop(join, 12);
  return (
    <AbsoluteFill>
      <At y={170}><Title text="Pelanggan Cak Ed," size={64} mode="rise" ink={color.lavender} /><Title text="Ada Yang *Baru!*" size={128} delay={6} mode="pop" style={{ marginTop: 14 }} /></At>
      <div style={{ opacity: gone, transform: `scale(${1 - p * 0.5})`, transformOrigin: '540px 1130px', position: 'absolute', inset: 0 }}>
        <Fly x={90 + p * 230} y={720} delay={8} dx={-700} dy={200} spin={-50} rest={-8 + p * 8}><Paper /></Fly>
        <Fly x={480 - p * 200} y={1180 - p * 180} delay={34} dx={700} dy={-100} spin={60} rest={9 - p * 9} phase={2}><Ticket /></Fly>
      </div>
      <div style={{ position: 'absolute', left: W / 2 - 700, top: 1130 - 700, width: 1400, height: 1400, borderRadius: 700, border: `40px solid ${color.accent}`, opacity: frame < join ? 0 : 1 - flash, transform: `scale(${flash})` }} />
      <div style={{ position: 'absolute', left: 190, top: 600, transform: `scale(${born}) rotate(${(1 - born) * -30}deg)`, zIndex: 5 }}>
        <Crop shot="inv-siap" box={{ x: 0, y: 0, w: 390, h: 640 }} w={700} radius={48} />
      </div>
      <Pop at={8} /><Pop at={34} /><Sfx name="done" at={join} volume={0.5} />
      <Confetti from={join} y={1100} count={46} />
    </AbsoluteFill>
  );
};

const Link: FC = () => {
  const at = useSay();
  const frame = useCurrentFrame();
  const open = at('dibuka');
  const up = useMove(open - 4, open + 12);
  return (
    <AbsoluteFill>
      <At y={170}><Title text="Link Invoice Masuk Ke *WhatsApp* Kamu" size={88} mode="swing" mark="#25D366" /></At>
      <div style={{ position: 'absolute', left: 0, top: -up * 120, width: W, height: H, transform: `scale(${1 - up * 0.1})`, transformOrigin: '50% 30%' }}>
        <Fly x={90} y={600} delay={7} dy={300} spin={-6}>
          <div style={{ display: 'flex', gap: 26 }}><WaIcon size={110} /><Bubble w={760}>Halo Rina, berikut invoice pesanan Anda di Cak Ed (CED-261229-0051):<br /><span style={{ color: '#027EB5', textDecoration: 'underline', background: `rgb(245 155 70 / ${up * 0.45})`, borderRadius: 12, padding: '4px 10px' }}>app.caked.id/portal/...</span></Bubble></div>
        </Fly>
      </div>
      <Phone y={800} w={640} from="below" delay={open - 2} tilt={[18, -14, 4]} screens={[{ shot: 'inv-siap', scroll: [[open + 10, 0], [open + 60, 260]] }]} />
      <Pop at={7} volume={0.6} /><Sfx name="click" at={open - 4} volume={0.9} />
      <div style={{ position: 'absolute', left: 90, top: 1660, zIndex: 5 }}>{frame > at('tanpa') - 6 ? <Chip at={at('tanpa') - 4} tilt={-3}><Check size={60} bg={color.primary} ink="#fff" />Tanpa Pasang Aplikasi</Chip> : null}</div>
    </AbsoluteFill>
  );
};

const Clear: FC = () => {
  const at = useSay();
  return (
    <AbsoluteFill>
      <At y={170} w={760}><Title text="Semua Biaya *Jelas*" size={124} mode="rise" ink={color.primary} /></At>
      <Fly x={70} y={560} delay={at('rincian')} dx={-800} dy={0} spin={-14} rest={-3}><Crop shot="inv-siap" box={{ x: 16, y: 236, w: 358, h: 150 }} w={860} /></Fly>
      <Fly x={150} y={930} delay={at('total')} dx={800} dy={0} spin={14} rest={2} phase={2}><Crop shot="inv-siap" box={{ x: 45, y: 397, w: 300, h: 64 }} w={860} /></Fly>
      <Fly x={70} y={1200} delay={at('sampai')} dy={700} spin={-8} rest={-1} phase={4}><Crop shot="inv-siap" box={pick('inv-siap', 'cards', 2)} w={900} /></Fly>
      <Mascot height={420} x={760} y={1440} from="right" delay={at('mengantar') - 6} />
      <div style={{ position: 'absolute', left: 80, top: 1530, zIndex: 5 }}><Chip at={at('jelas') - 2} bg={color.primary} ink="#fff" size={42}><Check size={56} />Bukan Nota Kertas Lagi</Chip></div>
      <Pop at={at('rincian')} /><Pop at={at('total')} /><Pop at={at('sampai')} />
    </AbsoluteFill>
  );
};

const MONTHS = [['OKT', '18'], ['NOV', '6'], ['NOV', '21'], ['DES', '7'], ['DES', '22'], ['JAN', '1']];
const History: FC = () => {
  const at = useSay();
  const frame = useCurrentFrame();
  const flip = 6;
  const start = at('sebelum') - 6;
  const page = Math.max(0, Math.min(MONTHS.length - 1, Math.floor((frame - start) / flip)));
  const turn = page === MONTHS.length - 1 && frame > start + 6 * flip ? 0 : ((frame - start) % flip) / flip;
  const cal = usePop(2, 12);
  const know = at('dikenalinya');
  const hide = useMove(know - 10, know + 4);
  const keys: [number, number][] = [[at('juga'), 1330], [at('website') + 6, 1732]];
  return (
    <AbsoluteFill>
      <div style={{ opacity: 1 - hide, transform: `translateY(${-hide * 260}px)` }}>
        <At y={170} x={400} w={620}><Title text="Order Lama *Sudah Tercatat*" size={86} mode="rise" delay={4} /></At>
        <div style={{ position: 'absolute', left: 80, top: 170, width: 280, height: 320, transform: `scale(${cal}) rotate(-5deg)`, perspective: 900 }}>
          <div style={{ position: 'absolute', inset: 0, borderRadius: 36, background: '#fff', overflow: 'hidden', color: color.ink, textAlign: 'center', boxShadow: '0 30px 50px rgb(0 0 0 / 35%)', transform: `rotateX(${turn && frame > start ? (1 - turn) * -50 : 0}deg)`, transformOrigin: 'top' }}>
            <div style={{ background: page === 5 ? color.accent : color.glow, color: page === 5 ? color.ink : '#fff', fontSize: 54, fontWeight: 800, padding: '16px 0' }}>{MONTHS[page][0]}</div>
            <div style={{ fontSize: 176, fontWeight: 800, lineHeight: 1.15 }}>{MONTHS[page][1]}</div>
          </div>
        </div>
      </div>
      <At y={200}>{frame > know - 6 ? <Title text="Dikenali Dari *Nomor WhatsApp*" size={92} mode="pop" delay={know - 4} /> : null}</At>
      <Phone y={600} w={640} from="right" delay={at('sebelum') - 4} tilt={[8, 22, -3]} screens={[{ shot: 'riwayat', scroll: keys }]} />
      <div style={{ position: 'absolute', left: 0, right: 0, top: 1090, height: 830, background: `linear-gradient(transparent, ${color.deep} 45%)`, opacity: hide, zIndex: 3 }} />
      <div style={{ position: 'absolute', left: 80, top: 1240, zIndex: 5, width: 920 }}>
        {frame > at('nomor') - 8 ? <Fly x={0} y={0} delay={at('nomor') - 6} dx={-900} dy={0} spin={-10}><Card style={{ width: 760, display: 'flex', alignItems: 'center', gap: 28 }}><WaIcon size={92} /><div><div style={{ fontSize: 34, color: '#6A6480', fontWeight: 600 }}>Nomor waktu order</div><div style={{ fontSize: 58, fontWeight: 800 }}>0812-3000-0010</div></div></Card></Fly> : null}
        {frame > at('pakai', 1) - 8 ? <Fly x={160} y={215} delay={at('pakai', 1) - 6} dx={900} dy={0} spin={10} phase={2}><Card style={{ width: 760, display: 'flex', alignItems: 'center', gap: 28, background: '#EAFBEF' }}><Check size={92} bg="#1E7F4F" ink="#fff" /><div><div style={{ fontSize: 34, color: '#3E6B52', fontWeight: 600 }}>Nomor di website</div><div style={{ fontSize: 58, fontWeight: 800 }}>0812-3000-0010</div></div></Card></Fly> : null}
      </div>
      <div style={{ position: 'absolute', left: 330, top: 1706, zIndex: 6 }}>{frame > at('sama') - 4 ? <Chip at={at('sama') - 2} size={48}>Harus Nomor Yang Sama</Chip> : null}</div>
      <Pop at={at('nomor') - 6} /><Pop at={at('pakai', 1) - 6} /><Pop at={at('sama') - 2} volume={0.6} />
    </AbsoluteFill>
  );
};

const Rules: FC = () => {
  const at = useSay();
  const frame = useCurrentFrame();
  const from = at('selesaikan');
  const days = at('sembilan');
  const cut = at('potongan') - 6;
  const away = useMove(cut - 6, cut + 8);
  const ring = useMove(days - 4, days + 26);
  return (
    <AbsoluteFill>
      <At y={160}><Title text="Aturan *Gratis Ongkir*" size={112} ink={color.ink} mark={color.primary} markInk="#fff" mode="swing" /></At>
      <div style={{ position: 'absolute', left: 90, top: 520, width: 900, transform: `translateY(${-away * 60}px) scale(${1 - away * 0.12})`, transformOrigin: 'top center' }}>
        <Card style={{ width: 900, padding: '40px 36px 44px' }}>
          <div style={{ fontSize: 50, fontWeight: 800, marginBottom: 30, display: 'flex', justifyContent: 'space-between' }}><span>10 Pesanan Selesai</span><span style={{ color: color.primary }}>{Math.max(0, Math.min(10, Math.floor((frame - from) / 4) + 1))}/10</span></div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24 }}>
            {Array.from({ length: 10 }, (_, i) => { const on = frame > from + i * 4; return <div key={i} style={{ width: 146, height: 146, borderRadius: 73, border: `6px dashed ${color.lavender}`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 52, fontWeight: 800, color: color.lavender }}>{on ? <StampMark at={from + i * 4} /> : i + 1}</div>; })}
          </div>
        </Card>
      </div>
      {Array.from({ length: 5 }, (_, i) => <Pop key={i} at={from + i * 8} volume={0.3} />)}
      {frame > days - 8 && frame < cut + 8 ? <div style={{ position: 'absolute', left: 340, top: 1180, opacity: 1 - away }}>
        <svg width={400} height={400}><circle cx={200} cy={200} r={170} fill={color.primary} stroke={color.glow} strokeWidth={34} /><circle cx={200} cy={200} r={170} fill="none" stroke="#fff" strokeWidth={34} strokeLinecap="round" pathLength={1} strokeDasharray={`${ring} 1`} transform="rotate(-90 200 200)" /></svg>
        <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: '#fff', fontWeight: 800 }}><span style={{ fontSize: 136, lineHeight: 1 }}>{Math.round(ring * 90)}</span><span style={{ fontSize: 48 }}>hari</span></div>
      </div> : null}
      {frame > cut ? <><Giant size={470} x={110} y={1190} at={cut + 2} ink="#fff">10%</Giant><div style={{ position: 'absolute', left: 140, top: 1610, zIndex: 4 }}><Chip at={at('total') - 3} size={56}>Potongan Dari Total Ongkir</Chip></div><Pop at={cut + 2} volume={0.7} /></> : null}
    </AbsoluteFill>
  );
};
const StampMark: FC<{ at: number }> = ({ at }) => { const p = usePop(at, 9); return <div style={{ transform: `scale(${2.2 - p * 1.2}) rotate(${-14 + p * 6}deg)`, opacity: Math.min(1, p * 2) }}><Star size={118} at={-60} /></div>; };

const Claim: FC = () => {
  const at = useSay();
  const tap = at('klaim', 1) + 4 > at('ketuk') ? at('gratis') + 8 : at('klaim');
  return (
    <AbsoluteFill>
      <At y={170}><Title text="Cara Klaim: *Ketuk Tombolnya*" size={96} mode="pop" /></At>
      <Phone y={560} w={680} from="flip" tilt={[6, -18, 2]} push="fade" screens={[
        { shot: 'inv-siap', scroll: [[at('buka'), 0], [at('ketuk') - 2, 389]] },
        { shot: 'klaim-1', at: at('ketuk') + 1, tap: boxOf('klaim-1', 'tombol'), lookAt: at('ketuk'), tapAt: tap },
        { shot: 'klaim-2', at: tap + 5, tap: boxOf('klaim-2', 'tombol'), lookAt: at('pilih'), tapAt: at('ya') + 14 },
      ]} />
    </AbsoluteFill>
  );
};

const Code: FC = () => {
  const at = useSay();
  const frame = useCurrentFrame();
  const from = at('kode') - 2;
  return (
    <AbsoluteFill>
      <At y={170} w={920}><Title text="Nomor WhatsApp, Lalu *Kode 6 Digit*" size={92} mode="rise" ink={color.primary} /></At>
      <Phone y={520} w={600} from="left" tilt={[4, 24, -4]} push="up" screens={[{ shot: 'klaim-3' }, { shot: 'klaim-4', at: at('nomor'), look: boxOf('klaim-4', 'nomor'), lookAt: at('nomor') + 2 }, { shot: 'klaim-5', at: from, look: boxOf('klaim-5', 'kode'), lookAt: from + 8 }]} />
      <Sfx name="typing" at={at('nomor')} length={18} volume={0.6} />
      <div style={{ position: 'absolute', left: 62, top: 1500, display: 'flex', gap: 18, zIndex: 6 }}>{[...'482915'].map((digit, i) => frame > from + i * 3 - 2 ? <Fly key={i} x={i * 162} y={0} delay={from + i * 3} dy={360} spin={i % 2 ? 60 : -60} phase={i}><div style={{ width: 146, height: 180, borderRadius: 34, background: color.primary, color: '#fff', fontSize: 116, fontWeight: 800, textAlign: 'center', lineHeight: '180px', boxShadow: `0 16px 0 ${color.deep}` }}>{digit}</div></Fly> : null)}</div>
      <Sfx name="typing" at={from} length={20} volume={0.6} />
    </AbsoluteFill>
  );
};

const Done: FC = () => {
  const at = useSay();
  const bob = useBob(14, 12);
  return (
    <AbsoluteFill>
      <At y={160}><Title text="*Beres!*" size={210} mode="pop" align="center" /></At>
      <Phone y={500} w={620} from="drop" tilt={[0, 0, 5]} screens={[{ shot: 'klaim-6' }]} />
      <Fly x={60} y={560 + bob} delay={at('potongannya') - 4} dx={-900} dy={0} spin={-12} rest={-2} z={5}><Crop shot="klaim-6" box={{ x: 14, y: 70, w: 350, h: 64 }} w={960} radius={34} /></Fly>
      <div style={{ position: 'absolute', left: 90, top: 1600, zIndex: 6 }}><Chip at={at('otomatis') - 4} size={52} tilt={-2}>Otomatis Di Pesanan Berikutnya</Chip></div>
      <Confetti from={6} y={420} count={90} /><Sfx name="done" at={6} volume={0.6} /><Pop at={at('otomatis') - 4} />
    </AbsoluteFill>
  );
};

export const infoScenes: SceneDef[] = [
  { bg: 'rays', View: Merge }, { bg: 'night', wipe: 'up', View: Link }, { bg: 'soft', wipe: 'diagonal', View: Clear }, { bg: 'deep', wipe: 'circle', View: History },
  { bg: 'orange', wipe: 'bars', View: Rules }, { bg: 'streets', wipe: 'left', View: Claim }, { bg: 'soft', wipe: 'iris', View: Code }, { bg: 'rays', wipe: 'drop', View: Done },
  { bg: 'night', wipe: 'diagonal', View: () => { const at = useSay(); return <End title="Buka Invoice Kamu, *Nikmati Gratis Ongkir!*" cta="Cek Link Di WhatsApp" at={at('nikmati')} />; } },
];

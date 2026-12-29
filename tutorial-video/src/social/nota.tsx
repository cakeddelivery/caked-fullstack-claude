import type { FC } from 'react';
import { AbsoluteFill, interpolate, useCurrentFrame } from 'remotion';
import { color } from '../theme';
import { Sfx, clamp } from '../Tutorial';
import { At, Bubble, Check, Confetti, Crop, Fly, Mascot, Phone, Title, WaIcon, boxOf, useBob, usePop } from './kit';
import { Pop, useSay, type SceneDef } from './engine';
import { StampMark } from './info';
import { NOTAS, Nota } from './nota-kertas';
import { Card, Chip, End, Giant, useMove } from './parts';

const RED = '#C4243B';

const Horn: FC<{ size: number }> = ({ size }) => {
  const frame = useCurrentFrame();
  return (
    <svg width={size} height={size} viewBox="0 0 200 200" style={{ overflow: 'visible', transform: `rotate(${-12 + Math.sin(frame / 2.4) * 2.5}deg)` }}>
      <path d="M52 128l14 46c2 7 8 9 15 7l8-3c6-2 8-7 6-13l-13-37z" fill={color.lavender} />
      <path d="M40 74h36L150 34v110L76 124H40a22 22 0 0 1-22-22v-6a22 22 0 0 1 22-22z" fill="#fff" />
      <path d="M76 74v50l74 20V34z" fill={color.accent} />
      <ellipse cx={150} cy={89} rx={13} ry={57} fill={color.ink} />
      {[0, 1, 2].map((i) => { const t = ((frame + i * 9) % 27) / 27; return <path key={i} d={`M${176 + t * 46} ${62 - t * 26}q${20 + t * 16} ${27 + t * 26} 0 ${54 + t * 52}`} fill="none" stroke={color.accent} strokeWidth={8} strokeLinecap="round" opacity={Math.sin(t * Math.PI)} />; })}
    </svg>
  );
};

const Announce: FC = () => {
  const at = useSay();
  return (
    <AbsoluteFill>
      <At y={210}><Title text="Pengumuman *Penting!*" size={136} mode="pop" delay={2} /></At>
      <Mascot height={1060} x={70} y={760} from="left" delay={0} />
      <div style={{ position: 'absolute', left: 520, top: 760 }}><Fly x={0} y={0} delay={6} dx={600} dy={-100} spin={50}><Horn size={440} /></Fly></div>
      <div style={{ position: 'absolute', left: 500, top: 1400, zIndex: 6 }}><Chip at={at('pelanggan') - 3} size={46} tilt={-3}>Pelanggan Cak Ed</Chip></div>
      <Pop at={6} volume={0.7} /><Pop at={at('pelanggan') - 3} />
    </AbsoluteFill>
  );
};

const Calendar: FC<{ from: number }> = ({ from }) => {
  const frame = useCurrentFrame();
  const drop = interpolate(frame, [from, from + 12], [0, 1], clamp);
  const page = (top: string, day: string, hot: boolean) => <div style={{ position: 'absolute', inset: 0, borderRadius: 40, background: '#fff', color: color.ink, overflow: 'hidden', textAlign: 'center', boxShadow: '0 30px 60px rgb(20 4 45 / 35%)' }}><div style={{ background: hot ? color.primary : '#8E84A6', color: '#fff', fontSize: 50, fontWeight: 800, padding: '18px 0' }}>{top}</div><div style={{ fontSize: 230, fontWeight: 800, lineHeight: 1.12 }}>{day}</div></div>;
  return <div style={{ position: 'relative', width: 420, height: 390 }}>{page('JANUARI 2027', '1', true)}{drop < 1 ? <div style={{ position: 'absolute', inset: 0, transformOrigin: '50% 0', transform: `translateY(${drop * drop * 900}px) rotate(${drop * 38}deg)`, opacity: 1 - drop * 0.4 }}>{page('DESEMBER 2026', '31', false)}</div> : null}</div>;
};

/** Nota diberi cap "Tidak Berlaku", lalu terbelah dan diganti invoice. */
const Replace: FC = () => {
  const at = useSay();
  const frame = useCurrentFrame();
  const stamp = at('tidak') - 2, swap = at('gantinya') + 2;
  const mark = usePop(stamp, 13), split = useMove(swap, swap + 16);
  const shake = frame > stamp + 3 && frame < stamp + 13 ? Math.sin(frame * 2.4) * 9 : 0;
  const half = (right: boolean | null) => (
    <div style={{ position: 'absolute', left: 110, top: 670, width: 860, clipPath: right === null ? undefined : right ? 'polygon(52% -10%, 160% -10%, 160% 120%, 44% 120%, 56% 60%, 46% 30%)' : 'polygon(-60% -10%, 52% -10%, 46% 30%, 56% 60%, 44% 120%, -60% 120%)', transform: `translate(${(right ? 1 : -1) * split * 760 + shake}px, ${split * 260}px) rotate(${-4 + (right ? 1 : -1) * split * 44}deg)`, transformOrigin: '50% 30%' }}>
      <Nota w={860} />
      <div style={{ position: 'absolute', left: 60, top: 270, width: 740, textAlign: 'center', border: `14px solid ${RED}`, borderRadius: 30, color: RED, fontSize: 88, fontWeight: 800, lineHeight: 1.05, padding: '26px 0', background: 'rgb(255 255 255 / 90%)', transform: `rotate(-12deg) scale(${2.4 - mark * 1.4})`, opacity: Math.min(1, mark * 2) }}>TIDAK BERLAKU</div>
    </div>
  );
  return (
    <AbsoluteFill>
      <div style={{ position: 'absolute', left: 80, top: 150 }}><Calendar from={at('januari') - 6} /></div>
      <At x={540} y={190} w={480}>{frame < swap ? <Title text="Nota Sudah *Tidak Berlaku*" size={84} delay={at('nota') - 6} ink={color.ink} mark={color.primary} markInk="#fff" /> : <Title text="Gantinya *Link Invoice*" size={84} delay={swap} mode="pop" ink={color.ink} mark={color.primary} markInk="#fff" />}</At>
      {split < 1 ? <Fly x={0} y={0} delay={6} dx={0} dy={-900} spin={0} z={6}><div style={{ position: 'relative', width: 1080, height: 1920 }}>{split > 0 ? <>{half(false)}{half(true)}</> : half(null)}</div></Fly> : null}
      <Phone y={640} w={660} from="below" delay={swap + 3} tilt={[14, -14, 3]} screens={[{ shot: 'inv-siap', scroll: [[swap + 14, 0], [swap + 60, 150]] }]} />
      <div style={{ position: 'absolute', left: 250, top: 1740, zIndex: 7 }}>{frame > at('website') - 8 ? <Chip at={at('website') - 6} bg="#fff" size={52}>Dibuka Di Website</Chip> : null}</div>
      <Sfx name="click" at={stamp + 3} volume={1} /><Pop at={stamp + 3} volume={0.8} /><Sfx name="done" at={swap + 6} volume={0.45} /><Pop at={at('website') - 6} />
    </AbsoluteFill>
  );
};

const Arrive: FC = () => {
  const at = useSay();
  const frame = useCurrentFrame();
  const open = at('buka') - 3;
  const lift = useMove(open - 2, open + 14);
  return (
    <AbsoluteFill>
      <At y={170}><Title text="Link Invoice Dikirim Lewat *WhatsApp*" size={92} mode="swing" mark="#25D366" /></At>
      <div style={{ position: 'absolute', left: 90, top: 610 - lift * 50, zIndex: 4 }}><Fly x={0} y={0} delay={at('link') - 4} dx={900} dy={0} spin={12}><div style={{ display: 'flex', gap: 24 }}><WaIcon size={112} /><Bubble w={760} time="09.12">Halo Rina, ini invoice pesanan Anda di Cak Ed:<br /><span style={{ color: '#027EB5', textDecoration: 'underline', background: `rgb(245 155 70 / ${lift * 0.45})`, borderRadius: 12, padding: '4px 10px' }}>app.caked.id/portal/...</span></Bubble></div></Fly></div>
      <Phone x={90} y={960} w={620} from="below" delay={open} tilt={[16, 16, -4]} screens={[{ shot: 'inv-siap', scroll: [[open + 12, 0], [open + 60, 215]] }]} />
      {frame > at('tidak') - 8 ? <div style={{ position: 'absolute', left: 560, top: 1200, zIndex: 5 }}><Fly x={0} y={0} delay={at('tidak') - 6} dx={600} dy={0} spin={40} rest={9}><div style={{ position: 'relative' }}><Nota w={480} data={NOTAS[2]} /><svg width={480} height={432} style={{ position: 'absolute', inset: 0 }}><path d="M60 50L420 382M420 50L60 382" stroke={RED} strokeWidth={34} strokeLinecap="round" opacity={frame > at('simpan') - 4 ? 1 : 0} pathLength={1} strokeDasharray={`${interpolate(frame, [at('simpan') - 4, at('simpan') + 8], [0, 1], clamp)} 1.1`} /></svg></div></Fly></div> : null}
      <div style={{ position: 'absolute', left: 110, top: 1735, zIndex: 7 }}>{frame > at('simpan') - 6 ? <Chip at={at('simpan') - 4} size={52}>Tidak Perlu Simpan Nota</Chip> : null}</div>
      <Pop at={at('link') - 4} volume={0.6} /><Sfx name="click" at={open - 2} volume={0.9} /><Pop at={at('tidak') - 6} /><Pop at={at('simpan') - 4} />
    </AbsoluteFill>
  );
};

/** Nota-nota lama melayang, lalu tersedot masuk ke riwayat di HP. */
const SPOTS = [[30, 530, -10], [500, 640, 8], [40, 930, 5], [490, 1080, -7], [180, 1380, -3]] as const;
const OldNote: FC<{ i: number; go: number }> = ({ i, go }) => {
  const [x, y, r] = SPOTS[i];
  const p = usePop(i * 3, 12), q = useMove(go + i * 3, go + 13 + i * 3), bob = useBob(18, 14, i);
  return <div style={{ position: 'absolute', left: x + (270 - x) * q, top: y + (1080 - y) * q + bob * (1 - q) + (1 - p) * -700, transform: `rotate(${r * (1 - q)}deg) scale(${1 - q * 0.82})`, opacity: q > 0.97 ? 0 : 1, zIndex: 5 }}><Nota w={540} data={NOTAS[i]} /></div>;
};
const Safe: FC = () => {
  const at = useSay();
  const frame = useCurrentFrame();
  const calm = at('tidak') - 4, go = at('data') - 4;
  return (
    <AbsoluteFill>
      <At y={170}>{frame < calm ? <Title text="Order Yang Lama *Bagaimana?*" size={104} mode="swing" /> : frame < go ? <Title text="Tidak Usah *Khawatir!*" size={120} mode="pop" delay={calm} /> : <Title text="Order Lama Sudah *Tersimpan*" size={104} delay={go} />}</At>
      <Phone y={590} w={660} from="below" delay={go - 8} tilt={[10, 16, -3]} screens={[{ shot: 'riwayat', scroll: [[go + 12, 1330], [at('tersimpan') + 14, 1732]] }]} />
      {SPOTS.map((_, i) => <OldNote key={i} i={i} go={go} />)}
      {SPOTS.map((_, i) => <Pop key={i} at={go + 12 + i * 3} volume={0.35} />)}
      <div style={{ position: 'absolute', left: 170, top: 1735, zIndex: 7 }}>{frame > at('sebelum') - 6 ? <Chip at={at('sebelum') - 4} size={50}><Check size={60} bg={color.primary} ink="#fff" />Sebelum 1 Januari 2027</Chip> : null}</div>
      <Sfx name="done" at={at('tersimpan') - 2} volume={0.45} />
    </AbsoluteFill>
  );
};

const Same: FC = () => {
  const at = useSay();
  const frame = useCurrentFrame();
  const first = at('nomor') - 4, second = at('sama') - 4;
  const link = useMove(second + 4, second + 18);
  const icon = usePop(2, 10);
  const row = (label: string, good: boolean) => <Card style={{ width: 860, padding: '46px 50px', background: good ? '#EAFBEF' : '#fff' }}><div style={{ fontSize: 42, fontWeight: 600, color: good ? '#2C6644' : '#5E5873' }}>{label}</div><div style={{ fontSize: 92, fontWeight: 800, letterSpacing: -2, whiteSpace: 'nowrap' }}>0812-3000-0010</div></Card>;
  return (
    <AbsoluteFill>
      <At y={170} w={800}><Title text="Pakai Nomor WhatsApp Yang *Sama*" size={106} ink={color.primary} /></At>
      <div style={{ position: 'absolute', left: 410, top: 610, transform: `scale(${icon}) rotate(${(1 - icon) * -90}deg)` }}><WaIcon size={260} /></div>
      {frame > first - 2 ? <Fly x={110} y={930} delay={first} dx={-900} dy={0} spin={-12}>{row('Nomor waktu kamu order', false)}</Fly> : null}
      <div style={{ position: 'absolute', left: 500, top: 1170, height: 170 * link, borderRadius: 12, background: `repeating-linear-gradient(${color.primary} 0 26px, transparent 26px 48px)`, width: 16, marginLeft: 32 }} />
      {frame > second - 2 ? <Fly x={110} y={1340} delay={second} dx={900} dy={0} spin={12} phase={2}>{row('Nomor di website', true)}</Fly> : null}
      <div style={{ position: 'absolute', left: 860, top: 1255, zIndex: 6 }}>{frame > second + 8 ? <Fly x={0} y={0} delay={second + 10} dy={0} spin={-180}><Check size={170} bg="#1E7F4F" ink="#fff" /></Fly> : null}</div>
      <Pop at={first} volume={0.6} /><Pop at={second} volume={0.6} /><Sfx name="done" at={second + 10} volume={0.5} />
    </AbsoluteFill>
  );
};

const Easy: FC = () => {
  const at = useSay();
  const tap = at('gratis', 1) + 6;
  return (
    <AbsoluteFill>
      <At y={170}><Title text="Tukar Gratis Ongkir *Lebih Mudah*" size={100} mode="pop" /></At>
      <Phone y={560} w={680} from="flip" tilt={[6, -18, 2]} push="fade" screens={[
        { shot: 'inv-siap', scroll: [[at('buka'), 0], [at('ketuk') - 2, 389]] },
        { shot: 'klaim-1', at: at('ketuk') + 1, tap: boxOf('klaim-1', 'tombol'), lookAt: at('ketuk') + 2, tapAt: tap },
        { shot: 'klaim-2', at: tap + 5 },
      ]} />
    </AbsoluteFill>
  );
};

/** Kartu Gratis Ongkir asli diperbesar; jumlahnya dihitung ulang besar-besar. */
const Open: FC = () => {
  const at = useSay();
  const frame = useCurrentFrame();
  const count = at('sudah');
  const n = Math.max(0, Math.min(7, Math.floor((frame - count) / 4)));
  const p = usePop(count - 6, 11);
  return (
    <AbsoluteFill>
      <At y={170}><Title text="Lebih *Transparan*" size={132} mode="rise" ink={color.ink} mark={color.primary} markInk="#fff" /></At>
      <Phone x={70} y={560} w={560} from="left" tilt={[8, 22, -4]} screens={[{ shot: 'inv-sebagian', scroll: [[0, 0], [at('lihat') + 8, 400]] }]} />
      <div style={{ position: 'absolute', left: 60, top: 1120, zIndex: 5 }}>{frame > at('lihat') - 2 ? <Fly x={0} y={0} delay={at('lihat')} dx={800} dy={0} spin={10} rest={-1}><Crop shot="inv-sebagian" box={boxOf('inv-sebagian', 'reward')} w={960} radius={48} /></Fly> : null}</div>
      <div style={{ position: 'absolute', right: 70, top: 640, width: 400, height: 400, borderRadius: 200, background: '#fff', color: color.primary, zIndex: 6, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', transform: `scale(${p}) rotate(${(1 - p) * -40}deg)`, boxShadow: '0 30px 60px rgb(20 4 45 / 35%)' }}><div style={{ fontSize: 170, fontWeight: 800, lineHeight: 1, letterSpacing: -6 }}>{n}<span style={{ fontSize: 90, letterSpacing: 0 }}>/10</span></div><div style={{ fontSize: 42, fontWeight: 700 }}>Pesanan</div></div>
      <Pop at={at('lihat')} volume={0.6} />{Array.from({ length: 7 }, (_, i) => <Pop key={i} at={count + 4 + i * 4} volume={0.3} />)}
    </AbsoluteFill>
  );
};

const Ten: FC = () => {
  const at = useSay();
  const frame = useCurrentFrame();
  const from = 4, days = at('empat') - 4, win = at('gratis') - 3;
  const p = usePop(days, 11);
  return (
    <AbsoluteFill>
      <At y={170}><Title text="10 Pesanan Dalam *45 Hari*" size={118} mode="swing" /></At>
      <div style={{ position: 'absolute', left: 70, top: 560, width: 940, display: 'flex', flexWrap: 'wrap', gap: 25 }}>{Array.from({ length: 10 }, (_, i) => <div key={i} style={{ width: 168, height: 168, borderRadius: 84, background: '#fff', color: color.primary, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 60, fontWeight: 800 }}>{frame > from + i * 3 ? <StampMark at={from + i * 3} /> : i + 1}</div>)}</div>
      <div style={{ position: 'absolute', left: 80, top: 990, transform: `scale(${p})`, transformOrigin: '0 50%' }}><Chip at={days} size={62} bg="#fff">Hitungan 45 Hari</Chip></div>
      {frame > win - 2 ? <><Giant size={270} x={80} y={1210} at={win}>Gratis</Giant><Giant size={270} x={80} y={1470} at={win + 5}>Ongkir</Giant></> : null}
      {[0, 2, 4, 6, 8].map((i) => <Pop key={i} at={from + i * 3} volume={0.3} />)}<Pop at={days} /><Sfx name="done" at={win} volume={0.55} /><Confetti from={win} y={1350} count={80} />
    </AbsoluteFill>
  );
};

export const notaScenes: SceneDef[] = [
  { bg: 'night', View: Announce }, { bg: 'orange', wipe: 'diagonal', View: Replace }, { bg: 'streets', wipe: 'up', View: Arrive }, { bg: 'deep', wipe: 'circle', View: Safe },
  { bg: 'soft', wipe: 'left', View: Same }, { bg: 'night', wipe: 'bars', View: Easy }, { bg: 'orange', wipe: 'drop', View: Open }, { bg: 'rays', wipe: 'iris', View: Ten },
  { bg: 'night', wipe: 'diagonal', View: () => { const at = useSay(); return <End title="Mulai 1 Januari, *Cukup Buka Invoice*" cta="Cek Link Di WhatsApp" at={at('buka') - 4} terms={at('syarat')} side="left" />; } },
];

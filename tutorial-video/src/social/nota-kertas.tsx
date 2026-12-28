import type { FC } from 'react';
import { Img, continueRender, delayRender, staticFile } from 'remotion';

/** Nota kertas Cak Ed, digambar ulang dari nota asli dengan ungu Cak Ed. Nama dan angka di atasnya hanya contoh. */
const print = 'Jost', pen = 'Caveat';
const handle = delayRender('font nota');
Promise.all(([[print, 'font-nota.woff2', '500'], [print, 'font-nota-tebal.woff2', '700'], [pen, 'font-tulis.woff2', '600']] as const).map(([family, file, weight]) => new FontFace(family, `url(${staticFile(file)})`, { weight }).load().then((face) => document.fonts.add(face)))).then(() => continueRender(handle));

export type NotaData = { no: string; date: string; name: string; place: string; item: string; count: string; ongkir: string; total: string };
export const NOTAS: NotaData[] = [
  { no: '0800010', date: '26/12', name: 'Rina', place: 'Jetis', item: 'Nasi Ayam', count: '5000', ongkir: '7000', total: '12000' },
  { no: '0800006', date: '3/11', name: 'Bu Sari', place: 'Tlogoanyar', item: 'Ojek', count: '', ongkir: '14000', total: '14000' },
  { no: '0800012', date: '28/12', name: 'Pak Joko', place: 'Sidokumpul', item: 'Martabak', count: '8000', ongkir: '26000', total: '34000' },
  { no: '0800003', date: '14/10', name: 'Dewi', place: 'Made', item: 'Es Kopi Susu', count: '', ongkir: '9000', total: '9000' },
  { no: '0800008', date: '7/12', name: 'Mas Bayu', place: 'Banjarmendalan', item: 'Kirim Paket', count: '', ongkir: '11000', total: '11000' },
];
export const NOTA_RATIO = 900 / 1000;

const purple = '#5B2F9C', bar = '#7A5BB5', soft = '#9282B4', line = '#5D5478', tint = '#E7E0F3', ink = '#2B2140';
const X = [40, 128, 652, 960], TOP = 186, HEAD = 70, ROW = 48;
const Pen: FC<{ x: number; y: number; size?: number; turn?: number; middle?: boolean; children: string }> = ({ x, y, size = 50, turn = -3, middle, children }) => <text x={x} y={y} fontFamily={pen} fontWeight={600} fontSize={size} fill={ink} textAnchor={middle ? 'middle' : 'start'} transform={`rotate(${turn} ${x} ${y})`}>{children}</text>;

export const Nota: FC<{ w: number; data?: NotaData }> = ({ w, data = NOTAS[0] }) => {
  const row = (i: number) => TOP + HEAD + i * ROW, end = row(8), foot = end + 3 * ROW, middle = (X[2] + X[3]) / 2;
  const label = (text: string, x: number, y: number, size = 30, fill = soft, bold = false) => <text x={x} y={y} fontFamily={print} fontWeight={bold ? 700 : 500} fontSize={size} fill={fill}>{text}</text>;
  return (
    <div style={{ position: 'relative', width: w, height: w * NOTA_RATIO, filter: 'drop-shadow(0 26px 30px rgb(20 4 45 / 32%))' }}>
      <svg width={w} height={w * NOTA_RATIO} viewBox="0 0 1000 900" style={{ position: 'absolute', inset: 0 }}>
        <defs><linearGradient id="kertas" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#FFFFFF" /><stop offset=".6" stopColor="#FAF8FE" /><stop offset="1" stopColor="#EDE7F8" /></linearGradient></defs>
        <rect width={1000} height={900} rx={6} fill="url(#kertas)" />
        <rect width={1000} height={14} fill="#DDD3EF" /><path d="M0 14H1000" stroke="#B9AAD8" strokeWidth={2} strokeDasharray="10 8" />
        {[...'DELIVERY'].map((letter, i) => <text key={i} x={136 + i * 44.500} y={139} fontFamily={print} fontWeight={700} fontSize={30} fill={purple} textAnchor="middle">{letter}</text>)}
        <circle cx={135} cy={161} r={7} fill="#25A35A" />{label('081335190701', 146, 167, 17, purple)}
        <rect x={270} y={154} width={14} height={14} rx={3} fill="#2F6FD0" />{label('CAK ED LAMONGAN', 289, 167, 17, purple)}
        <rect x={458} y={154} width={14} height={14} rx={4} fill="#E0557B" />{label('CAKEDDELIVERY', 477, 167, 17, purple)}
        {label('No.', 664, 68, 46, purple)}<text x={752} y={66} fontFamily="monospace" fontSize={42} fill="#35304A" letterSpacing={-1}>{data.no}</text>
        {label('Lamongan', 664, 100, 23)}{label('20', 893, 100, 23)}<path d="M770 101H888M922 101H960M770 135H960M770 169H960" stroke="#B9AAD8" strokeWidth={2} strokeDasharray="3 4" />
        {label('Tn./Ny', 664, 134, 23)}{label('Alamat', 664, 168, 23)}
        <Pen x={792} y={99} size={36}>{data.date}</Pen><Pen x={924} y={99} size={36}>26</Pen><Pen x={786} y={134} size={42}>{data.name}</Pen><Pen x={778} y={169} size={data.place.length > 10 ? 34 : 42}>{data.place}</Pen>
        <rect x={X[0]} y={TOP} width={X[3] - X[0]} height={HEAD} fill={bar} />
        {[1, 3, 5, 7].map((i) => <rect key={i} x={X[0]} y={row(i)} width={X[3] - X[0]} height={ROW} fill={tint} />)}<rect x={490} y={end + ROW} width={X[3] - 490} height={ROW} fill={tint} />
        {([['No', 84], ['Pembelian', 390], ['Harga', middle]] as const).map(([text, x]) => <text key={text} x={x} y={TOP + 49} fontFamily={print} fontWeight={700} fontSize={42} fill="#fff" textAnchor="middle">{text}</text>)}
        <path d={`M${X[0]} ${TOP}H${X[3]}V${foot}H490V${end}H${X[0]}ZM${X[1]} ${TOP}V${end}M${X[2]} ${TOP}V${foot}${Array.from({ length: 9 }, (_, i) => `M${X[0]} ${row(i)}H${X[3]}`).join('')}M490 ${end + ROW}H${X[3]}M490 ${end + 2 * ROW}H${X[3]}`} fill="none" stroke={line} strokeWidth={3} />
        {label('Biaya Parkir', 140, row(5) + 34)}{label('Charge Tempat Pembelian', 140, row(6) + 34)}{label('Charge Jumlah Order', 140, row(7) + 34)}
        {label('Ongkir', 504, end + 34)}{label('Diskon', 504, end + ROW + 34)}{label('TOTAL', 504, end + 2 * ROW + 35, 32, purple, true)}
        <Pen x={280} y={row(0) + 40} size={62}>{data.item}</Pen><path d={`M${middle + 26} ${row(0) + 18}c-46-8-58 40-40 86 14 36 30 62 8 104`} fill="none" stroke={ink} strokeWidth={3} strokeLinecap="round" />
        <Pen x={middle} y={row(7) + 39} middle>{data.count}</Pen><Pen x={middle} y={end + 39} middle>{data.ongkir}</Pen><Pen x={middle} y={end + 2 * ROW + 40} size={56} middle>{data.total}</Pen>
        {label('Driver', 112, end + 40)}{label('Penerima', 292, end + 40)}{label('(...............)', 92, end + 132)}{label('(...............)', 288, end + 132)}
        <path d={`M196 ${end + 4}c-50 24-86 100-88 134-1 20 22 14 40-22 24-46 40-86 34-94-8-8-28 40-22 96`} fill="none" stroke={ink} strokeWidth={3.500} strokeLinecap="round" />
        <path d={`M72 ${foot + 36}l24-22 24 22h-6v20H78v-20z`} fill={line} />{label('Jalan Andanwangi No. 40, Sidoharjo, Lamongan', 130, foot + 54, 32, purple)}
        <text x={118} y={foot + 86} fontFamily={print} fontWeight={700} fontStyle="italic" fontSize={24} fill={line}>Kumpulkan 10 Nota dapatkan free ongkir 1 kali sesuai ongkir mayoritas</text>
      </svg>
      <Img src={staticFile('logo-color.png')} style={{ position: 'absolute', left: w * 0.034, top: w * 0.024, width: w * 0.43, clipPath: 'polygon(0 0, 100% 0, 100% 67%, 21% 67%, 21% 100%, 0 100%)' }} />
    </div>
  );
};

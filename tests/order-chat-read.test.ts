import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readChat, type ChatReading, type ChatService } from '../src/shared/order-chat/read.js';
import { regionIndex } from '../src/shared/order-chat/regions.js';
import { orderChatTemplate } from '../src/web/ui/order-chat-templates.js';
import { CHAT_NOW } from './fixtures/order-chats.js';

const rows = readFileSync(new URL('./fixtures/regions.txt', import.meta.url), 'utf8').trim().split('\n').map((line) => line.split('|'));
const nameOf = ([desa, kecamatan, kabupaten]: string[]): string => `${desa}, ${kecamatan}, ${kabupaten}`;
const names = rows.map(nameOf);
const regions = regionIndex(names, rows.filter((row) => row[3] === 'L').map(nameOf));
const read = (text: string, service?: ChatService): ChatReading => readChat(text, { now: CHAT_NOW, regions, ...(service ? { service } : {}) });
const reasons = (chat: ChatReading, field: string): string[] => chat.checks.filter((check) => check.field === field).map((check) => check.reason);

describe('pembaca chat: isian berlabel', () => {
  it('membaca label biasa', () => {
    const chat = read('Nama: Budi\nWA: 0812-0000-0101\nAlamat: Jl Mawar 5 Desa Made\nPesanan: nasi goreng 2\nBeli di: Warung Barokah');
    expect(chat.customer).toEqual({ name: 'Budi', phone: '081200000101' });
    expect(chat.destination.address).toBe('Jl Mawar 5 Desa Made');
    expect(chat.destination.region.name).toBe('Made, Lamongan, Lamongan');
    expect(chat.items).toEqual(['nasi goreng 2']);
    expect(chat.pickup.outlet).toBe('Warung Barokah');
    expect(chat.service.code).toBe('ED_FOOD');
  });
  it('membaca beberapa label dalam satu baris', () => {
    const chat = read('Nama: Joko Alamat: Jl Mawar 88 No HP: 081200000102 Pesanan: soto ayam 2 es teh 2 Tempat: soto cak har');
    expect(chat.customer).toEqual({ name: 'Joko', phone: '081200000102' });
    expect(chat.destination.address).toBe('Jl Mawar 88');
    expect(chat.items).toEqual(['soto ayam 2', 'es teh 2']);
    expect(chat.pickup.outlet).toBe('soto cak har');
  });
  it.each([
    ['Nama = Tono\nAlamat = Jl Mawar 4', 'Tono', 'Jl Mawar 4'],
    ['nama - Tono\nalamat - Jl Mawar 4', 'Tono', 'Jl Mawar 4'],
    ['Nama Tono\nAlamat Jl Mawar 4', 'Tono', 'Jl Mawar 4'],
    ['NAMA :Tono\nALAMAT :Jl Mawar 4', 'Tono', 'Jl Mawar 4'],
    ['Nama\nTono\nAlamat\nJl Mawar 4', 'Tono', 'Jl Mawar 4'],
    ['Nama:\nTono\n\nAlamat:\nJl Mawar 4', 'Tono', 'Jl Mawar 4'],
    ['Nma: Tono\nAlmat: Jl Mawar 4', 'Tono', 'Jl Mawar 4'],
    ['Nama lengkap saya: Tono\nAlamat rumah saya: Jl Mawar 4', 'Tono', 'Jl Mawar 4'],
    ['1. Nama : Tono\n2. Alamat : Jl Mawar 4', 'Tono', 'Jl Mawar 4'],
  ])('mengenali bentuk penulisan label %j', (text, name, address) => {
    const chat = read(text);
    expect(chat.customer.name).toBe(name);
    expect(chat.destination.address).toBe(address);
  });
  it('baris bertitik dua di dalam daftar pesanan tetap menjadi pesanan', () => {
    const chat = read('Nama: Tono\nPesanan:\nNasi goreng : 2\nEs teh : 1\nAlamat: Jl Mawar 4');
    expect(chat.items).toEqual(['Nasi goreng : 2', 'Es teh : 1']);
    expect(chat.destination.address).toBe('Jl Mawar 4');
  });
  it('nilai berlabel boleh memuat nama, alamat, dan nomor sekaligus', () => {
    const chat = read('Pengirim: Rosa, Jl Mawar 3 (081200000103)\nPenerima: Bu Lilik Ds Karanglangit 081200000104\nBarang: baju 1 kresek');
    expect(chat.customer).toEqual({ name: 'Rosa', phone: '081200000103' });
    expect(chat.pickup.address).toBe('Jl Mawar 3');
    expect(chat.recipient).toEqual({ name: 'Bu Lilik', phone: '081200000104' });
    expect(chat.destination.address).toBe('Ds Karanglangit');
    expect(chat.items).toEqual(['baju 1 kresek']);
    expect(chat.service.code).toBe('ED_SEND');
  });
  it('bagian Pengirim dan Penerima boleh ditulis per baris', () => {
    const chat = read('PENGIRIM\nRosa\n081200000105\nJl Mawar 3\nPENERIMA\nLilik\n081200000106\nJl Melati 9\nisi dokumen');
    expect(chat.customer).toEqual({ name: 'Rosa', phone: '081200000105' });
    expect(chat.pickup.address).toBe('Jl Mawar 3');
    expect(chat.recipient).toEqual({ name: 'Lilik', phone: '081200000106' });
    expect(chat.destination.address).toBe('Jl Melati 9');
    expect(chat.items).toEqual(['dokumen']);
  });
  it('catatan tidak dipotong dan tidak dibaca sebagai alamat atau nomor pelanggan', () => {
    const chat = read('Nama: Tono\nWA: 081200000107\nAlamat: Jl Mawar 4\nPesanan: sate 10 tusuk\nCatatan: kalau sampai depan gang telepon 081200000108, titip di satpam');
    expect(chat.notes).toEqual(['kalau sampai depan gang telepon 081200000108, titip di satpam']);
    expect(chat.customer.phone).toBe('081200000107');
    expect(chat.destination.address).toBe('Jl Mawar 4');
  });
  it('label tanpa isi tidak mengambil isi label berikutnya', () => {
    const chat = read('Nama Pelanggan :\nNo. WA : 081200000109\nAlamat Pengantaran :\nDetail pesanan : bakso 2');
    expect(chat.customer).toEqual({ name: null, phone: '081200000109' });
    expect(chat.destination.address).toBeNull();
    expect(chat.items).toEqual(['bakso 2']);
  });
  it('format baku admin yang masih kosong tidak menghasilkan isian apa pun', () => {
    for (const code of ['ED_FOOD', 'ED_SHOP', 'ED_SEND', 'ED_BIKE', 'ED_CAR'] as const) {
      const chat = read(orderChatTemplate(code));
      expect(chat.service.code).toBe(code);
      expect([chat.customer.name, chat.customer.phone, chat.recipient.name, chat.pickup.outlet, chat.pickup.address, chat.destination.address, chat.items, chat.notes]).toEqual([null, null, null, null, null, null, [], []]);
    }
  });
  it('format baku Ed Send terisi lengkap', () => {
    const chat = read('ED SEND\nNama Pengirim : Rosa\nAlamat ambil : Jl. Mawar gang 1 no 3\nNo. WA : 081200000110\n\nNama Penerima : Ibu Lilik\nAlamat antar : Dsn. Sawo Ds. Karanglangit\nNo. WA : 081200000111\n\nBarang yg dikirim : Baju 1 kresek\nPembayaran Ongkir : penerima\n\nCatatan u/ Driver : jangan dilipat');
    expect(chat.customer).toEqual({ name: 'Rosa', phone: '081200000110' });
    expect(chat.recipient).toEqual({ name: 'Ibu Lilik', phone: '081200000111' });
    expect(chat.pickup.address).toBe('Jl. Mawar gang 1 no 3');
    expect(chat.destination.address).toBe('Dsn. Sawo Ds. Karanglangit');
    expect(chat.destination.region.name).toBe('Karanglangit, Lamongan, Lamongan');
    expect([chat.items, chat.payer, chat.notes]).toEqual([['Baju 1 kresek'], 'RECIPIENT', ['jangan dilipat']]);
  });
});

describe('pembaca chat: kalimat bebas', () => {
  it('pesan, di, antar ke, atas nama, dan nomor dalam satu kalimat', () => {
    const chat = read('kak mau pesen mie ayam 2 sama es jeruk 1 di warung bu sri, anter ke jl mawar no 12 sidoharjo ya, a.n Rina 081200000112, bayar cod');
    expect(chat.service.code).toBe('ED_FOOD');
    expect(chat.items).toEqual(['mie ayam 2', 'es jeruk 1']);
    expect(chat.pickup.outlet).toBe('warung bu sri');
    expect(chat.destination.address).toBe('jl mawar no 12 sidoharjo');
    expect(chat.destination.region.name).toBe('Sidoharjo, Lamongan, Lamongan');
    expect(chat.customer).toEqual({ name: 'Rina', phone: '081200000112' });
    expect(chat.payment).toBe('CASH_COD');
  });
  it('tanpa tanda baca sama sekali', () => {
    const chat = read('belikan sate ayam 20 tusuk di sate pak kumis antar ke perum graha indah d5 atas nama sinta 081200000113 transfer');
    expect(chat.items).toEqual(['sate ayam 20 tusuk']);
    expect(chat.pickup.outlet).toBe('sate pak kumis');
    expect(chat.destination.address).toBe('perum graha indah d5');
    expect(chat.customer).toEqual({ name: 'sinta', phone: '081200000113' });
    expect(chat.payment).toBe('BANK_TRANSFER');
  });
  it('tiap hal di baris sendiri tanpa label', () => {
    const chat = read('Ayam geprek 2 level 3\nes teh 1\nPerum Mawar Residence blok C12\nDinda\n081200000114');
    expect(chat.items).toEqual(['Ayam geprek 2 level 3', 'es teh 1']);
    expect(chat.destination.address).toBe('Perum Mawar Residence blok C12');
    expect(chat.customer).toEqual({ name: 'Dinda', phone: '081200000114' });
  });
  it('nama orang yang juga kata biasa tetap dikenali bila bergelar atau berhuruf besar', () => {
    const chat = read('Pengirim\nAulia\n081200000130\nJl Mawar 21\n\nPenerima\nMas Bagus\n081200000131\nJl Melati 9\n\nIsi: charger laptop');
    expect(chat.recipient).toEqual({ name: 'Mas Bagus', phone: '081200000131' });
    expect(chat.destination.address).toBe('Jl Melati 9');
  });
  it('orang atau toko yang disusul alamatnya dipisah menjadi nama dan alamat', () => {
    const chat = read('Pengirim: toko sinar jaya jl lamongrejo 081200000132\nPenerima: bu ningsih ds. plosowahyu rt 2 081200000133\nBarang: kue');
    expect(chat.customer).toEqual({ name: 'toko sinar jaya', phone: '081200000132' });
    expect(chat.pickup.address).toBe('jl lamongrejo');
    expect(chat.recipient).toEqual({ name: 'bu ningsih', phone: '081200000133' });
    expect(chat.destination.address).toBe('ds. plosowahyu rt 2');
    expect(read('ayam geprek 2\nBu Lilik perum mawar blok C5\n081200000134')).toMatchObject({ customer: { name: 'Bu Lilik' }, destination: { address: 'perum mawar blok C5' } });
  });
  it('judul layanan bukan nama atau pesanan', () => {
    expect(read('Min ed send\nambil paket di jl mawar 1 antar ke jl melati 2').customer.name).toBeNull();
    expect(read('Min ed random dong, minta tolong antriin BPJS di kantor BPJS Lamongan besok').items).toEqual(['antriin BPJS']);
  });
  it('alamat antar di baris baru tidak ikut masuk ke tempat beli', () => {
    const chat = read('Kak minta tolong belanjakan\n-telur 1kg\n-gula 1kg\nAlfamart terdekat aja\nDsn Beru Ds. Rejosari Deket rmh pak RT\n081200000135 (Ayu)');
    expect(chat.pickup.outlet).toBe('Alfamart terdekat');
    expect(chat.destination.address).toBe('Dsn Beru Ds. Rejosari Deket rmh pak RT');
    expect(chat.customer).toEqual({ name: 'Ayu', phone: '081200000135' });
  });
  it('bahasa Jawa', () => {
    const chat = read('Mas tulung tukokno sego boran 3 bungkus ndek alun-alun, terno nang omahku Sidokumpul gang 4 cat ijo. Suwun');
    expect(chat.service.code).toBe('ED_FOOD');
    expect(chat.items).toEqual(['sego boran 3 bungkus']);
    expect(chat.pickup.outlet ?? chat.pickup.address).toBe('alun-alun');
    expect(chat.destination.address).toBe('omahku Sidokumpul gang 4 cat ijo');
    expect(chat.destination.region.name).toBe('Sidokumpul, Lamongan, Lamongan');
  });
  it('kata depan disingkat', () => {
    const chat = read('psn bakso 2 d bakso pak man jl kusuma bangsa. kirim k jl kyai amin gg buntu');
    expect(chat.pickup).toMatchObject({ outlet: 'bakso pak man', address: 'jl kusuma bangsa' });
    expect(chat.destination.address).toBe('jl kyai amin gg buntu');
  });
  it('antar barang dari satu tempat ke tempat lain', () => {
    const chat = read('tolong ambilkan kunci motor di kos mawar jl soewoko 5, terus antar ke parkiran RSUD soegiri, saya Yoga 081200000115');
    expect(chat.service.code).toBe('ED_SEND');
    expect(chat.items).toEqual(['kunci motor']);
    expect(chat.pickup.address).toBe('kos mawar jl soewoko 5');
    expect(chat.destination.address).toBe('parkiran RSUD soegiri');
    expect(chat.customer).toEqual({ name: 'Yoga', phone: '081200000115' });
  });
  it('penerima disebut di depan alamatnya, nomornya di belakang', () => {
    const chat = read('mas anterin paket dari rumahku jl mawar 10 ke bu siti perum graha indah blok c5 081200000116 ya');
    expect(chat.recipient).toEqual({ name: 'bu siti', phone: '081200000116' });
    expect(chat.destination.address).toBe('perum graha indah blok c5');
    expect(chat.pickup.address).toBe('rumahku jl mawar 10');
    expect(chat.customer).toEqual({ name: null, phone: null });
  });
  it('jemput penumpang', () => {
    const chat = read('jemput saya di stasiun lamongan antar ke rsud soegiri 1 orang, skrg');
    expect(chat.service.code).toBe('ED_BIKE');
    expect(chat.pickup.address).toBe('stasiun lamongan');
    expect(chat.destination.address).toBe('rsud soegiri');
    expect(chat.passengers).toBe(1);
    expect(chat.schedule).toMatchObject({ now: true, at: null });
  });
  it('sewa mobil dengan jadwal dan jumlah orang', () => {
    const chat = read('mau pesan mobil ke bandara juanda besok jam 5 pagi 4 orang jemput di sukodadi');
    expect(chat.service.code).toBe('ED_CAR');
    expect(chat.destination.address).toBe('bandara juanda');
    expect(chat.pickup.address).toBe('sukodadi');
    expect(chat.pickup.region.name).toBe('Sukodadi, Sukodadi, Lamongan');
    expect([chat.passengers, chat.schedule?.at]).toEqual([4, '2026-12-23T05:00']);
  });
  it('bantuan harian', () => {
    const chat = read('kak bisa bantuin angkat lemari pindahan kos? lokasi jl sunan giri 12, besok jam 9. Dimas 081200000117');
    expect(chat.service.code).toBe('ED_RANDOM');
    expect(chat.items).toEqual(['angkat lemari pindahan kos']);
    expect(chat.destination.address).toBe('jl sunan giri 12');
    expect(chat.customer).toEqual({ name: 'Dimas', phone: '081200000117' });
  });
  it('kata depan di dalam alamat tidak memotong alamat', () => {
    expect(read('kirim ke rumah di belakang masjid jami desa made gang masuk ke kiri 50 meter').destination.address).toBe('rumah di belakang masjid jami desa made gang masuk ke kiri 50 meter');
    expect(read('Alamat: perum made karya, dari gapura lurus ke utara, rumah pojok').destination.address).toBe('perum made karya, dari gapura lurus ke utara, rumah pojok');
  });
  it('permintaan khusus masuk catatan, bukan pesanan atau alamat', () => {
    const chat = read('pesan bakso 2 di bakso pak man, jangan pakai mie. antar ke jl mawar 5, nanti wa aja kalau sudah di depan. Rudi 081200000118');
    expect(chat.items).toEqual(['bakso 2']);
    expect(chat.destination.address).toBe('jl mawar 5');
    expect(chat.notes).toEqual(['jangan pakai mie', 'nanti wa aja kalau sudah di depan']);
    expect(chat.customer.name).toBe('Rudi');
  });
  it('total belanja, ongkir ditanggung siapa', () => {
    expect(read('beli martabak 1 (35rb) sama terang bulan 1 (28rb) total 63rb di martabak holland').purchase).toBe(63000);
    expect(read('kirim dokumen dari jl mawar 1 ke jl melati 2, ongkir ditanggung penerima').payer).toBe('RECIPIENT');
    expect(read('kirim dokumen dari jl mawar 1 ke jl melati 2, bayar ongkir di pengirim').payer).toBe('SENDER');
  });
});

describe('pembaca chat: daftar pesanan', () => {
  it.each<[string, string[]]>([
    ['pesan nasi goreng 2, mie goreng 1, es teh 3', ['nasi goreng 2', 'mie goreng 1', 'es teh 3']],
    ['pesan nasi goreng 2 dan es teh 2 sama kerupuk 1', ['nasi goreng 2', 'es teh 2', 'kerupuk 1']],
    ['pesan 2 nasi goreng + 1 es teh', ['2 nasi goreng', '1 es teh']],
    ['pesan 2 nasi goreng 1 es teh', ['2 nasi goreng', '1 es teh']],
    ['pesan soto ayam 2 es teh 2 kerupuk 1', ['soto ayam 2', 'es teh 2', 'kerupuk 1']],
    ['pesan ayam geprek 1 level 3', ['ayam geprek 1 level 3']],
    ['pesan ayam geprek 1, level 3, es teh 1', ['ayam geprek 1, level 3', 'es teh 1']],
    ['pesan nasi kuning 25 kotak (isi telur, ayam suwir, sambel goreng)', ['nasi kuning 25 kotak (isi telur, ayam suwir, sambel goreng)']],
    ['beli gula 1/2 kg, telur 1kg, minyak 2lt', ['gula 1/2 kg', 'telur 1kg', 'minyak 2lt']],
    ['Pesanan:\n1. Nasi goreng x2\n2. Es teh (3)\n3. Kerupuk = 1', ['Nasi goreng x2', 'Es teh (3)', 'Kerupuk = 1']],
    ['pesan es teh 2 yang satu tawar', ['es teh 2 yang satu tawar']],
  ])('%j', (text, items) => {
    expect(read(text).items).toEqual(items);
  });
});

describe('pembaca chat: jenis layanan', () => {
  it.each<[string, ChatService | null]>([
    ['ED FOOD\nNama: Tono', 'ED_FOOD'], ['edshop beli sabun', 'ED_SHOP'], ['ed-random tolong bersihkan kos', 'ED_RANDOM'],
    ['belikan seblak ceker 1', 'ED_FOOD'], ['beliin semen 2 sak di TB Makmur', 'ED_SHOP'], ['titip beli paracetamol di apotek', 'ED_SHOP'],
    ['kirim undangan 20 biji dari Babat ke Paciran bisa?', 'ED_SEND'], ['ojek dong dari unisla ke pasar tingkat', 'ED_BIKE'],
    ['jemput anakku di sekolah SDN Made antar pulang', 'ED_BIKE'], ['jemput ibu di stasiun 4 orang bawa koper', 'ED_CAR'],
    ['sewa mobil ke surabaya besok', 'ED_CAR'], ['tolong antriin BPJS besok pagi', 'ED_RANDOM'],
    ['antar paket ke bengkel mobil jaya', 'ED_SEND'], ['beli aki motor 1 di toko sparepart', 'ED_SHOP'],
    ['halo kak ongkir ke made berapa ya?', null], ['makasih ya kak pesanan kemarin sudah sampai, enak semua', null], ['siap kak ditunggu ya, nanti saya kabari lagi', null],
    ['halo kak', null], ['kak yang kemarin order nomor CED-000123 kok belum datang ya? sudah 1 jam', null],
  ])('%j menjadi %s', (text, code) => {
    expect(read(text).service.code).toBe(code);
  });
  it('dua layanan disebut bersamaan berarti bertentangan', () => {
    expect(read('ED FOOD / ED SEND\nNama: Tono').service).toMatchObject({ code: null, conflict: true });
  });
  it('layanan yang sudah dipilih admin tidak diganti, dan ikut menentukan arti kata depan', () => {
    const chat = read('tolong ambil di toko kaca jl mawar 2, antar ke jl melati 3', 'ED_SHOP');
    expect(chat.service.code).toBe('ED_SHOP');
    expect(chat.pickup).toMatchObject({ outlet: 'toko kaca', address: 'jl mawar 2' });
  });
});

describe('pembaca chat: bukan pesanan', () => {
  it.each(['makasih ya kak pesanan kemarin sudah sampai, enak semua', 'siap kak ditunggu ya, nanti saya kabari lagi', 'halo kak', 'P', 'kak yang kemarin order nomor CED-000123 kok belum datang ya? sudah 1 jam'])('%j tidak mengisi apa pun', (text) => {
    const chat = read(text);
    expect([chat.customer.name, chat.customer.phone, chat.pickup.outlet, chat.pickup.address, chat.destination.address, chat.destination.region.name, chat.items, chat.payment]).toEqual([null, null, null, null, null, null, [], null]);
  });
  it('pertanyaan ongkir hanya mengisi region', () => {
    const chat = read('halo kak ongkir ke made berapa ya?');
    expect(chat.destination.region.name).toBe('Made, Lamongan, Lamongan');
    expect(chat.items).toEqual([]);
  });
});

describe('pembaca chat: yang perlu dicek admin', () => {
  it('desa yang tidak pasti disebut alasannya', () => {
    const chat = read('Nama: Tono\nAlamat: Jl Mawar 2 desa sidomulyo\nPesanan: bakso 2');
    expect(chat.destination.region.name).toBeNull();
    expect(chat.destination.region.candidates.length).toBeGreaterThan(1);
    expect(reasons(chat, 'destination_region')[0]).toMatch(/desa bernama Sidomulyo/);
  });
  it('jam tanpa pagi atau sore', () => {
    expect(reasons(read('jemput di jl mawar 1 ke stasiun besok jam 8'), 'schedule')[0]).toMatch(/pagi atau sore/i);
  });
  it('nomor yang salah ketik disebut, tidak dikarang', () => {
    const chat = read('Nama: Tono\nWA: 0812-000\nAlamat: Jl Mawar 2');
    expect(chat.customer.phone).toBeNull();
    expect(reasons(chat, 'customer_phone')[0]).toMatch(/0812-000/);
  });
  it('dua cara bayar yang berbeda tidak dipilih sendiri', () => {
    const chat = read('pesan bakso 2 antar ke jl mawar 1 bisa cod atau transfer');
    expect(chat.payment).toBeNull();
    expect(reasons(chat, 'payment')).toHaveLength(1);
  });
  it('nomor kedua yang bukan penerima disimpan di catatan', () => {
    const chat = read('Nama: Tono\nWA: 081200000120\nAlamat: Jl Mawar 2\nPesanan: bakso 2\nkalau tidak diangkat 081200000121');
    expect(chat.customer.phone).toBe('081200000120');
    expect(chat.notes.join('\n')).toContain('081200000121');
  });
  it('bagian yang tidak terbaca ditunjukkan, tidak hilang', () => {
    const chat = read('Nama: Tono\nAlamat: Jl Mawar 2\nPesanan: bakso 2\nqwerty zxcvb asdfg hjkl');
    expect([...chat.notes, ...chat.unread].join(' ')).toContain('qwerty zxcvb asdfg hjkl');
  });
});

describe('pembaca chat: format resmi dan isian yang meragukan', () => {
  it('jumlah sesudah kurung tetap menempel pada pesanannya', () => {
    const chat = read('*ED FOOD REGULER*\n*•Nama Pelanggan :* Rina\n*•Detail pesanan (Nama Pesanan+Jumlah) :*\n1. Paket Kenyang (Nasi Goreng Geprek + Es Teh) = 1\n2. Es Jeruk (tanpa gula) 2\n*Ket. Khusus (optional):*\n_____');
    expect(chat.items).toEqual(['Paket Kenyang (Nasi Goreng Geprek + Es Teh) = 1', 'Es Jeruk (tanpa gula) 2']);
  });
  it('kata "ga" dan "tidak" di depan pesanan tidak pernah hilang', () => {
    expect(read('Pesanan: ga pake nasi tumis kangkung 1').items.join(' ')).toContain('ga pake nasi tumis kangkung');
    expect(read('Detail pesanan: tidak pedas ayam geprek 2').items.join(' ') + read('Detail pesanan: tidak pedas ayam geprek 2').notes.join(' ')).toContain('tidak pedas');
  });
  it('tanda tebal yang tertinggal tidak ikut masuk nama', () => {
    expect(read('*•Nama Pelanggan :*hengky\n•No. WA : 081200000130').customer.name).toBe('hengky');
  });
  it('nomor pendek di label WA bukan pesanan', () => {
    const chat = read('Nama: Sari\nWA: 1234\nAlamat: Jl Mawar 2');
    expect(chat.items).toEqual([]);
    expect(chat.customer.phone).toBeNull();
    expect(reasons(chat, 'customer_phone')[0]).toMatch(/1234/);
  });
  it('baris kedua dari "Barang:" tidak dibaca sebagai nama orang', () => {
    const chat = read('Barang: paket kaca\nlapisi busa\nCatatan: telepon sebelum tiba', 'ED_SEND');
    expect(chat.customer.name).toBeNull();
    expect([...chat.items, ...chat.notes].join('\n')).toContain('lapisi busa');
  });
  it('isi label nama dipakai utuh walau memuat kata "pengirim"', () => {
    const chat = read('Nama pengirim: Toko Pengirim Jaya\nNama penerima: penerima uji\nBarang: dokumen', 'ED_SEND');
    expect(chat.customer.name).toBe('Toko Pengirim Jaya');
    expect(chat.recipient.name).toBe('penerima uji');
  });
  it('label "Alamat jemput" menang atas label tempat beli bila layanannya antar orang', () => {
    const chat = read('Nama resto: Warung Uji\nAlamat jemput: Jl Mawar 1\nAlamat tujuan: Jl Melati 2\nJumlah penumpang: 3', 'ED_CAR');
    expect(chat.pickup.address).toBe('Jl Mawar 1');
    expect(chat.unread.join(' ')).toContain('Warung Uji');
  });
  it('"Nama Penumpang" di Ed Send tidak dijadikan nama pengirim', () => {
    const chat = read('ED SEND\nNama Penumpang: Andini\nBarang: dokumen');
    expect(chat.customer.name).toBeNull();
    expect(chat.unread.join(' ')).toContain('Andini');
  });
  it('dua pilihan yang dipisah "atau" diminta dicek', () => {
    const chat = read('Belikan nasi 2 porsi di Warung Uji atau Warung Lain. Antar ke Jl Mawar 1 atau Jl Melati 2');
    expect(reasons(chat, 'outlet')).toHaveLength(1);
    expect(reasons(chat, 'destination')).toHaveLength(1);
  });
  it('alamat yang hanya tertulis "rumah" tidak dianggap alamat', () => {
    const chat = read('tolong beli nasi goreng 2 dan antar ke rumah');
    expect(chat.destination.address).toBeNull();
    expect(reasons(chat, 'destination')[0]).toMatch(/rumah/);
  });
  it('patokan dalam kurung sesudah nama tempat menjadi alamatnya', () => {
    const chat = read('Alamat dan Nama tempat pembelian : Ayam Uji Basrah (Depannya Pegadaian)\nDetail pesanan: ayam goreng 1');
    expect(chat.pickup.outlet).toBe('Ayam Uji Basrah');
    expect(chat.pickup.address).toBe('Depannya Pegadaian');
  });
  it('pesanan yang ditulis di kolom tempat beli dipindah ke pesanan', () => {
    const chat = read('Alamat dan Nama tempat pembelian : restu bundo - rendang daging(4)');
    expect(chat.pickup.outlet).toBe('restu bundo');
    expect(chat.items).toEqual(['rendang daging(4)']);
    expect(read('Tempat beli: Warung Pecel Jl Mawar 5, Banjar Anyar\nPesanan: pecel 2').pickup.address).toBe('Jl Mawar 5, Banjar Anyar');
  });
  it('"Alamat ambil" tetap alamat ambil walau layanannya belum jelas', () => {
    expect(read('Alamat ambil: Jalan Uji').pickup.address).toBe('Jalan Uji');
    expect(read('Alamat ambil: Jalan Uji').destination.address).toBeNull();
  });
  it('keterangan di bawah pesanan tidak hilang', () => {
    const chat = read('Belanja: sabun uji 2\nukuran besar\nCatatan: jangan ganti', 'ED_SHOP');
    expect(chat.items.join(' ') + chat.notes.join(' ')).toContain('ukuran besar');
  });
  it('kode operator dalam kurung tetap satu nomor', () => {
    const chat = read('atas nama Rina (0812) 0000-0131');
    expect(chat.customer).toEqual({ name: 'Rina', phone: '081200000131' });
  });
  it('nama jalan tidak menentukan jenis layanan', () => {
    expect(read('Ojek jemput di Jalan Kopi 1, antar ke Jalan Contoh 2, 1 orang').service.code).toBe('ED_BIKE');
    expect(read('Mobil jemput di Jalan Uji 1, antar ke Jalan Contoh 2, 3 penumpang').service.code).toBe('ED_CAR');
    expect(read('antar ke Jalan Contoh 2').service.code).toBeNull();
  });
});

describe('pembaca chat: keterangan dalam kurung', () => {
  it('ditulis utuh seperti aslinya, termasuk kata penolakan di ujungnya', () => {
    expect(read('pesen nasi goreng 2 (1 pedes 1 gak) sama es teh 1 di warung barokah').items).toEqual(['nasi goreng 2 (1 pedes 1 gak)', 'es teh 1']);
    expect(read('Pesanan:\n- nasi goreng 2 (1 pedes 1 enggak)\n- es teh 1 (gulanya dikit ya)\nBeli di: Warung Barokah').items).toEqual(['nasi goreng 2 (1 pedes 1 enggak)', 'es teh 1 (gulanya dikit ya)']);
  });
});

describe('pembaca chat: "buat" dan "untuk"', () => {
  it('orang dan alamat sesudah "buat" tidak menempel ke nama tempat beli', () => {
    const chat = read('pesen nasi goreng 2 di warung barokah buat Rina di jl mawar 2');
    expect(chat.pickup.outlet).toBe('warung barokah');
    expect(chat.customer.name).toBe('Rina');
    expect(chat.destination.address).toBe('jl mawar 2');
    const titled = read('pesen bakso 3 di depot sari buat bu Siti jl melati 4');
    expect([titled.pickup.outlet, titled.customer.name, titled.destination.address]).toEqual(['depot sari', 'bu Siti', 'jl melati 4']);
  });
  it('alamat sesudah "untuk" menjadi tujuan', () => {
    const chat = read('mie ayam 2 di warung pak no untuk rumah jl kenanga 3');
    expect([chat.pickup.outlet, chat.destination.address]).toEqual(['warung pak no', 'rumah jl kenanga 3']);
  });
  it('keperluan dan sebutan keluarga menjadi catatan', () => {
    const event = read('beli roti 2 di toko maju untuk acara kantor antar ke jl melati 4');
    expect([event.pickup.outlet, event.destination.address, event.notes]).toEqual(['toko maju', 'jl melati 4', ['untuk acara kantor']]);
    const kin = read('beli bakso 2 di depot sari buat ibu saya, antar ke jl melati 4');
    expect([kin.pickup.outlet, kin.destination.address, kin.notes]).toEqual(['depot sari', 'jl melati 4', ['buat ibu saya']]);
  });
  it('tempat beli boleh disebut belakangan', () => {
    for (const text of ['pesen nasi goreng 2 buat Rina di jl mawar 2, belinya di warung barokah', 'nasi goreng 2 buat ibu saya di jl mawar 2 beli di warung barokah']) {
      const chat = read(text);
      expect([chat.items, chat.pickup.outlet, chat.destination.address, chat.checks]).toEqual([['nasi goreng 2'], 'warung barokah', 'jl mawar 2', []]);
    }
  });
});

describe('pembaca chat: pengirim toko dan alamat yang baru nama desa', () => {
  it('toko di label pengirim menjadi nama pengirim bila alamat ambilnya ditulis sendiri', () => {
    const chat = read('Pengirim: Toko Sari 081200000303\nAmbil: Jl Uji 1\nPenerima: Bu Tin 081200000304\nAntar ke: Jl Uji 9 Plosowahyu\nBarang: kue 2 dus');
    expect([chat.customer.name, chat.pickup.address, chat.recipient.name, chat.unread, chat.checks]).toEqual(['Toko Sari', 'Jl Uji 1', 'Bu Tin', [], []]);
  });
  it('alamat yang hanya nama desa tetap terisi dan ditandai belum lengkap', () => {
    const chat = read('pesen bakso 2 di warung uji antar ke Plosowahyu');
    expect(chat.destination.address).toBe('Plosowahyu');
    expect(chat.destination.region.name).toContain('Plosowahyu');
    expect(chat.checks).toContainEqual({ field: 'destination', reason: 'Baru nama desanya. Minta alamat lengkap.' });
    expect(read('pesen bakso 2 di warung uji antar ke ds Plosowahyu rt 2').checks).toEqual([]);
  });
});

describe('pembaca chat: tahan terhadap isi apa pun', () => {
  it('tidak pernah gagal dan tetap cepat', () => {
    const odd = ['', '   ', '\n\n\n', '::::', 'a'.repeat(4000), 'nama '.repeat(800), '08'.repeat(2000), ', , , ,', '((((((', 'ke ke ke ke ke di di di', 'Nama:\nNama:\nNama:', '\u0000\u0001', '🍔🍕'.repeat(500), 'jl '.repeat(1300), '1 2 3 4 5 6 7 8 9 '.repeat(200)];
    const start = performance.now();
    for (const text of odd) expect(() => read(text)).not.toThrow();
    expect(performance.now() - start).toBeLessThan(4000);
  });
});

describe('kebiasaan menulis yang ditemukan dari chat contoh terakhir', () => {
  it('"wa nya" di depan nomor tidak ikut menjadi alamat', () => {
    const chat = readChat('ambilin berkas di kantor pajak trs anter ke bu Retno desa Tambakboyo tikung wa nya 085155550103. sy Hadi 085155550104', { service: 'ED_SEND' });
    expect(chat.destination.address).toBe('desa Tambakboyo tikung'); expect(chat.recipient.phone).toBe('085155550103');
  });
  it('"bayarnya sm penerima" adalah pembayar ongkir', () => {
    expect(readChat('kirim kue ke Mbak Fira perum deket blok d3 085155550110, bayarnya sm penerima', { service: 'ED_SEND' })).toMatchObject({ payer: 'RECIPIENT', unread: [] });
  });
  it('total dengan "kira2" tetap terbaca sebagai nominal belanja, bukan nama tempat', () => {
    const chat = readChat('beli tahu di pasar sidoharjo total kira2 60rb antar jl mawar 2 made', { service: 'ED_SHOP' });
    expect(chat.purchase).toBe(60_000); expect(chat.pickup.outlet).toBe('pasar sidoharjo');
  });
  it('"ber 5" berarti lima penumpang', () => {
    expect(readChat('mobil bs? jemput di stasiun babat ke juanda ber 5 bawa koper 3', { service: 'ED_CAR' })).toMatchObject({ passengers: 5, destination: { address: 'juanda' } });
  });
  it('kata yang dipanjangkan dan angka di belakang nama tidak masuk ke pesanan', () => {
    const chat = readChat('kaakk pesennn mie gacoan lv 3 dua, udang keju 1, anterin ke smk 1 lamongan atas nama kelas xi tkj 2, cod', { service: 'ED_FOOD' });
    expect(chat.customer.name).toBe('kelas xi tkj 2'); expect(chat.items).toEqual(['mie gacoan lv 3 dua', 'udang keju 1']);
  });
});

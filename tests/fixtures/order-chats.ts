/**
 * Contoh chat pesanan yang tidak beraturan (Cak Ed, 22 Des 2026). Semua nama, nomor, dan alamat rumah karangan; nama desa, jalan besar, dan tempat umum
 * dipakai karena itulah yang harus dikenali parser. `expect` berisi apa yang akan diketik admin yang teliti:
 *   "inti | tambahan": bagian inti wajib ada; tambahan boleh ada di kolom itu atau di Catatan; kata lain tidak boleh ikut.
 *   null: kolom harus tetap kosong. Tidak ditulis: tidak dinilai.
 */
export type ChatExpect = {
  service?: string | null; name?: string | null; phone?: string | null; recipient?: string | null; recipientPhone?: string | null;
  place?: string | null; destination?: string | null; region?: string | null; origin?: string | null; items?: string[] | null;
  payment?: 'CASH_COD' | 'BANK_TRANSFER' | null; payer?: 'SENDER' | 'RECIPIENT' | null; passengers?: number | null; schedule?: string | null; purchase?: number | null; notes?: string | null;
};
export type ChatCase = { id: string; text: string; expect: ChatExpect };

/** Jam acuan untuk "besok", "nanti sore", dan "hari kamis": Selasa, 22 Des 2026 10.00 WIB. */
export const CHAT_NOW = new Date('2026-12-22T10:00:00+07:00');

export const DEV_CHATS: ChatCase[] = [
  // ---------------------------------------------------------------- Ed Food
  { id: 'F01', text: 'pak mau pesen nasi goreng 2 sama es teh 2 di warung barokah, anter ke jl veteran no 12 sidoharjo ya, a.n Rina 081200000001, bayar cod',
    expect: { service: 'ED_FOOD', name: 'Rina', phone: '081200000001', place: 'warung barokah', destination: 'jl veteran no 12 sidoharjo', region: 'Sidoharjo, Lamongan, Lamongan', items: ['nasi goreng 2', 'es teh 2'], payment: 'CASH_COD' } },
  { id: 'F02', text: 'Assalamualaikum min\nNama Budi\nAlamat jl raya made gg 3 no 5 ds made\nPesan ayam geprek 1 level 3 di geprek juara\nWA 081200000002',
    expect: { service: 'ED_FOOD', name: 'Budi', phone: '081200000002', place: 'geprek juara', destination: 'jl raya made gg 3 no 5 ds made', region: 'Made, Lamongan, Lamongan', items: ['ayam geprek 1 level 3'] } },
  { id: 'F03', text: 'Ayam geprek 2 level 3\nes teh 1\nPerum Demangan Residence blok C12\nDinda\n081200000003',
    expect: { service: 'ED_FOOD', name: 'Dinda', phone: '081200000003', destination: 'Perum Demangan Residence blok C12', region: null, items: ['Ayam geprek 2 level 3', 'es teh 1'] } },
  { id: 'F04', text: 'mas minta tolong belikan bubur ayam depan masjid agung 2 bungkus yg 1 ga pake kacang. anter ke kos putri bu tutik belakang unisla, makasih',
    expect: { service: 'ED_FOOD', name: null, phone: null, place: 'depan masjid agung | bubur ayam', destination: 'kos putri bu tutik belakang unisla', items: ['bubur ayam 2 bungkus | yg 1 ga pake kacang'] } },
  { id: 'F05', text: 'Mas tulung tukokno sego boran 3 bungkus ndek alun-alun, terno nang omahe mbak Yuli Sidokumpul gang 4 cat ijo. Suwun',
    expect: { service: 'ED_FOOD', place: 'alun-alun', destination: 'omahe mbak Yuli Sidokumpul gang 4 | cat ijo', region: 'Sidokumpul, Lamongan, Lamongan', items: ['sego boran 3 bungkus'] } },
  { id: 'F06', text: 'Min order\nBakso urat 2 porsi\nEs jeruk 2\nDi bakso pak man jl kusuma bangsa\nKirim ke SMAN 2 Lamongan ruang guru an Bu Erna\n081200000004\ntf ya',
    expect: { service: 'ED_FOOD', name: 'Bu Erna', phone: '081200000004', place: 'bakso pak man jl kusuma bangsa', destination: 'SMAN 2 Lamongan ruang guru', region: null, items: ['Bakso urat 2 porsi', 'Es jeruk 2'], payment: 'BANK_TRANSFER' } },
  { id: 'F07', text: '[10.15, 22/12/2026] Bu Ani: mas\n[10.15, 22/12/2026] Bu Ani: pesen sate ayam 20 tusuk\n[10.16, 22/12/2026] Bu Ani: di sate pak kumis alun2\n[10.16, 22/12/2026] Bu Ani: kirim ke jl andansari 15\n[10.17, 22/12/2026] Cak Ed Delivery: Baik bu, atas nama siapa?\n[10.17, 22/12/2026] Bu Ani: ani 081200000005',
    expect: { service: 'ED_FOOD', name: 'ani | bu', phone: '081200000005', place: 'sate pak kumis alun2', destination: 'jl andansari 15', region: null, items: ['sate ayam 20 tusuk'] } },
  { id: 'F08', text: '[22/12 18.05] +62 812-0000-0006: Halo kak mau order\n[22/12 18.05] +62 812-0000-0006: Mie ayam bakso 1, mie ayam ceker 2\n[22/12 18.06] +62 812-0000-0006: Mie ayam pak wo tumenggungan\n[22/12 18.06] +62 812-0000-0006: Alamat saya perum graha indah D5\n[22/12 18.07] +62 812-0000-0006: Atas nama Sinta',
    expect: { service: 'ED_FOOD', name: 'Sinta', phone: '081200000006', destination: 'perum graha indah D5', region: null, items: ['Mie ayam bakso 1', 'mie ayam ceker 2'] } },
  { id: 'F09', text: 'ED FOOD REGULER\n•Nama Pelanggan : Dewi\n•No. WA :\n081200000007\n•Alamat Pengantaran (Lengkap) : perum made karya blok d 8\n•Alamat dan Nama tempat pembelian : bakso pak man jl kusuma bangsa\n•Detail pesanan (Nama Pesanan+Jumlah) :\nbakso urat 2\nes jeruk 2\nKet. Khusus (optional): tidak pakai mie',
    expect: { service: 'ED_FOOD', name: 'Dewi', phone: '081200000007', place: 'bakso pak man jl kusuma bangsa', destination: 'perum made karya blok d 8', region: 'Made, Lamongan, Lamongan', items: ['bakso urat 2', 'es jeruk 2'], notes: 'tidak pakai mie' } },
  { id: 'F10', text: 'Nama Pelanggan = Toni\nNo WA = 081200000008\nAlamat Pengantaran = Jl Lamongrejo 45 (toko kaca)\nTempat pembelian = Ayam Goreng Nelongso\nDetail pesanan = Paket ayam penyet 3, nasi 1\nKet. = sambal dipisah',
    expect: { service: 'ED_FOOD', name: 'Toni', phone: '081200000008', place: 'Ayam Goreng Nelongso', destination: 'Jl Lamongrejo 45 | toko kaca', region: null, items: ['Paket ayam penyet 3', 'nasi 1'], notes: 'sambal dipisah' } },
  { id: 'F11', text: '- nama - Fitri\n- no hp - 081200000009\n- alamat - Sukorejo gg mawar 2\n- pesanan - nasi pecel 2, rawon 1\n- beli di - depot rukun',
    expect: { service: 'ED_FOOD', name: 'Fitri', phone: '081200000009', place: 'depot rukun', destination: 'Sukorejo gg mawar 2', region: 'Sukorejo, Lamongan, Lamongan', items: ['nasi pecel 2', 'rawon 1'] } },
  { id: 'F12', text: 'Nama: Joko Alamat: Jl Sunan Drajat 88 No HP: 081200000010 Pesanan: soto ayam 2 es teh 2 Tempat: soto cak har',
    expect: { service: 'ED_FOOD', name: 'Joko', phone: '081200000010', place: 'soto cak har', destination: 'Jl Sunan Drajat 88', region: null, items: ['soto ayam 2', 'es teh 2'] } },
  { id: 'F13', text: 'kak order martabak telor spesial 1 (35rb) sama terang bulan coklat keju 1 (28rb) total 63rb ya di martabak holland depan BRI. antar ke kantor pos lamongan bagian loket a/n Mas Dwi 0812-0000-0011',
    expect: { service: 'ED_FOOD', name: 'Mas Dwi', phone: '081200000011', place: 'martabak holland depan BRI', destination: 'kantor pos lamongan bagian loket', items: ['martabak telor spesial 1 | 35rb', 'terang bulan coklat keju 1 | 28rb'], purchase: 63000 } },
  { id: 'F14', text: 'kak psn ayam gorng krispi 2, nasi 2 d hisana jl basuki rahmat y.. kirim k jl kyai amin gg buntu rmh pagar item. a.n yanti. no wa 081200000012',
    expect: { service: 'ED_FOOD', name: 'yanti', phone: '081200000012', place: 'hisana jl basuki rahmat', destination: 'jl kyai amin gg buntu | rmh pagar item', region: null, items: ['ayam gorng krispi 2', 'nasi 2'] } },
  { id: 'F15', text: 'Pesan kopi susu gula aren 3 cup less sugar 1 yg 2 normal di Kopi Kenangan. Kirim Bank Jatim Lamongan lt 2 (mbak Intan)',
    expect: { service: 'ED_FOOD', place: 'Kopi Kenangan', destination: 'Bank Jatim Lamongan lt 2 | mbak Intan', region: null, items: ['kopi susu gula aren 3 cup | less sugar 1 yg 2 normal'] } },
  { id: 'F16', text: 'mau titip beli es degan 2 bungkus yang deket2 aja kak, ke perumnas made blok L no 4. nanti wa aja kalau sudah di depan. Rudi 081200000013',
    expect: { service: 'ED_FOOD', name: 'Rudi', phone: '081200000013', place: null, destination: 'perumnas made blok L no 4', region: 'Made, Lamongan, Lamongan', items: ['es degan 2 bungkus | yang deket2 aja'], notes: 'wa kalau sudah di depan | nanti aja' } },
  { id: 'F17', text: 'P\nmau pesen\nnasi bebek 2\ndi bebek carok\nke sini ya jl mastrip 21 depan bengkel\natas nama Agus',
    expect: { service: 'ED_FOOD', name: 'Agus', place: 'bebek carok', destination: 'jl mastrip 21 | depan bengkel', region: null, items: ['nasi bebek 2'] } },
  { id: 'F18', text: 'Tolong pesankan di Richeese Factory Lamongan:\n1. Combo Fire Chicken level 2 = 2\n2. Pink lava 1\n3. Fire fries (1)\ndikirim ke Desa Plosowahyu RT 02 RW 01, rumah Bpk Slamet timur mushola\nHP. 081200000014',
    expect: { service: 'ED_FOOD', phone: '081200000014', place: 'Richeese Factory | Lamongan', destination: 'Desa Plosowahyu RT 02 RW 01 | rumah Bpk Slamet timur mushola', region: 'Plosowahyu, Lamongan, Lamongan', items: ['Combo Fire Chicken level 2 = 2', 'Pink lava 1', 'Fire fries 1'] } },
  { id: 'F19', text: 'mbak aku pesen seblak ceker level 2 1 porsi, sama cireng 5rb. di seblak teh neneng jetis. Anterin ke kos griya ayu jl sunan giri 3 kamar 7, an Nabila, byr cash',
    expect: { service: 'ED_FOOD', name: 'Nabila', place: 'seblak teh neneng jetis', destination: 'kos griya ayu jl sunan giri 3 kamar 7', region: null, items: ['seblak ceker level 2 1 porsi', 'cireng 5rb'], payment: 'CASH_COD' } },
  { id: 'F20', text: 'Mas, kulo badhe pesen nasi liwet kaleh, teh anget kaleh. Tumbas ten warung mbok Jum. Diteraken ten griyo kulo Sukomulyo gang masjid nomer 8. Matur nuwun. Bu Darmi',
    expect: { service: 'ED_FOOD', name: 'Bu Darmi', place: 'warung mbok Jum', destination: 'griyo kulo Sukomulyo gang masjid nomer 8', region: 'Sukomulyo, Lamongan, Lamongan', items: ['nasi liwet kaleh', 'teh anget kaleh'] } },
  { id: 'F21', text: '*Nama*: Sari\n*WA*: 0812 0000 0015\n*Alamat lengkap*\nDsn Kaliotik Ds. Sidokumpul RT 3 RW 2\n(dekat pos kamling)\n*Orderan*\n- Nasi ayam bakar x2\n- Lele penyet x 1\n- Es teh jumbo (3)\n*Beli dimana*: Lesehan Mbak Ti',
    expect: { service: 'ED_FOOD', name: 'Sari', phone: '081200000015', place: 'Lesehan Mbak Ti', destination: 'Dsn Kaliotik Ds. Sidokumpul RT 3 RW 2 | dekat pos kamling', region: 'Sidokumpul, Lamongan, Lamongan', items: ['Nasi ayam bakar x2', 'Lele penyet x 1', 'Es teh jumbo 3'] } },
  { id: 'F22', text: 'Halo cak, 2 nasi padang rendang + 1 nasi padang ayam pop, minta kuah dipisah. RM Siang Malam. Ke Dinas Kesehatan lt.1 (Bu Wiwik) 081200000016. Transfer',
    expect: { service: 'ED_FOOD', name: 'Bu Wiwik', phone: '081200000016', place: 'RM Siang Malam', destination: 'Dinas Kesehatan lt.1 | Bu Wiwik', items: ['2 nasi padang rendang', '1 nasi padang ayam pop'], payment: 'BANK_TRANSFER', notes: 'kuah dipisah | minta' } },
  { id: 'F23', text: 'bisa pesen mcd gak kak? bigmac 1 paket medium cola zero, sama mcflurry oreo 1. rumahku tambakrigadung tikung gg pertama kiri jalan. ini hendra 081200000017',
    expect: { service: 'ED_FOOD', name: 'hendra', phone: '081200000017', place: 'mcd', destination: 'tambakrigadung tikung gg pertama kiri jalan | rumahku', region: 'Tambakrigadung, Tikung, Lamongan', items: ['bigmac 1 paket medium cola zero', 'mcflurry oreo 1'] } },
  { id: 'F24', text: 'Pesanan:\nNasi kuning 25 kotak (isi telur, ayam suwir, sambel goreng)\nDi catering bu Hj Maimunah jl raya mantup\nDiantar besok jam 10 pagi ke Balai Desa Sumberjo Sarirejo\nCP: 081200000018 Pak Carik',
    expect: { service: 'ED_FOOD', name: 'Pak Carik', phone: '081200000018', place: 'catering bu Hj Maimunah jl raya mantup', destination: 'Balai Desa Sumberjo Sarirejo', region: 'Sumberjo, Sarirejo, Lamongan', items: ['Nasi kuning 25 kotak | isi telur ayam suwir sambel goreng'], schedule: '2026-12-23T10:00' } },

  // ---------------------------------------------------------------- Ed Send
  { id: 'S01', text: 'mas tolong anterin paket dari rumahku jl basuki rahmat 10 ke bu siti perum graha indah blok c5 081200000020 ya',
    expect: { service: 'ED_SEND', name: null, phone: null, place: 'jl basuki rahmat 10 | rumahku', recipient: 'bu siti', recipientPhone: '081200000020', destination: 'perum graha indah blok c5', region: null, items: ['paket'] } },
  { id: 'S02', text: 'Min ed send\nPengirim: toko sinar jaya jl lamongrejo 081200000021\nPenerima: bu ningsih ds. plosowahyu rt 2 rw 1 dekat balai desa 081200000022\nBarang: kue ulang tahun\nOngkir ditanggung penerima',
    expect: { service: 'ED_SEND', name: 'toko sinar jaya', phone: '081200000021', place: 'jl lamongrejo', recipient: 'bu ningsih', recipientPhone: '081200000022', destination: 'ds. plosowahyu rt 2 rw 1 | dekat balai desa', region: 'Plosowahyu, Lamongan, Lamongan', items: ['kue ulang tahun'], payer: 'RECIPIENT' } },
  { id: 'S03', text: 'Ambil di: Apotek K24 Jl. Sunan Drajat\nAntar: Rumah pak Hadi Ds Sendangrejo (timur masjid)\nHp 081200000023\nCOD ya',
    expect: { service: 'ED_SEND', place: 'Apotek K24 Jl. Sunan Drajat', destination: 'Rumah pak Hadi Ds Sendangrejo | timur masjid', region: 'Sendangrejo, Lamongan, Lamongan', payment: 'CASH_COD' } },
  { id: 'S04', text: 'ED SEND\nNama Pengirim : Rosa\nAlamat ambil : Jl. Veteran gang 1 no 3\nNo. WA : 081200000024\n\nNama Penerima : Ibu Lilik\nAlamat antar : Dsn. Sawo Ds. Karanglangit\nNo. WA : 081200000025\n\nBarang yg dikirim : Baju 1 kresek\nPembayaran Ongkir : pengirim\n\nCatatan u/ Driver : titip ke tetangga kalau tidak ada orang',
    expect: { service: 'ED_SEND', name: 'Rosa', phone: '081200000024', place: 'Jl. Veteran gang 1 no 3', recipient: 'Ibu Lilik', recipientPhone: '081200000025', destination: 'Dsn. Sawo Ds. Karanglangit', region: 'Karanglangit, Lamongan, Lamongan', items: ['Baju 1 kresek'], payer: 'SENDER', notes: 'titip ke tetangga kalau tidak ada orang' } },
  { id: 'S05', text: 'Kak bisa kirim berkas? dari kantor notaris Jl Panglima Sudirman 17 ke BPN Lamongan. Nanti ketemu pak Arif di BPN 081200000026. Yang kirim saya Linda 081200000027',
    expect: { service: 'ED_SEND', name: 'Linda', phone: '081200000027', place: 'kantor notaris Jl Panglima Sudirman 17', recipient: 'pak Arif', recipientPhone: '081200000026', destination: 'BPN Lamongan', region: null, items: ['berkas'] } },
  { id: 'S06', text: 'jupukno klambi nang laundry bersih jaya sidoharjo terno nang tanjung omahe bu kaji Romlah 081200000028',
    expect: { service: 'ED_SEND', place: 'laundry bersih jaya sidoharjo', origin: 'Sidoharjo, Lamongan, Lamongan', destination: 'tanjung omahe bu kaji Romlah', region: 'Tanjung, Lamongan, Lamongan', items: ['klambi'] } },
  { id: 'S07', text: 'Mau kirim paket isi makanan 1 box, pickup jam 3 sore\nFrom: Nana, Jl. Kusuma Bangsa 12 (081200000029)\nTo: Vivi, Perum Tambora blok F2 (081200000030)\nbayar ongkir di penerima',
    expect: { service: 'ED_SEND', name: 'Nana', phone: '081200000029', place: 'Jl. Kusuma Bangsa 12', recipient: 'Vivi', recipientPhone: '081200000030', destination: 'Perum Tambora blok F2', region: 'Perum Tambora, Tikung, Lamongan', items: ['paket isi makanan 1 box'], payer: 'RECIPIENT', schedule: '2026-12-22T15:00' } },
  { id: 'S08', text: 'tolong ambilkan kunci motor ketinggalan di kos mawar jl soewoko 5 (temen saya Dika), terus antar ke parkiran RSUD soegiri, saya Yoga 081200000031',
    expect: { service: 'ED_SEND', name: 'Yoga', phone: '081200000031', place: 'kos mawar jl soewoko 5 | temen saya Dika', destination: 'parkiran RSUD soegiri', region: null, items: ['kunci motor | ketinggalan'] } },
  { id: 'S09', text: 'kirim undangan 20 biji dari Babat ke Paciran bisa?',
    expect: { service: 'ED_SEND', name: null, phone: null, place: 'Babat', origin: 'Babat, Babat, Lamongan', destination: 'Paciran', region: 'Paciran, Paciran, Lamongan', items: ['undangan 20 biji'] } },
  { id: 'S10', text: 'Ada kiriman dari saya ke ibu saya di desa Sumberjo kec. Pucuk. barangnya obat. ambil di rumah saya jl andansari 9. Nama saya Ratih 081200000032. Ibu: Sulastri 081200000033',
    expect: { service: 'ED_SEND', name: 'Ratih', phone: '081200000032', place: 'jl andansari 9 | rumah saya', recipient: 'Sulastri | ibu', recipientPhone: '081200000033', destination: 'desa Sumberjo kec. Pucuk', region: 'Sumberjo, Pucuk, Lamongan', items: ['obat'] } },
  { id: 'S11', text: 'Pengirim\nAulia\n081200000034\nJl Ki Sarmidi 21\n\nPenerima\nMas Bagus\n081200000035\nPerum Deket Permai blok A2 Deket Wetan\n\nIsi: charger laptop',
    expect: { service: 'ED_SEND', name: 'Aulia', phone: '081200000034', place: 'Jl Ki Sarmidi 21', recipient: 'Mas Bagus', recipientPhone: '081200000035', destination: 'Perum Deket Permai blok A2 Deket Wetan', region: 'Deket Wetan, Deket, Lamongan', items: ['charger laptop'] } },
  { id: 'S12', text: 'cak kirimno dokumen penting ya, jemput dokumen nang kelurahan banjarmendalan (pak lurah) antar nang kecamatan turi, sing nampani mbak Eka 081200000036, sing bayar pengirim',
    expect: { service: 'ED_SEND', place: 'kelurahan banjarmendalan | pak lurah', origin: 'Banjarmendalan, Lamongan, Lamongan', destination: 'kecamatan turi', recipient: 'mbak Eka', recipientPhone: '081200000036', items: ['dokumen | penting'], payer: 'SENDER' } },

  // ---------------------------------------------------------------- Ed Shop
  { id: 'P01', text: 'tolong belikan di indomaret veteran: pampers mamypoko L 1, susu bendera coklat 2 kotak, tisu 1. antar ke perum graha indah blok A2. Nia 081200000041',
    expect: { service: 'ED_SHOP', name: 'Nia', phone: '081200000041', place: 'indomaret veteran', destination: 'perum graha indah blok A2', region: null, items: ['pampers mamypoko L 1', 'susu bendera coklat 2 kotak', 'tisu 1'] } },
  { id: 'P02', text: 'Beli obat di apotek kimia farma jl basuki rahmat: paracetamol 1 strip, betadine kecil 1, kasa 2. Kirim rumah saya gang beringin tumenggungan no 3. Pak Hasan. Nanti saya ganti uangnya cash',
    expect: { service: 'ED_SHOP', name: 'Pak Hasan', place: 'apotek kimia farma jl basuki rahmat', destination: 'gang beringin tumenggungan no 3 | rumah saya', region: 'Tumenggungan, Lamongan, Lamongan', items: ['paracetamol 1 strip', 'betadine kecil 1', 'kasa 2'], payment: 'CASH_COD' } },
  { id: 'P03', text: 'mau belanja ke pasar sidoharjo: bayam 2 ikat, tempe 5rb, cabe 1/4, ayam 1 kg potong 8. ke jl ki sarmidi 4 bu Retno',
    expect: { service: 'ED_SHOP', name: 'bu Retno', place: 'pasar sidoharjo', destination: 'jl ki sarmidi 4 | bu Retno', region: null, items: ['bayam 2 ikat', 'tempe 5rb', 'cabe 1/4', 'ayam 1 kg potong 8'] } },
  { id: 'P04', text: 'Mas, tuku gas 3kg 2 ndek toko pak Karto kramat, terno nggonku, omah pojok kidul lapangan Kebet. Mukidi',
    expect: { service: 'ED_SHOP', name: 'Mukidi', place: 'toko pak Karto kramat', destination: 'omah pojok kidul lapangan Kebet | nggonku', region: 'Kebet, Lamongan, Lamongan', items: ['gas 3kg 2'] } },
  { id: 'P05', text: 'titip beli galon le minerale 1 sama beras 5kg 1 di toko madura dekat rel. alamat banjarmendalan gg 5 no 10 a/n sri. transfer bca ya',
    expect: { service: 'ED_SHOP', name: 'sri', place: 'toko madura | dekat rel', destination: 'banjarmendalan gg 5 no 10', region: 'Banjarmendalan, Lamongan, Lamongan', items: ['galon le minerale 1', 'beras 5kg 1'], payment: 'BANK_TRANSFER' } },
  { id: 'P06', text: 'ED SHOP\n•Nama Pelanggan : Wahyu\n•No. WA : 081200000043\n•Alamat Pengantaran (Lengkap) : Jl. Dr Wahidin 5, Sidoharjo\n\n•Alamat dan Nama tempat pembelian : Apotek K24 (depan RSUD)\n•Detail pesanan (Nama Pesanan+Jumlah) : Masker medis 1 box, vitamin C 2\n\nKet. Khusus (optional): minta nota',
    expect: { service: 'ED_SHOP', name: 'Wahyu', phone: '081200000043', place: 'Apotek K24 depan RSUD', destination: 'Jl. Dr Wahidin 5, Sidoharjo', region: 'Sidoharjo, Lamongan, Lamongan', items: ['Masker medis 1 box', 'vitamin C 2'], notes: 'minta nota' } },
  { id: 'P07', text: 'beliin semen gresik 2 sak di TB Makmur Jl Raya Mantup, kirim ke proyek depan SMPN 5 Lamongan, hub Pak Kasno 081200000042',
    expect: { service: 'ED_SHOP', name: 'Pak Kasno', phone: '081200000042', place: 'TB Makmur Jl Raya Mantup', destination: 'proyek depan SMPN 5 Lamongan', region: null, items: ['semen gresik 2 sak'] } },
  { id: 'P08', text: 'Kak minta tolong belanjakan\n-telur 1kg\n-minyak goreng bimoli 2lt\n-gula 1kg\nAlfamart terdekat aja\nDsn Beru Ds. Rejosari Deket rmh pak RT\n081200000044 (Ayu)',
    expect: { service: 'ED_SHOP', name: 'Ayu', phone: '081200000044', place: 'Alfamart | terdekat aja', destination: 'Dsn Beru Ds. Rejosari Deket | rmh pak RT', region: 'Rejosari, Deket, Lamongan', items: ['telur 1kg', 'minyak goreng bimoli 2lt', 'gula 1kg'] } },

  // ---------------------------------------------------------------- Ed Bike
  { id: 'B01', text: 'jemput saya di stasiun lamongan antar ke rsud soegiri 1 orang',
    expect: { service: 'ED_BIKE', name: null, phone: null, place: 'stasiun lamongan', destination: 'rsud soegiri', region: null, passengers: 1 } },
  { id: 'B02', text: 'P. bisa jemput di RS Muhammadiyah Lamongan ke stasiun? Skrg. 1 org',
    expect: { service: 'ED_BIKE', name: null, phone: null, place: 'RS Muhammadiyah Lamongan', destination: 'stasiun', region: null, passengers: 1 } },
  { id: 'B03', text: 'mas jemput anakku sekolah SDN Made 1 jam 12 siang, antar pulang ke rumah Plosowahyu gg melati 3. nama anaknya Rafa. WA saya 081200000051 bu Lia',
    expect: { service: 'ED_BIKE', name: 'bu Lia', phone: '081200000051', place: 'SDN Made 1 | sekolah', destination: 'Plosowahyu gg melati 3 | rumah', region: 'Plosowahyu, Lamongan, Lamongan', schedule: '2026-12-22T12:00' } },
  { id: 'B04', text: 'ED BIKE\nNama Penumpang : Andini\nAlamat jemput : kos pelangi jl veteran\nNo. WA : 081200000052\nJam jemput : 06.30 besok\n\nAlamat antar : Terminal Lamongan\n\nCatatan u/ Driver : bawa helm 2',
    expect: { service: 'ED_BIKE', name: 'Andini', phone: '081200000052', place: 'kos pelangi jl veteran', destination: 'Terminal Lamongan', region: null, notes: 'bawa helm 2', schedule: '2026-12-23T06:30' } },
  { id: 'B05', text: 'ojek dong dari unisla ke pasar tingkat, sekarang, an Reza',
    expect: { service: 'ED_BIKE', name: 'Reza', place: 'unisla', destination: 'pasar tingkat', region: null } },
  { id: 'B06', text: 'mas papakno aku ndek pertelon Deket, muleh nang Sidokelar Paciran',
    expect: { service: 'ED_BIKE', place: 'pertelon Deket', destination: 'Sidokelar Paciran', region: 'Sidokelar, Paciran, Lamongan' } },
  { id: 'B07', text: 'Cak, butuh ojek. Posisi di Alfamart Sukorejo, tujuan kantor Dukcapil. nama Vina, 081200000053, bayar cash',
    expect: { service: 'ED_BIKE', name: 'Vina', phone: '081200000053', place: 'Alfamart Sukorejo', destination: 'kantor Dukcapil', region: null, payment: 'CASH_COD' } },
  { id: 'B08', text: 'Nama Penumpang : Iqbal\nJemput : Pondok Sunan Drajat\nAntar : Pasar Babat\nWA 081200000054\nmotor aja',
    expect: { service: 'ED_BIKE', name: 'Iqbal', phone: '081200000054', place: 'Pondok Sunan Drajat', destination: 'Pasar Babat' } },

  // ---------------------------------------------------------------- Ed Car
  { id: 'C01', text: 'mau pesan mobil ke bandara juanda besok jam 5 pagi 4 orang jemput di sukodadi',
    expect: { service: 'ED_CAR', name: null, phone: null, place: 'sukodadi', origin: 'Sukodadi, Sukodadi, Lamongan', destination: 'bandara juanda', region: null, passengers: 4, schedule: '2026-12-23T05:00' } },
  { id: 'C02', text: 'Ed car\njemput: Perum Graha Indah B2\nantar: Stasiun Pasar Turi Surabaya\n5 org + 3 koper\ntgl 24 desember jam 8 pagi\nan. Pak Yusuf 081200000061',
    expect: { service: 'ED_CAR', name: 'Pak Yusuf', phone: '081200000061', place: 'Perum Graha Indah B2', destination: 'Stasiun Pasar Turi Surabaya', region: null, passengers: 5, schedule: '2026-12-24T08:00' } },
  { id: 'C03', text: 'sewa mobil buat nganter ibu kontrol ke RSUD dr Soetomo Surabaya, hari kamis jam 6 pagi, 3 orang, dari Sukorejo Turi. HP 081200000062 (Wulan)',
    expect: { service: 'ED_CAR', name: 'Wulan', phone: '081200000062', place: 'Sukorejo Turi', origin: 'Sukorejo, Turi, Lamongan', destination: 'RSUD dr Soetomo Surabaya', region: null, passengers: 3, schedule: '2026-12-24T06:00' } },
  { id: 'C04', text: 'ED CAR\nNama Penumpang : Bu Endang\nAlamat jemput : Ds. Jatirejo Tikung\nNo. WA : 081200000063\nJam jemput : nanti jam 7 malam\n\nAlamat antar : Lamongan Plaza\n\nCatatan u/ Driver : 2 orang dewasa 1 anak kecil',
    expect: { service: 'ED_CAR', name: 'Bu Endang', phone: '081200000063', place: 'Ds. Jatirejo Tikung', origin: 'Jatirejo, Tikung, Lamongan', destination: 'Lamongan Plaza', region: null, schedule: '2026-12-22T19:00', notes: '2 orang dewasa 1 anak kecil' } },

  // ---------------------------------------------------------------- Ed-Random
  { id: 'R01', text: 'kak bisa bantuin angkat lemari pindahan kos? lokasi jl sunan giri 12, besok jam 9. Dimas 081200000071',
    expect: { service: 'ED_RANDOM', name: 'Dimas', phone: '081200000071', destination: 'jl sunan giri 12', region: null, items: ['angkat lemari pindahan kos | bantuin'], schedule: '2026-12-23T09:00' } },
  { id: 'R02', text: 'Min ed random dong, minta tolong antriin BPJS di kantor BPJS Lamongan jam 7 pagi besok. Ratna',
    expect: { service: 'ED_RANDOM', name: 'Ratna', destination: 'kantor BPJS Lamongan', items: ['antriin BPJS | di kantor BPJS Lamongan'], schedule: '2026-12-23T07:00' } },

  // ---------------------------------------------------------------- Bukan pesanan atau belum lengkap
  { id: 'X01', text: 'halo kak ongkir ke made berapa ya?', expect: { service: null, name: null, phone: null, region: 'Made, Lamongan, Lamongan', items: null, payment: null } },
  { id: 'X02', text: 'makasih ya kak pesanan kemarin sudah sampai, enak semua', expect: { service: null, name: null, phone: null, place: null, destination: null, region: null, items: null, payment: null } },
  { id: 'X03', text: 'siap kak ditunggu ya, nanti saya kabari lagi', expect: { service: null, name: null, phone: null, place: null, destination: null, region: null, items: null, payment: null } },
  { id: 'X04', text: 'kak yang kemarin order nomor CED-000123 kok belum datang ya? sudah 1 jam', expect: { name: null, phone: null, place: null, destination: null, region: null, payment: null } },
];

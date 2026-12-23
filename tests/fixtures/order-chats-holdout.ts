import type { ChatCase } from './order-chats.js';

/**
 * Kumpulan kedua: ditulis sebelum parser diperbaiki dan baru dibuka sesudah pembaca baru diukur dengannya (parser lama 33%, pembaca baru 85% pada
 * percobaan pertama). Sejak itu ikut menjadi tes regresi. Aturan penulisan `expect` sama dengan order-chats.ts.
 */
export const HOLDOUT_CHATS: ChatCase[] = [
  // ---------------------------------------------------------------- Ed Food
  { id: 'HF01', text: 'Sore kak, saya pesan 3 porsi soto lamongan cak to, 3 es teh tawar. Tolong diantar ke perumahan graha indah blok E no 7 ya kak, atas nama Hesti. Nomor saya 0812-0000-0101. Bayar di tempat.',
    expect: { service: 'ED_FOOD', name: 'Hesti', phone: '081200000101', destination: 'perumahan graha indah blok E no 7', region: null, items: ['3 porsi soto lamongan | cak to', '3 es teh tawar'], payment: 'CASH_COD' } },
  { id: 'HF02', text: 'nitip rujak cingur 2 pedes 1 gak pedes yo mas, rujak bu Sum pasar kiringan. dikirim nang kantor PLN Lamongan, pak satpam wae. 081200000102 Galih',
    expect: { service: 'ED_FOOD', name: 'Galih', phone: '081200000102', place: 'rujak bu Sum pasar kiringan', destination: 'kantor PLN Lamongan | pak satpam wae', items: ['rujak cingur 2 | pedes 1 gak pedes'] } },
  { id: 'HF03', text: 'Nama: Ibu Tatik\nAlamat: Jl Kombes Pol M Duryat 7\nNo tlp: 081200000103\nPesen: lontong kikil 1 porsi, lontong balap 2 porsi\nBelinya di: Depot Arek Lamongan',
    expect: { service: 'ED_FOOD', name: 'Ibu Tatik', phone: '081200000103', place: 'Depot Arek Lamongan', destination: 'Jl Kombes Pol M Duryat 7', region: null, items: ['lontong kikil 1 porsi', 'lontong balap 2 porsi'] } },
  { id: 'HF04', text: '[09.12, 21/12/2026] Mbak Reni Kos: Halo cak ed\n[09.12, 21/12/2026] Mbak Reni Kos: mau order geprek\n[09.13, 21/12/2026] Cak Ed: Siap kak, geprek mana?\n[09.14, 21/12/2026] Mbak Reni Kos: Geprek bensu\n[09.14, 21/12/2026] Mbak Reni Kos: paket 1 lvl 5 sebanyak 2\n[09.15, 21/12/2026] Cak Ed: alamatnya di mana kak\n[09.15, 21/12/2026] Mbak Reni Kos: kos putih jl sumargo 4\n[09.16, 21/12/2026] Mbak Reni Kos: nomerku 081200000104',
    expect: { service: 'ED_FOOD', name: 'Reni | Mbak Kos', phone: '081200000104', place: 'Geprek bensu', destination: 'kos putih jl sumargo 4', region: null, items: ['paket 1 lvl 5 sebanyak 2'] } },
  { id: 'HF05', text: 'Pesen pizza hut ya min\nsuper supreme medium 1\ngarlic bread 1\ntotal 145.000\nke Perumnas Made jl anggrek 22\nBapak Teguh\n+62 812 0000 0105\ntransfer aja',
    expect: { service: 'ED_FOOD', name: 'Bapak Teguh', phone: '081200000105', place: 'pizza hut', destination: 'Perumnas Made jl anggrek 22', region: 'Made, Lamongan, Lamongan', items: ['super supreme medium 1', 'garlic bread 1'], payment: 'BANK_TRANSFER', purchase: 145000 } },
  { id: 'HF06', text: 'mas aku njaluk tulung tumbasno wingko babat 2 dus nang wingko loe lan ing, trus terno nang stasiun babat peron ngarep, tak enteni jam 4 sore. Suwun mas, Pak Ribut',
    expect: { service: 'ED_FOOD', name: 'Pak Ribut', place: 'wingko loe lan ing', destination: 'stasiun babat | peron ngarep', items: ['wingko babat 2 dus'], schedule: '2026-12-22T16:00' } },
  { id: 'HF07', text: 'Assalamualaikum, order ya kak 🙏\n🍜 Mie Gacoan level 3 = 4 porsi\n🥤 Es genderuwo = 4\n📍 Jl. Soewoko Gg. Kenanga No.9 Jetis\n👤 Laila\n📞 081200000107',
    expect: { service: 'ED_FOOD', name: 'Laila', phone: '081200000107', destination: 'Jl. Soewoko Gg. Kenanga No.9 Jetis', region: 'Jetis, Lamongan, Lamongan', items: ['Mie Gacoan level 3 = 4 porsi', 'Es genderuwo = 4'] } },
  { id: 'HF08', text: 'nasi campur 5 sayur asem 5 ayam goreng 5 di warung bu Tun depan polres. alamat kirim BRI unit Sukodadi, penerima teller Dian. cash',
    expect: { service: 'ED_FOOD', place: 'warung bu Tun depan polres', destination: 'BRI unit Sukodadi | teller Dian', region: 'Sukodadi, Sukodadi, Lamongan', items: ['nasi campur 5', 'sayur asem 5', 'ayam goreng 5'], payment: 'CASH_COD' } },
  { id: 'HF09', text: 'Kak tolong orderin tahu campur dua porsi pedas sedang sama jeruk anget satu. Tempatnya Tahu Campur Pak Mat. Tujuannya Klinik Sehat Medika Jalan Raya Deket nomor 12. Yang pesan Ibu Nurul.',
    expect: { service: 'ED_FOOD', name: 'Ibu Nurul', place: 'Tahu Campur Pak Mat', destination: 'Klinik Sehat Medika Jalan Raya Deket nomor 12', items: ['tahu campur dua porsi pedas sedang', 'jeruk anget satu'] } },
  { id: 'HF10', text: 'ed food reguler\nnama pelanggan niken\nno wa 081200000110\nalamat pengantaran jl lamongrejo gg 2 no 6 tumenggungan\nalamat dan nama tempat pembelian warung sederhana jl veteran\ndetail pesanan ayam bakar 2 nasi 3 lalapan 1\nket khusus sambal jangan pedas',
    expect: { service: 'ED_FOOD', name: 'niken', phone: '081200000110', place: 'warung sederhana jl veteran', destination: 'jl lamongrejo gg 2 no 6 tumenggungan', region: 'Tumenggungan, Lamongan, Lamongan', items: ['ayam bakar 2', 'nasi 3', 'lalapan 1'], notes: 'sambal jangan pedas' } },
  { id: 'HF11', text: 'Kak beli es krim mixue sundae strawberry 2 boba 1, antar SMK NU Lamongan kelas 11 TKJ. nanti telp 081200000111 (Farhan). uang pas 38 ribu',
    expect: { service: 'ED_FOOD', name: 'Farhan', phone: '081200000111', place: 'mixue', destination: 'SMK NU Lamongan kelas 11 TKJ', region: null, items: ['es krim | mixue sundae strawberry 2', 'boba 1'] } },
  { id: 'HF12', text: 'Min ini orderan buat rapat:\n1) Nasi kotak ayam bakar 15\n2) Air mineral gelas 1 dus\n3) Kue basah campur 30 biji\nambil di Dapur Bu Yayuk Jl Sunan Kalijogo 14\nkirim Aula Kecamatan Kembangbahu jam 11 siang\npembayaran tf\nCP Bu Sekcam 081200000112',
    expect: { service: 'ED_FOOD', name: 'Bu Sekcam', phone: '081200000112', place: 'Dapur Bu Yayuk Jl Sunan Kalijogo 14', destination: 'Aula Kecamatan Kembangbahu', items: ['Nasi kotak ayam bakar 15', 'Air mineral gelas 1 dus', 'Kue basah campur 30 biji'], payment: 'BANK_TRANSFER', schedule: '2026-12-22T11:00' } },
  { id: 'HF13', text: 'Kakak, saya mau burger king whopper 1 + kentang 1 (gausah saos) antar ke gang merpati 3 sukomulyo pagar putih, saya Bella ya',
    expect: { service: 'ED_FOOD', name: 'Bella', place: 'burger king', destination: 'gang merpati 3 sukomulyo | pagar putih', region: 'Sukomulyo, Lamongan, Lamongan', items: ['whopper 1 | burger king', 'kentang 1 | gausah saos'] } },
  { id: 'HF14', text: 'tolong belikan nasi boranan bu Sih perempatan, 4 bungkus lauk ayam 2 lauk bandeng 2, dianter nang omahku desa Kedungwangi Sambeng. sholeh',
    expect: { service: 'ED_FOOD', name: 'sholeh', place: 'bu Sih perempatan | nasi boranan', destination: 'desa Kedungwangi Sambeng | omahku', region: 'Kedungwangi, Sambeng, Lamongan', items: ['nasi boranan 4 bungkus | lauk ayam 2 lauk bandeng 2'] } },
  { id: 'HF15', text: 'Halo Cak Ed Delivery! Aku mau beli Dimsum Mentai 1 box isi 6, Wonton 1 — di Dimsum Kak Fia (samping Indomaret Sukorejo). Tolong kirim ke: Toko Emas Gajah, Pasar Sidoharjo Lt. 1. Atas nama: Ko Hendrik. WA: 081200000115. Pembayaran: COD',
    expect: { service: 'ED_FOOD', name: 'Ko Hendrik', phone: '081200000115', place: 'Dimsum Kak Fia samping Indomaret Sukorejo', destination: 'Toko Emas Gajah, Pasar Sidoharjo Lt. 1', region: 'Sidoharjo, Lamongan, Lamongan', items: ['Dimsum Mentai 1 box isi 6', 'Wonton 1'], payment: 'CASH_COD' } },

  // ---------------------------------------------------------------- Ed Send
  { id: 'HS01', text: 'Kak minta kurir ya. ambil helm di rumah teman jl sunan kalijogo 30 (Bayu 081200000121), kirim ke saya di kos biru jl veteran 8. saya Cahya 081200000122',
    expect: { service: 'ED_SEND', place: 'rumah teman jl sunan kalijogo 30 | Bayu', destination: 'kos biru jl veteran 8 | saya di', region: null, items: ['helm'] } },
  { id: 'HS02', text: 'ED SEND\nnama pengirim: bu Yuni\nalamat ambil: Dsn Glogok Ds Karanglangit\nwa: 081200000123\nnama penerima: pak Edi\nalamat antar: Pasar Mantup kios 12\nwa: 081200000124\nbarang: beras 10 kg\nongkir: penerima',
    expect: { service: 'ED_SEND', name: 'bu Yuni', phone: '081200000123', place: 'Dsn Glogok Ds Karanglangit', origin: 'Karanglangit, Lamongan, Lamongan', recipient: 'pak Edi', recipientPhone: '081200000124', destination: 'Pasar Mantup kios 12', items: ['beras 10 kg'], payer: 'RECIPIENT' } },
  { id: 'HS03', text: 'mau ngirim jajan buat anakku di pondok Tebu Ireng Jombang, ambilnya di rumah Sidokumpul gg 2 no 11, mama Lutfi 081200000125',
    expect: { service: 'ED_SEND', name: 'mama Lutfi', phone: '081200000125', place: 'Sidokumpul gg 2 no 11 | rumah', origin: 'Sidokumpul, Lamongan, Lamongan', destination: 'pondok Tebu Ireng Jombang', region: null, items: ['jajan | buat anakku'] } },
  { id: 'HS04', text: 'Permisi, bisa pick up surat di Disdukcapil trus drop di Balai Desa Sidorejo Deket? uangnya COD di balai desa. Kontak penerima Bu Lurah 081200000126',
    expect: { service: 'ED_SEND', place: 'Disdukcapil', recipient: 'Bu Lurah', recipientPhone: '081200000126', destination: 'Balai Desa Sidorejo Deket', region: 'Sidorejo, Deket, Lamongan', items: ['surat'], payment: 'CASH_COD' } },
  { id: 'HS05', text: 'paketan shopee saya nyasar di agen JNE Jl Sudirman, bisa diambilkan lalu diantar ke rumah? Jl Sumargo gang 1, Tlogoanyar. an Prita 081200000127',
    expect: { service: 'ED_SEND', name: 'Prita', phone: '081200000127', place: 'agen JNE Jl Sudirman', destination: 'Jl Sumargo gang 1, Tlogoanyar | rumah', region: 'Tlogoanyar, Lamongan, Lamongan', items: ['paketan shopee | saya nyasar'] } },
  { id: 'HS06', text: 'Dari: Konveksi Barokah, Sukorejo\nKe: Toko Seragam Pelajar, Jl Raya Babat\nBarang: seragam 2 karung\nPengirim Mas Anton 081200000128\nPenerima Bu Mega 081200000129\nmintanya siang ini',
    expect: { service: 'ED_SEND', name: 'Mas Anton', phone: '081200000128', place: 'Konveksi Barokah, Sukorejo', origin: 'Sukorejo, Lamongan, Lamongan', recipient: 'Bu Mega', recipientPhone: '081200000129', destination: 'Toko Seragam Pelajar, Jl Raya Babat', items: ['seragam 2 karung'] } },
  { id: 'HS07', text: 'cak terno buntelan iki nang mbahku yo, mbah Sarmi ds Pule Modo RT 4, aku ndek ngarep kecamatan lamongan sak iki. Udin 081200000130',
    expect: { service: 'ED_SEND', name: 'Udin', phone: '081200000130', place: 'ngarep kecamatan lamongan', recipient: 'mbah Sarmi', destination: 'ds Pule Modo RT 4 | mbahku mbah Sarmi', region: 'Pule, Modo, Lamongan', items: ['buntelan | iki'] } },

  // ---------------------------------------------------------------- Ed Shop
  { id: 'HP01', text: 'Cak, belikan paralon 1/2 inch 3 batang + lem 1 di toko bangunan Sumber Rejeki Jl Raya Tikung. Antar proyek mushola Ds Soko Tikung. Pak Mandor Slamet 081200000141. Nota jangan lupa',
    expect: { service: 'ED_SHOP', name: 'Pak Mandor Slamet', phone: '081200000141', place: 'toko bangunan Sumber Rejeki Jl Raya Tikung', destination: 'proyek mushola Ds Soko Tikung', region: 'Soko, Tikung, Lamongan', items: ['paralon 1/2 inch 3 batang', 'lem 1'], notes: 'Nota jangan lupa' } },
  { id: 'HP02', text: 'kak boleh minta tolong ke apotek? beli oralit 5 sachet, sanmol sirup 1, plester 1 bungkus. saya di perum made karya C 14. ini mama Kenzo, wa ini aja',
    expect: { service: 'ED_SHOP', name: 'mama Kenzo', place: 'apotek', destination: 'perum made karya C 14 | saya di', region: 'Made, Lamongan, Lamongan', items: ['oralit 5 sachet', 'sanmol sirup 1', 'plester 1 bungkus'] } },
  { id: 'HP03', text: 'Belanja:\nPopok merries M 1 pak\nSabun lifebuoy cair 2\nMinyak telon 1\nToko: Superindo Lamongan\nAntar: Jl. Veteran Gg. Mawar 5 Banjarmendalan\nBu Fifin 081200000143\nBayar tf BRI',
    expect: { service: 'ED_SHOP', name: 'Bu Fifin', phone: '081200000143', place: 'Superindo Lamongan', destination: 'Jl. Veteran Gg. Mawar 5 Banjarmendalan', region: 'Banjarmendalan, Lamongan, Lamongan', items: ['Popok merries M 1 pak', 'Sabun lifebuoy cair 2', 'Minyak telon 1'], payment: 'BANK_TRANSFER' } },
  { id: 'HP04', text: 'mas tukokno pakan kucing whiskas 1kg ro pasir kucing 1 karung nang petshop meong jl lamongrejo, terno nang Kramat omah nomer 17, Bu Yati',
    expect: { service: 'ED_SHOP', name: 'Bu Yati', place: 'petshop meong jl lamongrejo', destination: 'Kramat omah nomer 17', region: 'Kramat, Lamongan, Lamongan', items: ['pakan kucing whiskas 1kg', 'pasir kucing 1 karung'] } },
  { id: 'HP05', text: 'Saya butuh kertas A4 70gr 2 rim, tinta epson hitam 1, map plastik 10 lembar. Belinya di Gramedia atau toko ATK dekat situ. Kirim ke Kantor Desa Balun Turi ya, stafnya namanya Yusron 081200000145',
    expect: { service: 'ED_SHOP', name: 'Yusron', phone: '081200000145', place: 'Gramedia | atau toko ATK dekat situ', destination: 'Kantor Desa Balun Turi', region: 'Balun, Turi, Lamongan', items: ['kertas A4 70gr 2 rim', 'tinta epson hitam 1', 'map plastik 10 lembar'] } },

  // ---------------------------------------------------------------- Ed Bike
  { id: 'HB01', text: 'bang ojek ke RSUD Ngimbang dong, posisi saya terminal lamongan bawah pohon beringin, Tono 081200000151',
    expect: { service: 'ED_BIKE', name: 'Tono', phone: '081200000151', place: 'terminal lamongan | bawah pohon beringin posisi saya', destination: 'RSUD Ngimbang' } },
  { id: 'HB02', text: 'Kak antar jemput anak sekolah bisa? Jemput SMPN 2 Lamongan jam 14.30 antar ke Kebet pinggir balai desa. Nama anak Keisha, saya ibunya Mira 081200000152',
    expect: { service: 'ED_BIKE', name: 'Mira', phone: '081200000152', place: 'SMPN 2 Lamongan', destination: 'Kebet | pinggir balai desa', region: 'Kebet, Lamongan, Lamongan', schedule: '2026-12-22T14:30' } },
  { id: 'HB03', text: 'ed bike\nnama penumpang vino\nalamat jemput pondok pesantren sunan drajat gerbang utara\nno wa 081200000153\njam jemput 16.00\nalamat antar pasar tingkat',
    expect: { service: 'ED_BIKE', name: 'vino', phone: '081200000153', place: 'pondok pesantren sunan drajat gerbang utara', destination: 'pasar tingkat', schedule: '2026-12-22T16:00' } },
  { id: 'HB04', text: 'tulung jemputen aku nang kantor pajak saiki, arep mulih nang Sendangrejo. Bu Anik. bayar kontan',
    expect: { service: 'ED_BIKE', name: 'Bu Anik', place: 'kantor pajak', destination: 'Sendangrejo', region: 'Sendangrejo, Lamongan, Lamongan', payment: 'CASH_COD' } },
  { id: 'HB05', text: 'Titik jemput: Indomaret Jl Andansari\nTujuan: RSML (igd)\nPenumpang: 1\nNama: Oki\nSekarang ya kak, cepet',
    expect: { service: 'ED_BIKE', name: 'Oki', place: 'Indomaret Jl Andansari', destination: 'RSML | igd', region: null, passengers: 1 } },

  // ---------------------------------------------------------------- Ed Car
  { id: 'HC01', text: 'Selamat siang, saya butuh mobil untuk 6 orang ke Makam Sunan Drajat Paciran hari sabtu berangkat jam 7 pagi. Penjemputan di Perum Graha Indah A1. Pak Lukman 081200000161',
    expect: { service: 'ED_CAR', name: 'Pak Lukman', phone: '081200000161', place: 'Perum Graha Indah A1', destination: 'Makam Sunan Drajat Paciran', passengers: 6, schedule: '2026-12-26T07:00' } },
  { id: 'HC02', text: 'cak mobil e kosong gak lusa? arep nang Tunjungan Plaza Suroboyo, 4 wong, mangkat jam 9 isuk teko omah Sukorejo gg pandan. Cak Mat 081200000162',
    expect: { service: 'ED_CAR', name: 'Cak Mat', phone: '081200000162', place: 'Sukorejo gg pandan | omah', origin: 'Sukorejo, Lamongan, Lamongan', destination: 'Tunjungan Plaza Suroboyo', region: null, passengers: 4, schedule: '2026-12-24T09:00' } },
  { id: 'HC03', text: 'ED CAR\nNama Penumpang: Keluarga Pak Heru\nAlamat jemput: Hotel Mahkota Lamongan\nNo. WA: 081200000163\nJam jemput: 04.30 tgl 25\nAlamat antar: Bandara Juanda T1\nCatatan u/ Driver: bagasi 4 koper besar',
    expect: { service: 'ED_CAR', name: 'Keluarga Pak Heru', phone: '081200000163', place: 'Hotel Mahkota Lamongan', destination: 'Bandara Juanda T1', region: null, schedule: '2026-12-25T04:30', notes: 'bagasi 4 koper besar' } },

  // ---------------------------------------------------------------- Ed-Random
  { id: 'HR01', text: 'butuh bantuan bersihin halaman rumah dari rumput, 2 jam an. di Ds Wajik RT 5 rumah pak Kadir. minggu pagi jam 8. 081200000171',
    expect: { service: 'ED_RANDOM', phone: '081200000171', destination: 'Ds Wajik RT 5 rumah pak Kadir', region: 'Wajik, Lamongan, Lamongan', items: ['bersihin halaman rumah dari rumput | 2 jam an butuh bantuan'], schedule: '2026-12-27T08:00' } },

  // ---------------------------------------------------------------- Bukan pesanan atau belum lengkap
  { id: 'HX01', text: 'kak ed food masih buka gak jam segini?', expect: { name: null, phone: null, place: null, destination: null, region: null, items: null, payment: null } },
  { id: 'HX02', text: 'minta nomor rekeningnya dong kak, mau transfer yang tadi', expect: { service: null, name: null, phone: null, place: null, destination: null, region: null, items: null } },
  { id: 'HX03', text: 'tarif ke babat sama ke paciran beda ya kak?', expect: { service: null, name: null, phone: null, items: null, payment: null, region: null } },
];

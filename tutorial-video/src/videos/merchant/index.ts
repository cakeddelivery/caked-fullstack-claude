import type { Box, Video } from '../../Tutorial';
import voices from '../voices.json';
import cabang from './cabang.json';
import chat from './chat.json';
import daftar from './daftar.json';
import laporan from './laporan.json';
import order from './order.json';
import produk from './produk.json';
import profil from './profil.json';
import promo from './promo.json';

/** `act`: tap = diketuk, look = disorot, done = berhasil, none = tanpa sorotan. Kotaknya diambil dari hasil rekam. */
type Step = { shot: string; act: 'tap' | 'look' | 'done' | 'none'; title: string; caption: string; say: string };
type MerchantScript = { id: string; flow: string; title: string; subtitle: string; intro: string; steps: Step[]; recap: string[]; outro: string[]; boxes: Partial<Record<string, Box>> };

const closing = 'Masih bingung? Hubungi Admin Cak Ed. Semoga dagangannya laris!';

export const merchantScripts: MerchantScript[] = [
  {
    id: 'merchant-daftar', flow: 'daftar', boxes: daftar,
    title: 'Daftar Jadi Merchant', subtitle: 'Isi data, klaim outlet, lalu tunggu Admin.',
    intro: 'Halo, mitra Merchant Cak Ed! Yuk, daftarkan warung atau toko Anda.',
    steps: [
      { shot: 'tombol', act: 'tap', title: 'Ketuk Daftar Merchant', caption: 'Tombolnya ada di bawah halaman masuk Portal Merchant.', say: 'Buka Portal Merchant, lalu ketuk Daftar Merchant di bagian bawah.' },
      { shot: 'pemilik', act: 'look', title: 'Isi Data Pemilik', caption: 'Nomor WhatsApp dan email harus yang belum dipakai akun lain.', say: 'Isi nama, nomor WhatsApp, dan email Google. Pakai yang belum terdaftar di akun lain, ya.' },
      { shot: 'klaim', act: 'tap', title: 'Outlet sudah terdata?', caption: 'Kalau nama outlet Anda muncul, ketuk Ya, Ini Outlet Saya.', say: 'Tulis nama outlet. Kalau outlet Anda muncul di sini, ketuk Ya, Ini Outlet Saya.' },
      { shot: 'kategori', act: 'look', title: 'Pilih jenis dan kategori', caption: 'Lalu isi alamat dan desa atau kelurahan.', say: 'Pilih jenis usaha dan kategorinya, lalu lengkapi alamat outlet.' },
      { shot: 'foto', act: 'look', title: 'Unggah logo dan foto', caption: 'Logo dan foto depan outlet akan dilihat pelanggan.', say: 'Unggah logo dan foto depan outlet. Keduanya akan dilihat pelanggan.' },
      { shot: 'kirim', act: 'tap', title: 'Kirim Pendaftaran', caption: 'Harga di Cak Ed harus sama dengan harga di outlet, kecuali ada bukti PPN.', say: 'Setujui bahwa harga di Cak Ed sama dengan harga di outlet, lalu ketuk Kirim Pendaftaran.' },
      { shot: 'terkirim', act: 'done', title: 'Tunggu persetujuan', caption: 'Setelah disetujui, masuk dengan akun Google yang emailnya didaftarkan.', say: 'Selesai! Setelah Admin menyetujui, masuk dengan akun Google yang tadi didaftarkan.' },
    ],
    recap: ['Pakai email dan nomor yang belum terdaftar.', 'Klaim outlet kalau sudah terdata.', 'Harga sama dengan di outlet.'],
    outro: ['Ingat, ya.', 'Pakai email dan nomor yang belum terdaftar.', 'Klaim outlet kalau sudah terdata.', 'Dan samakan harga dengan di outlet.', closing],
  },
  {
    id: 'merchant-profil', flow: 'profil', boxes: profil,
    title: 'Atur Profil, Logo, dan Foto', subtitle: 'Supaya toko Anda mudah dikenali pelanggan.',
    intro: 'Halo, mitra Merchant Cak Ed! Yuk, rapikan profil toko supaya mudah dikenali pelanggan.',
    steps: [
      { shot: 'saya', act: 'tap', title: 'Buka menu Saya', caption: 'Letaknya di kanan bawah.', say: 'Setelah masuk, ketuk menu Saya di kanan bawah.' },
      { shot: 'usaha', act: 'tap', title: 'Ketuk Profil Usaha', caption: 'Rating dan Saldo Berjalan juga ada di halaman ini.', say: 'Di sini ada rating dan saldo berjalan. Ketuk Profil Usaha.' },
      { shot: 'nama', act: 'look', title: 'Cek nama usaha', caption: 'Pakai nama yang sama dengan papan nama di outlet.', say: 'Cek nama usaha. Pakai nama yang sama dengan papan nama di outlet.' },
      { shot: 'simpan', act: 'tap', title: 'Ketuk Simpan', caption: 'Nomor WhatsApp di sini hanya untuk tim Cak Ed.', say: 'Isi juga nomor WhatsApp untuk dihubungi tim Cak Ed, lalu ketuk Simpan.' },
      { shot: 'foto', act: 'tap', title: 'Ketuk Foto Usaha', caption: 'Untuk mengganti logo dan foto depan outlet.', say: 'Mau mengganti logo atau foto depan? Ketuk Foto Usaha.' },
      { shot: 'simpan-foto', act: 'tap', title: 'Simpan Foto', caption: 'Pilih foto yang terang dan jelas.', say: 'Pilih foto yang terang dan jelas, lalu ketuk Simpan Foto.' },
      { shot: 'hasil', act: 'look', title: 'Profil sudah rapi', caption: 'Foto baru bisa perlu waktu sampai satu jam untuk tampil.', say: 'Profil sudah rapi. Foto baru kadang perlu waktu sampai satu jam untuk tampil.' },
    ],
    recap: ['Nama sama dengan papan nama.', 'Foto terang dan jelas.', 'Nomor WhatsApp selalu aktif.'],
    outro: ['Ingat, ya.', 'Pakai nama yang sama dengan papan nama.', 'Pilih foto yang terang dan jelas.', 'Dan pastikan nomor WhatsApp selalu aktif.', closing],
  },
  {
    id: 'merchant-cabang', flow: 'cabang', boxes: cabang,
    title: 'Atur Jam Buka dan Cabang', subtitle: 'Termasuk cara menutup toko sementara.',
    intro: 'Halo, mitra Merchant Cak Ed! Yuk, atur jam buka supaya pesanan masuk di waktu yang tepat.',
    steps: [
      { shot: 'status', act: 'tap', title: 'Lihat Status Toko', caption: 'Hijau berarti toko buka. Ketuk untuk menutup sementara.', say: 'Di Beranda ada Status Toko. Hijau berarti buka. Ketuk kalau mau tutup sementara.' },
      { shot: 'tutup', act: 'look', title: 'Toko tutup sementara', caption: 'Jangan lupa ketuk lagi saat toko buka.', say: 'Sekarang toko tutup sementara. Jangan lupa ketuk lagi saat toko buka, ya.' },
      { shot: 'menu', act: 'tap', title: 'Buka Cabang Dan Jadwal', caption: 'Menunya ada di halaman Saya.', say: 'Untuk jam buka harian, masuk ke menu Saya, lalu Cabang Dan Jadwal.' },
      { shot: 'ubah', act: 'tap', title: 'Ketuk Ubah', caption: 'Punya lokasi lain? Ketuk Tambah Cabang.', say: 'Ketuk Ubah pada cabangnya. Kalau punya lokasi lain, ketuk Tambah Cabang.' },
      { shot: 'jam', act: 'look', title: 'Isi jam buka dan tutup', caption: 'Hari libur rutin juga diatur di sini. Setelah itu ketuk Simpan.', say: 'Isi jam buka dan jam tutup. Hari libur rutin juga ada di sini. Setelah itu, simpan.' },
      { shot: 'jadwal', act: 'tap', title: 'Jam beda tiap hari?', caption: 'Ketuk Jadwal pada cabang itu.', say: 'Ada hari yang jamnya berbeda? Ketuk Jadwal.' },
      { shot: 'hari', act: 'look', title: 'Centang harinya', caption: 'Isi jamnya, lalu ketuk Simpan Jadwal. Hari lain tetap memakai jadwal harian.', say: 'Centang harinya, isi jamnya, lalu ketuk Simpan Jadwal. Hari lain tetap memakai jadwal harian.' },
    ],
    recap: ['Tutup sementara lewat Beranda.', 'Jam harian lewat Ubah.', 'Jam khusus lewat Jadwal.'],
    outro: ['Ingat, ya.', 'Tutup sementara lewat Beranda.', 'Jam harian lewat tombol Ubah.', 'Dan jam khusus lewat tombol Jadwal.', closing],
  },
  {
    id: 'merchant-produk', flow: 'produk', boxes: produk,
    title: 'Tambah Produk dan Variasi', subtitle: 'Foto, harga, ukuran, sampai pilihan tambahan.',
    intro: 'Halo, mitra Merchant Cak Ed! Yuk, tambahkan menu supaya bisa dipesan pelanggan.',
    steps: [
      { shot: 'menu', act: 'tap', title: 'Buka menu Produk', caption: 'Semua produk Anda ada di sini.', say: 'Ketuk menu Produk di bagian bawah.' },
      { shot: 'tambah', act: 'tap', title: 'Ketuk Tambah Produk', caption: 'Mau mengubah yang lama? Ketuk Ubah di produknya.', say: 'Lalu ketuk Tambah Produk.' },
      { shot: 'foto', act: 'look', title: 'Pilih foto produk', caption: 'Foto pertama wajib. Foto lain, sampai sembilan, bisa ditambah nanti.', say: 'Pilih foto produknya. Satu foto wajib, sisanya bisa ditambah nanti, sampai sembilan foto.' },
      { shot: 'isi', act: 'look', title: 'Isi nama dan harga', caption: 'Lalu ketuk Tambah Produk di bagian bawah.', say: 'Isi nama dan harga yang sama dengan di outlet, lalu ketuk Tambah Produk.' },
      { shot: 'variasi', act: 'look', title: 'Atur variasi dan harga', caption: 'Misalnya ukuran. Tiap variasi bisa punya harga sendiri.', say: 'Punya beberapa ukuran? Tambahkan variasi, lalu isi harga tiap variasinya.' },
      { shot: 'tambahan', act: 'look', title: 'Pilihan tambahan', caption: 'Untuk topping atau level pedas. Terakhir, ketuk Simpan Produk.', say: 'Untuk topping atau level pedas, ketuk Tambah Grup Pilihan. Terakhir, simpan produknya.' },
      { shot: 'hasil', act: 'look', title: 'Produk sudah tampil', caption: 'Stok habis? Ketuk Ubah, lalu ganti Status menjadi Nonaktif.', say: 'Produk sudah tampil. Kalau stoknya habis, ketuk Ubah, lalu pilih Nonaktif.' },
    ],
    recap: ['Foto jelas, harga sesuai outlet.', 'Pakai variasi untuk ukuran.', 'Nonaktifkan produk yang habis.'],
    outro: ['Ingat, ya.', 'Foto jelas, dan harga sesuai outlet.', 'Pakai variasi untuk ukuran.', 'Dan nonaktifkan produk yang habis.', closing],
  },
  {
    id: 'merchant-order', flow: 'order', boxes: order,
    title: 'Terima dan Siapkan Order', subtitle: 'Dari order masuk sampai siap diambil driver.',
    intro: 'Halo, mitra Merchant Cak Ed! Yuk, belajar menyiapkan order dari awal sampai siap diambil.',
    steps: [
      { shot: 'buka', act: 'tap', title: 'Buka order baru', caption: 'Order muncul setelah ada driver yang mengambilnya.', say: 'Buka menu Order. Order baru muncul setelah ada driver yang mengambilnya. Ketuk ordernya.' },
      { shot: 'rincian', act: 'look', title: 'Baca pesanannya', caption: 'Cek menu, jumlah, dan catatan dari pelanggan.', say: 'Baca menu, jumlah, dan catatan dari pelanggan.' },
      { shot: 'mulai', act: 'tap', title: 'Ketuk Mulai Diproses', caption: 'Lakukan begitu pesanan mulai disiapkan.', say: 'Begitu mulai menyiapkan, ketuk Mulai Diproses.' },
      { shot: 'siap', act: 'tap', title: 'Tandai Siap Diambil', caption: 'Ketuk setelah pesanan dibungkus.', say: 'Kalau sudah dibungkus, buka lagi ordernya, lalu ketuk Tandai Siap Diambil.' },
      { shot: 'status', act: 'look', title: 'Tinggal tunggu driver', caption: 'Statusnya sudah berubah menjadi Siap Diambil.', say: 'Statusnya sudah Siap Diambil. Tinggal tunggu driver datang.' },
      { shot: 'tolak', act: 'tap', title: 'Stok habis?', caption: 'Ketuk Tolak Order secepatnya, supaya pelanggan tidak menunggu.', say: 'Kalau stok habis, ketuk Tolak Order secepatnya, supaya pelanggan tidak menunggu.' },
      { shot: 'alasan', act: 'tap', title: 'Tulis alasannya', caption: 'Order langsung batal dan tidak bisa dikembalikan.', say: 'Tulis alasannya, lalu kirim. Order langsung batal dan tidak bisa dikembalikan, jadi pastikan dulu, ya.' },
    ],
    recap: ['Cek catatan pelanggan.', 'Ubah status tepat waktu.', 'Tolak hanya kalau terpaksa.'],
    outro: ['Ingat, ya.', 'Cek catatan pelanggan.', 'Ubah status tepat waktu.', 'Dan tolak order hanya kalau terpaksa.', closing],
  },
  {
    id: 'merchant-chat', flow: 'chat', boxes: chat,
    title: 'Chat dengan Driver', subtitle: 'Kabari driver tanpa bertukar nomor.',
    intro: 'Halo, mitra Merchant Cak Ed! Yuk, belajar mengobrol dengan driver langsung dari aplikasi.',
    steps: [
      { shot: 'buka', act: 'tap', title: 'Buka ordernya', caption: 'Dari menu Order, ketuk order yang sedang berjalan.', say: 'Dari menu Order, ketuk order yang sedang berjalan.' },
      { shot: 'tombol', act: 'tap', title: 'Ketuk Chat Driver', caption: 'Tombolnya ada di bawah daftar item.', say: 'Lalu ketuk Chat Driver.' },
      { shot: 'pesan', act: 'look', title: 'Baca pesan driver', caption: 'Nomor telepon Anda dan driver tidak ditampilkan.', say: 'Pesan dari driver muncul di sini. Nomor telepon Anda dan driver tidak ditampilkan.' },
      { shot: 'cepat', act: 'tap', title: 'Pakai balasan cepat', caption: 'Sekali ketuk, pesan langsung terkirim.', say: 'Sedang sibuk? Pakai balasan cepat. Sekali ketuk, pesannya langsung terkirim.' },
      { shot: 'tulis', act: 'look', title: 'Atau tulis sendiri', caption: 'Misalnya, berapa menit lagi pesanan siap.', say: 'Atau tulis sendiri, misalnya berapa menit lagi pesanan siap.' },
      { shot: 'kirim', act: 'tap', title: 'Ketuk Kirim', caption: 'Tulis singkat dan jelas.', say: 'Lalu ketuk Kirim.' },
      { shot: 'terkirim', act: 'done', title: 'Pesan terkirim', caption: 'Admin Cak Ed juga bisa membaca chat ini kalau ada masalah.', say: 'Terkirim! Admin juga bisa membaca chat ini kalau ada masalah.' },
    ],
    recap: ['Balas pesan driver secepatnya.', 'Pakai balasan cepat saat ramai.', 'Tetap sopan dan jelas.'],
    outro: ['Ingat, ya.', 'Balas pesan driver secepatnya.', 'Pakai balasan cepat saat ramai.', 'Dan tetap sopan.', closing],
  },
  {
    id: 'merchant-promo', flow: 'promo', boxes: promo,
    title: 'Buat Promo dan Gratis Ongkir', subtitle: 'Berlaku otomatis, tanpa kode.',
    intro: 'Halo, mitra Merchant Cak Ed! Yuk, buat promo supaya pesanan makin ramai.',
    steps: [
      { shot: 'menu', act: 'tap', title: 'Buka menu Promosi', caption: 'Ikonnya berbentuk bintang.', say: 'Ketuk menu Promosi, ikonnya berbentuk bintang.' },
      { shot: 'tambah', act: 'tap', title: 'Ketuk Tambah Promo', caption: 'Promo berlaku otomatis, pelanggan tidak perlu memasukkan kode.', say: 'Lalu ketuk Tambah Promo. Pelanggan tidak perlu memasukkan kode apa pun.' },
      { shot: 'jenis', act: 'look', title: 'Pilih Jenis Diskon', caption: 'Persen, Nominal Tetap, atau Gratis Ongkir.', say: 'Isi nama promo, lalu pilih jenisnya: persen, nominal tetap, atau gratis ongkir.' },
      { shot: 'besar', act: 'look', title: 'Isi besar diskon', caption: 'Untuk persen, Anda bisa memberi batas potongan.', say: 'Isi besar diskonnya. Untuk persen, Anda bisa memberi batas potongan.' },
      { shot: 'minimal', act: 'look', title: 'Isi minimal belanja', caption: 'Tanggal mulai dan berakhir boleh dikosongkan.', say: 'Tentukan minimal belanjanya. Tanggal mulai dan berakhir boleh dikosongkan. Lalu simpan.' },
      { shot: 'tersimpan', act: 'done', title: 'Promo langsung aktif', caption: 'Mau menghentikan? Ketuk Ubah, lalu pilih Nonaktif.', say: 'Promo langsung aktif. Kalau mau dihentikan, ketuk Ubah, lalu pilih Nonaktif.' },
      { shot: 'ongkir', act: 'look', title: 'Promo Gratis Ongkir', caption: 'Minimal seribu rupiah, dan memotong ongkir, bukan harga produk.', say: 'Untuk gratis ongkir, isi nominalnya, minimal seribu rupiah. Ini memotong ongkir, bukan harga produk.' },
    ],
    recap: ['Hitung dulu untungnya.', 'Beri minimal belanja.', 'Nonaktifkan kalau sudah selesai.'],
    outro: ['Ingat, ya.', 'Hitung dulu untungnya.', 'Beri minimal belanja.', 'Dan nonaktifkan kalau sudah selesai.', closing],
  },
  {
    id: 'merchant-laporan', flow: 'laporan', boxes: laporan,
    title: 'Banner Iklan dan Tagihan', subtitle: 'Pasang iklan, lalu cek hasil penjualan.',
    intro: 'Halo, mitra Merchant Cak Ed! Yuk, belajar memasang banner dan membaca hasil penjualan.',
    steps: [
      { shot: 'banner', act: 'tap', title: 'Buka Banner Iklan', caption: 'Ada di halaman Promosi.', say: 'Di halaman Promosi, ketuk Banner Iklan.' },
      { shot: 'ajukan', act: 'tap', title: 'Ajukan Banner Baru', caption: 'Banner tampil di Marketplace, dilihat semua pelanggan.', say: 'Lalu ketuk Ajukan Banner Baru.' },
      { shot: 'penempatan', act: 'look', title: 'Pilih Penempatan', caption: 'Harga dan lama tayang tertulis di pilihannya.', say: 'Pilih penempatannya. Harga dan lama tayangnya tertulis di sana.' },
      { shot: 'bukti', act: 'look', title: 'Unggah bukti transfer', caption: 'Unggah juga gambar bannernya.', say: 'Transfer sesuai harganya, lalu unggah gambar banner dan bukti transfernya.' },
      { shot: 'kirim', act: 'tap', title: 'Kirim Pengajuan', caption: 'Lalu konfirmasi lewat WhatsApp. Banner tayang setelah Admin memeriksa pembayaran.', say: 'Ketuk Kirim Pengajuan. Banner tayang setelah Admin memeriksa pembayarannya.' },
      { shot: 'ringkasan', act: 'look', title: 'Ringkasan Penjualan', caption: 'Dari menu Saya. Isinya penjualan tiga puluh hari, dikurangi Biaya Admin.', say: 'Untuk melihat hasil jualan, buka Saya, lalu Ringkasan Penjualan. Biaya Admin sudah dikurangkan di sini.' },
      { shot: 'tagihan', act: 'look', title: 'Tagihan Mingguan', caption: 'Rekap tiap minggu beserta Saldo Berjalan.', say: 'Di Tagihan Mingguan ada rekap tiap minggu, beserta saldo berjalan Anda.' },
    ],
    recap: ['Transfer sesuai harga banner.', 'Simpan bukti transfernya.', 'Cek tagihan setiap minggu.'],
    outro: ['Ingat, ya.', 'Transfer sesuai harga banner.', 'Simpan bukti transfernya.', 'Dan cek tagihan setiap minggu.', closing],
  },
];

/** Bentuk yang dipakai pemotong suara: `scenes[].say`. */
export const merchantNarration = merchantScripts.map(({ id, intro, steps, outro }) => ({ id, intro, scenes: steps, outro }));
export const merchantVideos = (): Video[] => merchantScripts.flatMap(({ id, flow, title, subtitle, recap, outro, steps, boxes }) => {
  const voice = (voices as unknown as Record<string, Video['voice']>)[id];
  if (!voice) return [];
  const scenes = steps.map(({ shot, act, title: heading, caption }) => {
    const box = boxes[shot];
    if (act !== 'done' && act !== 'none' && !box) throw new Error(`${id}: ${shot} belum punya kotak`);
    return { shot: `${flow}-merchant/${shot}`, title: heading, caption, ...(act === 'tap' ? { tap: box } : act === 'look' ? { look: box } : {}), done: act === 'done' };
  });
  return [{ id, title, subtitle, recap, closing: outro.at(-1), scenes, voice }];
});

import type { Video } from '../Tutorial';
import box from './on-bid.targets.json';

export const onBid: Video = {
  id: 'on-bid',
  title: 'Cara ON BID dan OFF BID',
  subtitle: 'Order hanya masuk saat status kamu ON BID.',
  scenes: [
    { shot: 'off', title: 'Ketuk saklar Status', caption: 'Buka Beranda. Saklar abu-abu berarti kamu masih OFF BID.', tap: box.off, seconds: 5 },
    { shot: 'kamera', title: 'Ambil foto absen', caption: 'Belum absen hari ini? Pakai jaket Cak Ed, lalu ketuk Ambil Foto.', tap: box.kamera, seconds: 5.5 },
    { shot: 'foto', title: 'Kirim absen masuk', caption: 'Cek jaket dan lokasi sudah terbaca, lalu ketuk Kirim Absen Masuk.', tap: box.foto, seconds: 6 },
    { shot: 'on-toast', title: 'Kamu sudah ON BID', caption: 'ON BID menyala otomatis setelah absen tercatat.', seconds: 4.5 },
    { shot: 'on', title: 'Mau berhenti dulu?', caption: 'Ketuk saklar yang sama saat ON BID.', tap: box.on, seconds: 4.5 },
    { shot: 'mau-off', title: 'Pilih OFF BID', caption: 'Kamu berhenti menerima order. Hari ini masih bisa ON BID lagi.', tap: box['mau-off'], seconds: 5.5 },
    { shot: 'off-lagi', title: 'Status jadi OFF BID', caption: 'Saklar kembali abu-abu. Mau narik lagi? Ketuk saklarnya.', seconds: 3.5 },
    { shot: 'saldo-kurang', title: 'ON BID tidak bisa?', caption: 'Cek saldo. Di bawah saldo minimal, ON BID tidak bisa dinyalakan.', tap: box['saldo-kurang'], seconds: 5.5 },
    { shot: 'saldo-ditolak', title: 'Top up dulu', caption: 'Setelah top up diverifikasi Admin Keuangan, nyalakan lagi ON BID.', seconds: 5.5 },
  ],
  recap: ['Absen masuk pakai jaket, sekali sehari.', 'OFF BID boleh, ON BID lagi juga boleh.', 'Jaga saldo di atas batas minimal ON BID.'],
};

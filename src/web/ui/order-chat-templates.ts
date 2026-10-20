const TEMPLATES: Record<string, string> = {
  ED_SEND: `ED SEND
Nama Pengirim :
Alamat ambil :
No. WA :

Nama Penerima :
Alamat antar :
No. WA :

Barang yg dikirim :
Pembayaran Ongkir :

Catatan u/ Driver :`,
  ED_SHOP: `ED SHOP
•Nama Pelanggan :
•No. WA :
•Alamat Pengantaran (Lengkap) :

•Alamat dan Nama tempat pembelian :
•Detail pesanan (Nama Pesanan+Jumlah) :

Ket. Khusus (optional):`,
  ED_FOOD: `ED FOOD REGULER
•Nama Pelanggan :
•No. WA :
•Alamat Pengantaran (Lengkap) :

•Alamat dan Nama tempat pembelian :
•Detail pesanan (Nama Pesanan+Jumlah) :
Ket. Khusus (optional):`,
  ED_BIKE: `ED BIKE
Nama Penumpang :
Alamat jemput :
No. WA :
Jam jemput :

Alamat antar :

Catatan u/ Driver :`,
  ED_CAR: `ED CAR
Nama Penumpang :
Alamat jemput :
No. WA :
Jam jemput :

Alamat antar :

Catatan u/ Driver :`,
};

export function orderChatTemplate(serviceCode: string): string {
  return TEMPLATES[serviceCode] ?? '';
}

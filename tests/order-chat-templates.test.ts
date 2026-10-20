import { describe, expect, it } from 'vitest';
import { localOrderDraft } from '../src/web/ui/order-draft-parser.js';
import { orderChatTemplate } from '../src/web/ui/order-chat-templates.js';

describe('owner order chat templates', () => {
  it.each(['ED_SEND', 'ED_SHOP', 'ED_FOOD', 'ED_BIKE', 'ED_CAR'])('keeps the supplied %s template as an internal parser fixture', (service) => {
    const template = orderChatTemplate(service);
    expect(template).toContain(service === 'ED_FOOD' ? 'ED FOOD REGULER' : service.replace('_', ' '));
    expect(template).toContain(service === 'ED_SEND' ? 'Pembayaran Ongkir :' : service === 'ED_BIKE' || service === 'ED_CAR' ? 'Jam jemput :' : 'Detail pesanan (Nama Pesanan+Jumlah) :');
    expect(localOrderDraft(template, service)).not.toHaveProperty('notes');
  });

  it('keeps both Send WhatsApp numbers and payer in separate fields', () => {
    const chat = 'ED SEND\nNama Pengirim : Sari\nAlamat ambil : Jalan Mawar 1\nNo. WA : 081234567890\n\nNama Penerima : Budi\nAlamat antar : Jalan Melati 2\nNo. WA : 082233445566\n\nBarang yg dikirim : Dokumen\nPembayaran Ongkir : Penerima\n\nCatatan u/ Driver : Titip satpam';
    expect(localOrderDraft(chat, 'ED_SEND')).toMatchObject({
      customer_name: 'Sari', customer_whatsapp: '081234567890', recipient_name: 'Budi', recipient_whatsapp: '082233445566',
      pickup_address: 'Jalan Mawar 1', destination_address: 'Jalan Melati 2', item_description: 'Dokumen',
      delivery_fee_payer: 'RECIPIENT', notes: 'Titip satpam',
    });
    expect(localOrderDraft(chat, 'ED_SEND')).not.toHaveProperty('payment_method');
  });

  it('does not guess a Send payer from missing, unknown, or conflicting text', () => {
    expect(localOrderDraft('ED SEND\nPembayaran Ongkir : Nanti dikabari', 'ED_SEND')).not.toHaveProperty('delivery_fee_payer');
    expect(localOrderDraft('ED SEND\nPembayaran Ongkir : Pengirim\nPembayaran Ongkir : Penerima', 'ED_SEND')).not.toHaveProperty('delivery_fee_payer');
    expect(localOrderDraft('ED SEND\nOngkir ditanggung penerima', 'ED_SEND').delivery_fee_payer).toBe('RECIPIENT');
  });

  it.each(['ED_SHOP', 'ED_FOOD'])('reads the %s purchase template', (service) => {
    const chat = `${service.replace('_', ' ')}${service === 'ED_FOOD' ? ' REGULER' : ''}\n•Nama Pelanggan : Sari\n•No. WA : 081234567890\n•Alamat Pengantaran (Lengkap) : Jalan Melati 2\n\n•Alamat dan Nama tempat pembelian : Toko Uji (Jalan Mawar 1)\n•Detail pesanan (Nama Pesanan+Jumlah) : Sabun x 2\nKet. Khusus (optional): Jangan ganti merek`;
    expect(localOrderDraft(chat, service)).toMatchObject({
      customer_name: 'Sari', customer_whatsapp: '081234567890', destination_address: 'Jalan Melati 2',
      pickup_outlet_name: 'Toko Uji', pickup_address: 'Jalan Mawar 1', item_description: 'Sabun x 2', order_count: '2', notes: 'Jangan ganti merek',
    });
  });

  it.each(['ED_BIKE', 'ED_CAR'])('keeps %s pickup time visible to the driver', (service) => {
    const chat = `${service.replace('_', ' ')}\nNama Penumpang : Andini\nAlamat jemput : Jalan Mawar 1\nNo. WA : 081234567890\nJam jemput : 09.00\n\nAlamat antar : Terminal Contoh\n\nCatatan u/ Driver : Tunggu di gerbang`;
    expect(localOrderDraft(chat, service)).toMatchObject({
      customer_name: 'Andini', customer_whatsapp: '081234567890', pickup_address: 'Jalan Mawar 1', destination_address: 'Terminal Contoh',
      notes: 'Jam jemput: 09.00\nTunggu di gerbang',
    });
  });
});

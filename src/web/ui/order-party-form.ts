import type { OrderRequest } from '../../modules/orders/contracts.js';
import type { CustomerRole, DeliveryFeePayer, PartyContact } from '../../modules/orders/parties.js';
import { draftWhatsapp } from './whatsapp.js';

type PartyFormInput = {
  service_code: string;
  customer_role: CustomerRole;
  sender?: PartyContact | undefined;
  service_recipient?: PartyContact | undefined;
  other_customer?: PartyContact | undefined;
  delivery_fee_payer?: DeliveryFeePayer | undefined;
};

function requireContact(contact: PartyContact | undefined, label: string): PartyContact {
  if (!contact?.name.trim()) throw new Error('Nama ' + label + ' wajib diisi.');
  if (!contact.whatsapp.trim()) throw new Error('WhatsApp ' + label + ' wajib diisi.');
  if (!draftWhatsapp(contact.whatsapp)) throw new Error('Nomor WhatsApp ' + label + ' tidak valid.');
  return { name: contact.name.trim(), whatsapp: contact.whatsapp.trim() };
}

export function driverOrderPartyPayload(input: PartyFormInput): { customer_name: string; customer_whatsapp: string; parties: OrderRequest['parties'] } {
  const isSend = input.service_code === 'ED_SEND';
  if (isSend) {
    if (!['SENDER', 'RECIPIENT', 'OTHER'].includes(input.customer_role)) throw new Error('Pilihan Pelanggan tidak valid untuk Ed Send.');
    if (!input.delivery_fee_payer) throw new Error('Pembayaran ongkir wajib dipilih.');
    const sender = requireContact(input.sender, 'pengirim');
    const recipient = input.service_recipient ? requireContact(input.service_recipient, 'penerima') : undefined;
    if ((input.customer_role === 'RECIPIENT' || input.delivery_fee_payer === 'RECIPIENT') && !recipient) throw new Error('Nama dan WhatsApp penerima wajib diisi.');
    const other = input.customer_role === 'OTHER' ? requireContact(input.other_customer, 'pelanggan lainnya') : undefined;
    const customer = input.customer_role === 'SENDER' ? sender : input.customer_role === 'RECIPIENT' ? recipient! : other!;
    return {
      customer_name: customer.name, customer_whatsapp: customer.whatsapp,
      parties: { customer_role: input.customer_role, sender, ...(recipient ? { service_recipient: recipient } : {}), ...(other ? { other_customer: other } : {}), delivery_fee_payer: input.delivery_fee_payer },
    };
  }
  if (input.customer_role !== 'CUSTOMER' && input.customer_role !== 'OTHER') throw new Error('Pilihan Pelanggan tidak valid untuk layanan ini.');
  const recipient = requireContact(input.service_recipient, 'pelanggan');
  const other = input.customer_role === 'OTHER' ? requireContact(input.other_customer, 'pelanggan lainnya') : undefined;
  const customer = other ?? recipient;
  return {
    customer_name: customer.name, customer_whatsapp: customer.whatsapp,
    parties: { customer_role: input.customer_role, service_recipient: recipient, ...(other ? { other_customer: other } : {}) },
  };
}

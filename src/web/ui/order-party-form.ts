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

/** A form problem tied to one input, so the form can scroll to it and mark it red. `field` is the form field's name. */
export class PartyFieldError extends Error {
  constructor(message: string, readonly field: string) { super(message); }
}

function requireContact(contact: PartyContact | undefined, label: string, names: { name: string; whatsapp: string }): PartyContact {
  if (!contact?.name.trim()) throw new PartyFieldError('Nama ' + label + ' Wajib Diisi.', names.name);
  if (!contact.whatsapp.trim()) throw new PartyFieldError('WhatsApp ' + label + ' Wajib Diisi.', names.whatsapp);
  if (!draftWhatsapp(contact.whatsapp)) throw new PartyFieldError('Nomor WhatsApp ' + label + ' Tidak Valid.', names.whatsapp);
  return { name: contact.name.trim(), whatsapp: contact.whatsapp.trim() };
}

/** A party that is not the customer: the name is required, the WhatsApp only has to be valid when typed. */
function optionalContact(contact: PartyContact | undefined, label: string, names: { name: string; whatsapp: string }): PartyContact {
  if (!contact?.name.trim()) throw new PartyFieldError('Nama ' + label + ' Wajib Diisi.', names.name);
  if (contact.whatsapp.trim() && !draftWhatsapp(contact.whatsapp)) throw new PartyFieldError('Nomor WhatsApp ' + label + ' Tidak Valid.', names.whatsapp);
  return { name: contact.name.trim(), whatsapp: contact.whatsapp.trim() };
}

/** The recipient's WhatsApp is optional; a number that is typed must still be valid. Required only when the recipient is the customer. */
function recipientContact(contact: PartyContact | undefined, whatsappRequired: boolean): { name: string; whatsapp: string } | undefined {
  if (!contact || (!contact.name.trim() && !contact.whatsapp.trim())) return undefined;
  const names = { name: 'recipient_name', whatsapp: 'recipient_whatsapp' };
  if (whatsappRequired) return requireContact(contact, 'penerima', names);
  if (!contact.name.trim()) throw new PartyFieldError('Nama Penerima Wajib Diisi.', names.name);
  if (contact.whatsapp.trim() && !draftWhatsapp(contact.whatsapp)) throw new PartyFieldError('Nomor WhatsApp Penerima Tidak Valid. Contoh: 0812-3456-7890. Kosongkan Bila Tidak Ada.', names.whatsapp);
  return { name: contact.name.trim(), whatsapp: contact.whatsapp.trim() };
}

export function driverOrderPartyPayload(input: PartyFormInput): { customer_name: string; customer_whatsapp: string; parties: OrderRequest['parties'] } {
  const isSend = input.service_code === 'ED_SEND';
  if (isSend) {
    if (!['SENDER', 'RECIPIENT', 'OTHER'].includes(input.customer_role)) throw new Error('Pilihan Pelanggan Tidak Valid Untuk Ed Send.');
    if (!input.delivery_fee_payer) throw new PartyFieldError('Pembayaran Ongkir Wajib Dipilih.', 'delivery_fee_payer');
    // Only the customer's number is required (Owner, 22 Okt 2026): the sender's is optional when the customer is the recipient or someone else.
    const sender = input.customer_role === 'SENDER'
      ? requireContact(input.sender, 'pengirim', { name: 'customer_name', whatsapp: 'customer_whatsapp' })
      : optionalContact(input.sender, 'pengirim', { name: 'customer_name', whatsapp: 'customer_whatsapp' });
    const recipient = recipientContact(input.service_recipient, input.customer_role === 'RECIPIENT');
    if ((input.customer_role === 'RECIPIENT' || input.delivery_fee_payer === 'RECIPIENT') && !recipient) throw new PartyFieldError('Nama Penerima Wajib Diisi.', 'recipient_name');
    const other = input.customer_role === 'OTHER' ? requireContact(input.other_customer, 'Pelanggan Lainnya', { name: 'other_customer_name', whatsapp: 'other_customer_whatsapp' }) : undefined;
    const customer = input.customer_role === 'SENDER' ? sender : input.customer_role === 'RECIPIENT' ? recipient! : other!;
    return {
      customer_name: customer.name, customer_whatsapp: customer.whatsapp,
      parties: { customer_role: input.customer_role, sender, ...(recipient ? { service_recipient: recipient } : {}), ...(other ? { other_customer: other } : {}), delivery_fee_payer: input.delivery_fee_payer },
    };
  }
  if (input.customer_role !== 'CUSTOMER' && input.customer_role !== 'OTHER') throw new Error('Pilihan Pelanggan Tidak Valid Untuk Layanan Ini.');
  const recipient = requireContact(input.service_recipient, 'pelanggan', { name: 'customer_name', whatsapp: 'customer_whatsapp' });
  const other = input.customer_role === 'OTHER' ? requireContact(input.other_customer, 'Pelanggan Lainnya', { name: 'other_customer_name', whatsapp: 'other_customer_whatsapp' }) : undefined;
  const customer = other ?? recipient;
  return {
    customer_name: customer.name, customer_whatsapp: customer.whatsapp,
    parties: { customer_role: input.customer_role, service_recipient: recipient, ...(other ? { other_customer: other } : {}) },
  };
}

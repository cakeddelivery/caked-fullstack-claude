import { z } from 'zod';
import { normalizeWhatsapp } from '../../shared/security.js';

export const ordererRoleSchema = z.enum(['SENDER', 'RECIPIENT']);
export type OrdererRole = z.infer<typeof ordererRoleSchema>;
export type Party = { name: string; whatsapp: string };

export type OrderParties = {
  orderer_role: OrdererRole;
  sender: Party;
  recipient: Party | null;
  invoice_owner: { role: OrdererRole; name: string; whatsapp: string };
  driver_contact: { role: OrdererRole; name: string; whatsapp: string };
};

/** Resolve the business party snapshots. Legacy orders omit role and sender, so the requester remains the sender. */
export function resolveOrderParties(requester: Party, sender: Party | undefined, recipientOrRole?: Party | OrdererRole, role?: OrdererRole): OrderParties {
  const recipient = typeof recipientOrRole === 'string' ? undefined : recipientOrRole;
  const ordererRole = (typeof recipientOrRole === 'string' ? recipientOrRole : role) ?? 'SENDER';
  if (ordererRole === 'RECIPIENT' && !sender) throw new Error('Data pengirim wajib diisi saat pemesan adalah penerima.');
  const senderParty = sender ?? requester;
  const recipientParty = recipient ?? (ordererRole === 'RECIPIENT' ? requester : null);
  const owner = ordererRole === 'RECIPIENT' ? recipientParty! : senderParty;
  return {
    orderer_role: ordererRole,
    sender: senderParty,
    recipient: recipientParty,
    invoice_owner: { role: ordererRole, ...owner },
    driver_contact: { role: ordererRole, ...owner },
  };
}

export const partySchema = z.object({
  name: z.string().trim().min(1).max(120),
  whatsapp: z.string().min(8).max(30).transform(normalizeWhatsapp).pipe(z.string().regex(/^\+[1-9]\d{7,14}$/)),
}).strict();

/** A party of an Ed Send order other than the customer: the WhatsApp number is optional (Owner, 22 Okt 2026); only the customer's number is required. */
export const recipientPartySchema = z.object({ name: partySchema.shape.name, whatsapp: z.union([z.literal(''), partySchema.shape.whatsapp]).optional() }).strict();

export type PartyContact = { name: string; whatsapp: string };
export type CustomerRole = 'SENDER' | 'RECIPIENT' | 'OTHER' | 'CUSTOMER';
export type DeliveryFeePayer = 'SENDER' | 'RECIPIENT';
export type OrderPartiesSnapshot = {
  customer_role: CustomerRole;
  sender: PartyContact | null;
  service_recipient: PartyContact | null;
  delivery_fee_payer: DeliveryFeePayer | null;
};

export function resolveDriverOrderParties(input: {
  service_code: string;
  customer_role: CustomerRole;
  sender?: { name: string; whatsapp?: string | undefined } | undefined;
  service_recipient?: { name: string; whatsapp?: string | undefined } | undefined;
  other_customer?: PartyContact | undefined;
  delivery_fee_payer?: DeliveryFeePayer | undefined;
}): { customer: PartyContact; snapshot: OrderPartiesSnapshot } {
  const isSend = input.service_code === 'ED_SEND';
  if (isSend) {
    if (input.customer_role === 'CUSTOMER') throw new Error('Peran pelanggan tidak valid untuk Ed Send.');
    if (!input.sender) throw new Error('Data pengirim wajib diisi untuk Ed Send.');
    if (!input.delivery_fee_payer) throw new Error('Pembayaran ongkir wajib dipilih untuk Ed Send.');
  } else {
    if (input.customer_role !== 'CUSTOMER' && input.customer_role !== 'OTHER') throw new Error('Peran pelanggan tidak valid untuk layanan ini.');
    if (input.sender || input.delivery_fee_payer) throw new Error('Pengirim dan pembayar ongkir hanya untuk Ed Send.');
    if (!input.service_recipient) throw new Error('Data penerima layanan wajib diisi.');
  }
  if ((input.customer_role === 'RECIPIENT' || input.delivery_fee_payer === 'RECIPIENT') && !input.service_recipient) {
    throw new Error('Data penerima wajib diisi.');
  }
  if (input.customer_role === 'OTHER' && !input.other_customer) throw new Error('Data pelanggan lainnya wajib diisi.');
  if (input.customer_role !== 'OTHER' && input.other_customer) throw new Error('Data pelanggan lainnya hanya untuk pilihan Lainnya.');

  const loose = (party: { name: string; whatsapp?: string | undefined }) => ({ name: party.name.trim(), whatsapp: party.whatsapp ? partySchema.shape.whatsapp.parse(party.whatsapp) : '' });
  const sender = input.sender ? (input.customer_role === 'SENDER' || !isSend ? partySchema.parse({ name: input.sender.name, whatsapp: input.sender.whatsapp ?? '' }) : loose(input.sender)) : null;
  const serviceRecipient = input.service_recipient
    ? input.customer_role === 'RECIPIENT' || !isSend ? partySchema.parse({ name: input.service_recipient.name, whatsapp: input.service_recipient.whatsapp ?? '' }) : loose(input.service_recipient)
    : null;
  const otherCustomer = input.other_customer ? partySchema.parse(input.other_customer) : null;
  const customer = input.customer_role === 'SENDER' ? sender
    : input.customer_role === 'OTHER' ? otherCustomer : serviceRecipient;
  if (!customer) throw new Error('Data pelanggan yang dipilih wajib diisi.');

  return {
    customer,
    snapshot: {
      customer_role: input.customer_role,
      sender,
      service_recipient: serviceRecipient,
      delivery_fee_payer: input.delivery_fee_payer ?? null,
    },
  };
}

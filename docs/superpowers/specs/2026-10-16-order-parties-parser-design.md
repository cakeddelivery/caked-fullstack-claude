# Driver order parties, invoice ownership, and deterministic chat parsing

Status: design for Owner review, 16 October 2026. Scope: Cak Ed V2 Driver self-input form and its order lifecycle in staging. Production is out of scope.

## Product decisions

- The **Pelanggan** selected on an order owns its customer record, order history, reward, portal access, invoice, and invoice link. This is independent of who receives the service or pays delivery fees.
- Ed Send has operational **Pengirim** and **Penerima** contacts. Its Pelanggan selector offers Pengirim (default), Penerima, and Lainnya. Lainnya requires a separate name and WhatsApp number.
- Ed Food, Shop, Bike, and Car offer Pelanggan (default) and Lainnya. Their existing name and WhatsApp inputs remain the service recipient's or passenger's contact; Lainnya requires a separate ordering customer's name and WhatsApp number. The original contact must not be overwritten by the ordering customer's data.
- Ed Send has a separate **Pembayaran Ongkir** choice: Pengirim or Penerima. It has no default and must be chosen by the Driver before order creation. It does not set payment method, change the price, or decide who receives the invoice.
- The Driver may change the Ed Send delivery-fee payer while the order is active and its payment is not `VERIFIED`. A server-side transaction enforces this boundary and records the old and new value in audit. A completed/cancelled order or verified payment cannot be changed by this Driver action.
- Only the selected Pelanggan receives the app's invoice-link share target and automatic invoice notification. No automatic invoice link is sent to the operational sender, recipient, passenger, or fee payer solely because of that role.
- Prior orders are not reinterpreted or backfilled with guessed party or payer roles.

## Approach

Persist party roles and contact snapshots as validated structured order data, not as a free-text note. Keep `orders.customerId`, `customerNameSnapshot`, and `customerWhatsappSnapshot` as the selected Pelanggan, so existing history, reward, portal, invoice name, and notification flows continue to point to the rightful order owner. Add a nullable, typed party snapshot to orders for new Driver self-input orders; it holds the customer role, operational sender or service-recipient contacts, and the Ed Send delivery-fee payer role. Nullable storage preserves historical orders and other entry modes without inventing a payer. Validate the snapshot in API/application services and expose only the fields appropriate to each role's existing access boundary.

Do not use the existing `ordererRole` helper unchanged: it assumes that orderer and invoice owner must be sender or recipient. Extend or replace it with a pure resolver that also supports Lainnya, the non-Send default Pelanggan role, and an independent delivery-fee payer. A separate party table is unnecessary at this stage; notes alone cannot provide validation, access correctness, or reliable payer updates.

## Creation and update flow

1. Driver selects a service. The form shows the service-specific Pelanggan options and labels. Ed Send changes the existing customer name/WhatsApp labels to **Nama pengirim** and **WhatsApp pengirim** and keeps Penerima fields. Other services relabel the existing contact as the recipient/passenger when Lainnya is selected. Hide the Lainnya contact inputs otherwise without discarding a manually entered draft; ignore hidden Lainnya values in the submitted payload unless that option is selected.
2. Before submission, validate the selected Pelanggan contact's name and WhatsApp. Require both for Lainnya. Require Penerima contact when selected as Ed Send Pelanggan or delivery-fee payer; otherwise preserve its current optional status. Require an explicit Ed Send payer selection. Reject combinations inconsistent with the selected service on the server, even if the UI is bypassed.
3. Resolve the selected Pelanggan into `customerId` and customer snapshots within the order-creation transaction. Persist operational contacts and roles separately. Do not use the operational contact for customer lookup, previous-address autofill, reward ownership, or invoice routing when Lainnya is selected.
4. The invoice and order portal display the selected Pelanggan and, for Ed Send, the label **Pembayar Ongkir: Pengirim/Penerima**. This label concerns delivery fees, not necessarily every invoice line. The existing payment method (Tunai/Transfer) and proof requirements remain independent.
5. The Driver order-detail page shows the current payer and an edit action only while the order is active and payment is not `VERIFIED`. A dedicated Driver API action checks order ownership, active state, and both order/payment verification status under transaction/locking, then updates the structured snapshot and writes an audit record. The form/portal read the current payer rather than trusting an older cached value. Payment method, proof, amount, and customer ownership do not change when payer changes.
6. Existing orders without a party snapshot keep their existing customer ownership and invoice behavior. Their payer displays as unrecorded, not a fabricated default.

## Chat parser and guide

- Remove the visible **Panduan format chat order** section and copy button. Retain the five Owner-supplied templates as internal parser fixtures/tests, not a UI guide.
- Make the Driver form's chat autofill deterministic and usable without an AI-provider call or global AI-setting change. Explicit labels and high-confidence free-form patterns may fill service, operational contacts, addresses, item details, notes, and Ed Send payer. They must not silently choose an ambiguous service, region, Pelanggan role, or payer.
- Template Ed Send `Pembayaran Ongkir: Pengirim/Penerima` maps to the structured payer field rather than being appended to notes. A missing/unknown payer leaves the required choice unselected. The Driver reviews all suggestions before submitting.
- Expand rule coverage for observed non-template chat examples, with tests for ambiguous/conflicting phrasing and intentional blanks. Unknown fields remain manual; there is no promise that every arbitrary WhatsApp message can be parsed completely.

## Testing and staging rollout

- Unit-test party resolution, role validation, legacy behavior, parser extraction, ambiguous chat handling, and payer changes across pending/submitted/verified and active/terminal states.
- Integration-test Driver creation with each Pelanggan option, selected customer record, history/reward ownership, portal authorization, invoice/share WhatsApp target, notification recipient, and audit before/after values. Confirm no link is automatically sent to operational contacts.
- Test form visibility, required fields, service switching, draft restore, and parser applications without overwriting manual edits. Run authenticated staging flows using synthetic contacts/orders only; verify both pending and rejected payer updates and that production is untouched.
- Deploy staging with a backup and a reviewed migration before testing live writes. Do not deploy production as part of this work.

## Delivery sequence

1. Structured parties, form selectors, order creation, invoice/portal routing, and audited payer update.
2. Deterministic free-form parser improvements and removal of the visible template guide.
3. Regression tests, authenticated staging order-flow checks, and Owner review of the resulting UI.

Unrelated Admin and Customer self-input flows keep their current behavior in this change. They can adopt the same party contract later, after their own form and validation review.

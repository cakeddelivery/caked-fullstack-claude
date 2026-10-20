# Driver Order Parties and Deterministic Parser Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the selected ordering customer own the invoice, portal, history, and rewards while preserving operational contacts and an independently editable Ed Send delivery-fee payer; finish the Driver chat form with deterministic parsing.

**Architecture:** Resolve parties in a pure domain helper, validate them at the Driver API boundary, and store a nullable typed party snapshot on orders. Continue using the selected customer's existing `customerId` and snapshots for portal, reward, invoice, and notification routing. Change the payer through a separate audited Driver action; keep AI-provider calls out of the Driver form.

**Tech Stack:** TypeScript, Fastify, Zod, Drizzle/PostgreSQL, browser-native DOM, Vitest.

**Spec:** `docs/superpowers/specs/2026-10-16-order-parties-parser-design.md`

## Global Constraints

- Only Driver self-input orders gain the new creation contract; Admin and Customer entry modes retain their existing behavior.
- Ed Send Pelanggan options are `SENDER` (default), `RECIPIENT`, `OTHER`; other services use `CUSTOMER` (default), `OTHER`.
- Ed Send `delivery_fee_payer` is required, `SENDER` or `RECIPIENT`, with no UI or parser default.
- The selected Pelanggan owns `customerId`, history, rewards, portal, invoice, and link; service recipient and payer are independent.
- Driver payer updates require an active order and both order/payment statuses other than `VERIFIED`; every successful change is audited.
- No guessed roles for legacy orders; no AI call or mandatory template guide in the Driver form; no production deployment.
- Do not commit unless the Owner explicitly requests a commit.

## Review Focus

- Old Driver payload or stored order without parties: reject a new Ed Send payload lacking payer with a clear field error; do not assign a guessed payer to old stored orders (Tasks 1, 2, 4).
- Lainnya customer with a different operational contact: customer lookup, reward, history, and link must use Lainnya; preserve the operational contact (Tasks 1, 2, 4, 5).
- Payer `RECIPIENT` with no recipient WhatsApp/name: reject before creating an order, not after attaching payment or invoice (Tasks 1, 2).
- Concurrent verified-payment or terminal transition versus payer update: no update or audit after the state becomes ineligible (Task 3).
- Ambiguous chat or a Driver-cleared field: parser must not invent payer/customer role or restore an intentional clear (Tasks 5, 6).

---

### Task 1: Domain contract and storage

**Files:** Modify `src/modules/orders/parties.ts`, `src/modules/orders/contracts.ts`, `src/db/schema.ts`; create the next generated migration in `migrations/`; modify `tests/order-parties.test.ts` and add focused contract tests.

**Interfaces:** Define `PartyContact = { name: string; whatsapp: string }`, `CustomerRole = 'SENDER' | 'RECIPIENT' | 'OTHER' | 'CUSTOMER'`, `DeliveryFeePayer = 'SENDER' | 'RECIPIENT'`, and `OrderPartiesSnapshot = { customer_role: CustomerRole; sender: PartyContact | null; service_recipient: PartyContact | null; delivery_fee_payer: DeliveryFeePayer | null }`. Export `resolveDriverOrderParties(input: { service_code: string; customer_role: CustomerRole; sender?: PartyContact; service_recipient?: PartyContact; other_customer?: PartyContact; delivery_fee_payer?: DeliveryFeePayer }): { customer: PartyContact; snapshot: OrderPartiesSnapshot }`. Add a strict `parties` object to the Driver `orderSchema`; its selected customer must match `customer_name`/`customer_whatsapp`. Add nullable `orders.partiesSnapshot` JSONB for historical and non-Driver orders.

- [ ] Write failing tests for Send default/recipient/other, other-service customer/other, missing Send payer, missing selected contact, and inconsistent customer snapshot; `pnpm` is not assumed, use `npx vitest run tests/order-parties.test.ts`.
- [ ] Run the focused test and confirm failures are the missing contract/behavior, not setup errors.
- [ ] Implement the pure resolver and strict Zod cross-field validation; do not change Admin/Customer schemas.
- [ ] Generate and inspect the nullable migration with `npm run db:generate`; do not run it yet. Confirm it adds only the intended order column and matching Drizzle metadata.
- [ ] Run focused tests, `npm run typecheck`, and `git diff --check`; require all pass.

### Task 2: Driver order creation and selected customer ownership

**Files:** Modify `src/modules/orders/service.ts`; extend `tests/orders.test.ts` or add `tests/driver-order-parties.test.ts` following the repo's local DB test harness. Update existing Driver-order test payload fixtures affected by the required new `parties` contract; do not change Customer/Admin fixtures.

**Interfaces:** Consume `orderSchema` and `resolveDriverOrderParties`. `create()` stores `partiesSnapshot` and resolves `customerId`, `customerNameSnapshot`, and `customerWhatsappSnapshot` from the selected customer, not the operational recipient. Existing order summary exposes the typed snapshot for Driver detail; absence remains null.

- [ ] Write failing integration tests for all Send customer roles and the non-Send Lainnya role; assert saved operational contacts differ from customer snapshots where applicable, with no duplicate or overwritten customer.
- [ ] Run the focused test against the project's test database and observe the expected failures.
- [ ] Implement transactional party resolution/persistence and expose a minimal Driver detail summary; update affected Driver-order fixtures to include an explicit payer, and keep quote, method, proof, price, and other entry modes unchanged.
- [ ] Run the focused tests and existing `tests/orders.test.ts`; require all pass.

### Task 3: Audited, guarded payer changes

**Files:** Modify `src/modules/orders/contracts.ts`, `src/modules/orders/routes.ts`, `src/modules/orders/service.ts`; add `tests/driver-fee-payer.test.ts`.

**Interfaces:** Add `feePayerChangeSchema = z.object({ delivery_fee_payer: z.enum(['SENDER', 'RECIPIENT']) }).strict()` and `POST /api/v1/driver/orders/:order_id/fee-payer`; implement `service.changeDeliveryFeePayer(principal, orderId, input, requestId)`. Return the current payer and updated order summary; audit action `order.delivery_fee_payer_changed` with before/after roles.

- [ ] Write failing tests for `PENDING` and `SUBMITTED` payment success, `VERIFIED` and terminal rejection, non-owner rejection, missing legacy snapshot rejection, and a verified-payment race under transaction/row lock.
- [ ] Run `npx vitest run tests/driver-fee-payer.test.ts` and confirm expected failures.
- [ ] Implement schema, route, and locked service action checking both order and payment statuses before update; do not mutate payment method, proof, total, or customer ownership.
- [ ] Run the focused test and `npm run typecheck`; require all pass.

### Task 4: Portal and invoice presentation

**Files:** Modify `src/modules/portal/service.ts`, `src/web/ui/invoice-image.ts`, `src/web/views/driver-order-detail.ts`, `src/web/portal.ts`; extend `tests/portal.test.ts`, `tests/portal-history.test.ts`, and `tests/web-portal.test.ts`.

**Interfaces:** Read the current structured `delivery_fee_payer` and expose `delivery_fee_payer: DeliveryFeePayer | null` in the Driver detail and portal view. Display **Pembayar Ongkir: Pengirim/Penerima** for new Send orders, or no payer claim for legacy orders. Keep invoice `customer_name` and share target from the selected customer snapshots.

- [ ] Write failing tests showing Lainnya owns portal history/reward and invoice/share/notification target, while operational contacts do not; verify payer label and legacy-null behavior.
- [ ] Run focused portal/invoice tests and confirm expected failures.
- [ ] Implement portal/API presentation and optional invoice-image label; preserve existing access checks and never send a separate automatic invoice link to the payer.
- [ ] Run focused tests and typecheck; require all pass.

### Task 5: Driver form selectors and order-detail control

**Files:** Modify `src/web/views/driver-order-form.ts`, `src/web/views/driver-order-detail.ts`, `src/web/ui.css`; add a pure form-party mapper in `src/web/ui/order-party-form.ts` and `tests/order-party-form.test.ts`.

**Interfaces:** `driverOrderPartyPayload(input: { service_code: string; customer_role: CustomerRole; sender?: PartyContact; service_recipient?: PartyContact; other_customer?: PartyContact; delivery_fee_payer?: DeliveryFeePayer }): { customer_name: string; customer_whatsapp: string; parties: OrderRequest['parties'] }`. The form uses this mapper instead of treating the operational phone as the customer phone when Lainnya is selected. The detail view calls the Task 3 endpoint and refreshes the order.

- [ ] Write failing mapper/UI-state tests for each selector, default service switching, required Lainnya contact, required Send payer, hidden stale values, draft restore, and sticky Driver edits; use the repository's existing UI-test pattern rather than adding a DOM dependency.
- [ ] Run `npx vitest run tests/order-party-form.test.ts` and confirm expected failures.
- [ ] Implement dynamic labels and selectors; remove the visible template guide/copy button, retain tests as fixtures, and add the guarded payer edit on order detail.
- [ ] Run focused tests, `npm run typecheck`, and targeted ESLint; require all pass.

### Task 6: Rule-only parsing and non-template coverage

**Files:** Modify `src/web/ui/order-draft-parser.ts`, `src/web/views/driver-order-form.ts`, `src/adapters/rule-order-parser.ts` only if server response needs parity; extend `tests/order-chat-templates.test.ts`, `tests/parser-freeform.test.ts`, and `tests/parser-service-routing.test.ts`.

**Interfaces:** `localOrderDraft(text, activeService)` returns `delivery_fee_payer` only for an unambiguous Ed Send payer label or clause. The Driver form applies high-confidence fields locally without `/driver/orders/refine` or another AI-provider request; ambiguous service, party role, region, and payer remain unselected for Driver confirmation.

- [ ] Add failing template and real free-form examples, including two WhatsApp roles, unknown payer, contradictory labels, ambiguous region, and manual-edit/intentional-clear protection.
- [ ] Run the focused parser tests and confirm expected failures.
- [ ] Implement deterministic extraction and rule-only form application; remove AI-dependent UI copy without changing global AI settings or other consumers.
- [ ] Run parser regression tests, `npm run typecheck`, and targeted ESLint; require all pass.

### Task 7: Final verification and staging rollout

**Files:** No product-code edits unless a focused test exposes a defect. Update the plan checkboxes and staging evidence in this plan; leave production untouched.

**Interfaces:** Staging migration is reviewed before execution; test data uses synthetic names/WhatsApp and never real customers.

- [ ] Run focused tests first, then the relevant order/portal/parser suite, `npm run typecheck`, `npm run lint`, `npm run build`, and `git diff --check`; record failures rather than fixing unrelated issues.
- [ ] Review the generated migration and make a staging backup before executing it; confirm staging-only deployment/migration authorization and apply only there.
- [ ] Deploy the selected source, compiled server modules, web assets, service worker, and migration to staging; restart only staging and confirm health plus asset parity.
- [ ] Exercise authenticated synthetic orders for Send and at least one other service: selected customer receives link and history/reward; payer can change before `VERIFIED`, cannot after; parser works without AI; verify audit and portal presentation.
- [ ] Report exact evidence, remaining parser limitations, and production untouched. Do not claim browser-interaction testing if only API/assets were exercised.

## Rollout evidence (16 Oct 2026)

Tasks 1–6 are implemented locally and deployed to staging. The final focused regression was 86/86 passing across eight order, payer, portal, form, and parser test files; typecheck, lint, build, and `git diff --check` passed. The broader local suite is **not green**: four failures were observed in weekly attendance, admin feed, and service orders before the long-running command was stopped. These unrelated failures were not changed for this rollout.

Staging-only backup: `/home/ubuntu/cak-ed-staging/backups/order-parties-20261016T115456Z/` (database dump validated by `pg_restore -l` and allowlisted file backup). Migration `0059_secret_starfox.sql` applied to staging; `orders.parties_snapshot` is nullable. Staging service is active, ready health returned HTTP 200, and five served asset hashes match the build. Production was not deployed or migrated; its health remained HTTP 200.

The Owner approved a temporary synthetic Rp10.000 LAMKOT tariff in staging. The synthetic Owner account used official password step-up and the Admin setup-charge API; tariff `c5783db4-47bd-4cf2-849d-1d2139f0a349` was then deactivated and its region disappeared from the Driver form. Live staging API tests created and completed Ed Send `e9bd9bbe-001d-48e2-a9f0-f81901c57757` and Ed Bike `6af9aa38-7a98-42f5-9d7f-70c5d147d99e`. The Send Lainnya customer was distinct from sender/recipient, owned its portal and history, and was the queued invoice target. The fee payer changed RECIPIENT → SENDER before completion, was reflected in the portal, and produced one correct human audit record; a later change returned HTTP 422 after CASH_COD completion/verification. The Bike default customer remained independent, and cross-customer portal history access returned 404. Both invoices finalized. Reward progress is 1/10 for each selected customer against the active ten-order threshold, so no reward was earned. Invoice outbox rows remain PENDING because staging has no messaging worker; no real delivery or browser-click test is claimed. Deployed parser samples passed without AI endpoint calls. Staging and production readiness returned HTTP 200 after testing.

# CAK ED V2
## DATABASE FINAL

**Status:** `APPROVED / FINAL`  
**Version:** `v1.0`  
**Fungsi:** Source of Truth untuk entity, relasi, lifecycle data, pricing snapshot, payment, settlement, audit, session, file asset, dan data boundary Cak Ed V2.  
**API owner:** Fastify `/api/v1`  
**Database:** PostgreSQL  
**ORM:** Drizzle ORM  
**File storage:** Cloudflare R2

> Dokumen ini menetapkan model data dan aturan persistence. Nama kolom yang tercantum menjadi kontrak awal untuk `API_CONTRACT.md`, `RBAC.md`, `APPROVAL_MATRIX.md`, dan implementasi service layer.

---

## 1. Status Paket Dokumentasi

| Dokumen | Status | Fungsi |
|---|---|---|
| `SITEMAP_FINAL.md` | ✅ COMPLETE | Struktur halaman, menu, submenu, workflow, dan access boundary |
| `ROLE_LAYOUTS_FINAL.md` | ✅ COMPLETE | Layout dan hierarki informasi per role |
| `WIREFRAMES_FINAL.md` | ✅ COMPLETE | Hierarki wireframe dan alur kritis |
| `README.md` | ✅ COMPLETE | Scope, architecture baseline, phase, dan Definition of Done |
| `AGENTS.md` | ✅ COMPLETE | Kontrak kerja coding agent dan guardrail |
| `DESIGN_SYSTEM.md` | ✅ COMPLETE | Token, komponen, state, responsive, dan accessibility |
| `DATABASE.md` | ✅ COMPLETE | Entity, relasi, lifecycle, pricing, finance, dan audit |
| `API_CONTRACT.md` | ✅ COMPLETE | Kontrak API, command, query, event, dan error |
| `AI_AGENTS.md` | ✅ COMPLETE | Hermes agents, tools, guardrail, dan approval |
| `RBAC.md` | ✅ COMPLETE | Role, permission, dan scope akses |
| `APPROVAL_MATRIX.md` | ✅ COMPLETE | Authority, approval, dan high-impact action |
| `ACCEPTANCE_CRITERIA.md` | ✅ COMPLETE | Kriteria penerimaan dan Definition of Done per modul |

---

## 2. Database Principles

### 2.1 Source of truth

- PostgreSQL adalah sumber utama state bisnis Cak Ed.
- Fastify `/api/v1` memiliki business writes.
- Drizzle ORM menjadi akses database melalui repository / service layer.
- UI tidak boleh menulis langsung ke PostgreSQL.
- WhatsApp, PWA cache, dan live GPS bukan sumber utama order lifecycle.
- R2 menyimpan file dan proof; metadata file tetap tersimpan di PostgreSQL.

### 2.2 Data safety

- Data penting memakai soft delete.
- Transaksi keuangan tidak boleh hard delete.
- Pembatalan transaksi menggunakan `VOID` dengan audit trail.
- Perubahan state penting menghasilkan event dan audit log.
- Snapshot bisnis yang sudah masuk order tidak berubah ketika master data berubah.
- PII hanya dapat dibaca oleh role dan service yang membutuhkan.

### 2.3 Multi-area readiness

Schema sejak awal mendukung multi-area dan multi-cabang, walaupun launch awal dapat beroperasi pada satu area.

Entity operasional yang relevan memiliki scope:

```text
organization / tenant context
        ↓
area / region
        ↓
branch / outlet
        ↓
operational entity
```

Scope tidak boleh ditebak dari nama atau alamat text. Gunakan foreign key yang eksplisit.

---

## 3. Conventions

### 3.1 Primary key dan public identifier

- Primary key internal menggunakan UUID.
- Public identifier order menggunakan `order_code`, misalnya `CED-...`.
- Public identifier invoice menggunakan `invoice_number` yang berbeda dari `order_code`.
- Public identifier tidak menggantikan foreign key internal.
- Identifier yang tampil kepada Customer tidak boleh memuat PII.

### 3.2 Timestamp

Setiap entity mutable memiliki:

- `created_at`
- `updated_at`
- `deleted_at` bila soft delete berlaku

Aturan:

- Simpan timestamp dalam UTC.
- Konversi ke timezone tampilan pada client / presentation layer.
- Event order dan audit menyimpan waktu kejadian aktual.
- Jangan memakai waktu client sebagai sumber kebenaran state.

### 3.3 Money

- Currency awal: IDR.
- Simpan nominal sebagai integer rupiah, bukan floating point.
- Setiap nominal penting memiliki currency context atau mewarisi `IDR` dari order / ledger.
- Simpan komponen harga secara terpisah: subtotal, ongkir, fee, discount, reward discount, tax bila ada, dan total.
- Nominal yang sudah masuk order disimpan sebagai snapshot.

### 3.4 Enumerations

Nilai status yang memengaruhi workflow harus berupa enum atau reference table yang tervalidasi. Jangan memakai free-text untuk status lifecycle, payment, approval, atau incident.

### 3.5 Foreign key

- Foreign key wajib memiliki index yang sesuai pola query.
- Delete behavior harus eksplisit.
- Entity transaksi menggunakan restrict / archive behavior, bukan cascade delete yang dapat menghapus jejak finance.
- Child record yang hanya bersifat turunan dapat memakai cascade setelah business rule disetujui.

---

## 4. Entity Map

```text
Identity & Access
  users ── user_roles ── roles ── role_permissions ── permissions
  users ── sessions / devices / otp_challenges

Reference & Setup
  areas ── branches
  service_types ── setup_charges
  branches ── operating_hours
  reward_rules / promo_rules / commission_rules / merchant_fee_rules

Customer
  customers ── customer_addresses
  customers ── orders ── order_items ── order_item_options

Merchant
  merchants ── merchant_branches ── merchant_staff
  merchant_branches ── products ── product_variants / product_addons

Driver
  drivers ── driver_documents / driver_vehicles / driver_status_events
  drivers ── driver_queue_entries / driver_locations_live
  drivers ── driver_progress_snapshots / driver_deposits / driver_settlements

Order Operations
  orders ── order_events / order_assignments / order_offers
  orders ── order_incidents / order_notes / order_files

Finance
  orders ── payments ── payment_transactions
  orders ── invoices ── invoice_items
  orders ── refunds
  orders ── finance_entries

Engagement
  customers ── rewards ── reward_redemptions
  orders ── ratings / support_requests / notifications

AI and Governance
  ai_agents ── ai_runs ── ai_tool_calls / ai_action_requests
  ai_action_requests ── approvals
  all important entities ── audit_logs
```

---

## 5. Identity and Access Entities

### 5.1 `users`

Mewakili identity internal yang dapat login ke portal admin, Driver, Merchant, atau Customer account.

Kolom minimum:

- `id`
- `user_type`
- `display_name`
- `whatsapp_number` bila relevan
- `email` bila relevan
- `status`
- `last_login_at`
- `created_at`
- `updated_at`
- `deleted_at`

Nomor WhatsApp Customer tetap memiliki model domain `customers`; `users` digunakan ketika Guest dikonversi menjadi account atau role internal membutuhkan identity/session.

### 5.2 `roles`, `permissions`, `user_roles`, `role_permissions`

Model RBAC harus mendukung:

- Super Admin / Owner.
- Admin Operasional.
- Admin Keuangan.
- Driver.
- Merchant Owner.
- Merchant Staff.
- Customer account.

Permission disimpan sebagai action + resource + scope. Detail final berada di `RBAC.md`.

### 5.3 `sessions`, `devices`, `otp_challenges`

`sessions` menyimpan session aktif dan revoke state. `devices` menyimpan device context. `otp_challenges` menyimpan challenge metadata, bukan OTP plaintext.

Kolom penting:

- `user_id` atau identity reference.
- `device_id`.
- `issued_at`.
- `expires_at`.
- `revoked_at`.
- `last_seen_at`.
- `ip_hash` / safe metadata bila dibutuhkan.
- `user_agent_hash` bila dibutuhkan untuk security.

OTP value tidak boleh ditulis ke log atau database dalam bentuk plaintext.

---

## 6. Area, Branch, dan Setup Entities

### 6.1 `areas`

Menyimpan region operasional dan cakupan tarif.

Kolom minimum:

- `id`
- `name`
- `code`
- `parent_area_id` bila hierarki diperlukan
- `status`
- `created_at`
- `updated_at`

### 6.2 `branches`

Menyimpan cabang / outlet operasional Cak Ed.

Kolom minimum:

- `id`
- `area_id`
- `name`
- `code`
- `address`
- `latitude`
- `longitude`
- `contact_reference`
- `status`
- timestamps

### 6.3 `service_types`

Reference service:

- `ED_FOOD`
- `ED_BIKE`
- `ED_SEND`
- `ED_SHOP`
- `ED_CAR`

Kolom minimum:

- `id`
- `code`
- `name`
- `description`
- `service_family`
- `status`
- `sort_order`
- timestamps

### 6.4 Setup and master rules

Entity master minimal:

- `setup_charges`
- `additional_charges`
- `commission_rules`
- `merchant_fee_rules`
- `reward_rules`
- `promo_rules`
- `payment_method_configs`
- `cancel_reasons`
- `incident_reasons`
- `operating_hours`
- `geofence_configs`
- `notification_rules`

Semua rule yang memengaruhi order memiliki:

- scope area / branch / service bila relevan
- effective start
- effective end bila ada
- status
- actor yang membuat / mengubah
- audit reference

Master change tidak mengubah historical snapshot pada order lama.

---

## 7. Customer Entities

### 7.1 `customers`

Kolom minimum:

- `id` / `customer_id`
- `whatsapp_number`
- `name`
- `status`
- `guest_since`
- `account_converted_at`
- `default_address_id`
- timestamps
- `deleted_at`

`whatsapp_number` adalah identity utama dan harus memiliki uniqueness rule yang memperhitungkan normalisasi nomor.

### 7.2 `customer_addresses`

Kolom minimum:

- `id`
- `customer_id`
- `label` — Home, Work, Other
- `recipient_name`
- `phone_reference`
- `address_text`
- `area_id`
- `district`
- `village`
- `latitude`
- `longitude`
- `location_notes`
- `is_favorite`
- `status`
- timestamps
- `deleted_at`

Alamat yang dipakai pada order disalin sebagai snapshot ke order. Perubahan Saved Address tidak boleh mengubah alamat historical order.

### 7.3 Guest conversion

Guest order tetap memiliki `customer_id`. Conversion flow menghubungkan historical identity dengan account user melalui auditable operation; tidak membuat order baru dan tidak menggandakan reward / invoice.

---

## 8. Merchant and Catalog Entities

### 8.1 `merchants`

Kolom minimum:

- `id`
- `name`
- `slug`
- `merchant_type`
- `logo_asset_id`
- `contact_reference`
- `status`
- `verification_status`
- `area_id`
- timestamps
- `deleted_at`

### 8.2 `merchant_branches`

Kolom minimum:

- `id`
- `merchant_id`
- `branch_id` bila branch Cak Ed dipakai
- `name`
- `address`
- `latitude`
- `longitude`
- `operating_status`
- `verification_status`
- timestamps
- `deleted_at`

### 8.3 `merchant_staff`

Kolom minimum:

- `id`
- `merchant_id`
- `user_id`
- `staff_role`
- `status`
- `invited_by`
- timestamps
- `deleted_at`

Staff scope tidak boleh keluar dari Merchant dan branch yang diizinkan.

### 8.4 Catalog

Entity catalog:

- `product_categories`
- `products`
- `product_variants`
- `product_addons`
- `product_addon_options`
- `product_branch_availability`
- `product_price_history`
- `product_assets`

`products` mendukung:

- name
- price
- photo / asset
- category
- promo price melalui rule / snapshot
- variant
- topping / add-on
- size
- level
- availability
- active / inactive status

Realtime stock bukan baseline wajib. Availability lebih dulu dimodelkan sebagai status dan branch-level availability.

### 8.5 Product snapshot

Order item wajib menyimpan snapshot:

- product name
- merchant name
- variant / add-on name
- unit price
- quantity
- promo impact
- notes

Perubahan catalog setelah order dibuat tidak mengubah order item historical.

---

## 9. Driver Entities

### 9.1 `drivers`

Kolom minimum:

- `id`
- `user_id`
- `area_id`
- `status`
- `verification_status`
- `current_operational_state`
- `current_active_order_count`
- `rating_summary`
- `last_online_at`
- timestamps
- `deleted_at`

Operational state:

- `STAY`
- `ON_PROGRESS`
- `BREAK`

Status domain dan verification status harus dipisah dari operational state.

### 9.2 `driver_documents` dan `driver_vehicles`

Dokumen Driver:

- KTP.
- SIM.
- STNK.
- Foto kendaraan.
- Foto diri.
- Rekening / informasi pembayaran.

Simpan metadata file dan verification history. File fisik berada di R2.

### 9.3 `driver_status_events`

Mencatat perubahan status Driver:

- `driver_id`
- `from_state`
- `to_state`
- `reason`
- `source`
- `occurred_at`
- `actor_id` bila ada

### 9.4 `driver_queue_entries`

Digunakan untuk FIFO queue.

Kolom minimum:

- `id`
- `driver_id`
- `area_id`
- `queue_status`
- `queue_entered_at`
- `queue_left_at`
- `reason`
- timestamps

FIFO menggunakan `queue_entered_at`, bukan `created_at`, rating, atau urutan client. Ketika Driver kembali ke STAY setelah order terakhir selesai, buat queue entry baru sesuai rule queue.

### 9.5 Driver location

Pisahkan dua jenis data:

**`driver_live_locations`**

- Temporary high-churn location.
- Menyimpan last known location dan freshness.
- Retention pendek sesuai kebutuhan operasi.
- Bukan sumber progress order.

**`driver_progress_snapshots`**

- Durable snapshot pada event progress.
- Menyimpan order, Driver, progress, latitude, longitude, accuracy bila tersedia, timestamp, source, dan evidence reference.
- Dipakai untuk audit dan histori order.

GPS progress snapshots berbeda dari temporary live locations.

### 9.6 Driver deposit and settlement

Entity:

- `driver_deposits` (`requested_amount` = nominal diminta termasuk `unique_code`; `amount` = uang yang masuk; `proof_amount`/`proof_check` = nominal yang dibaca HP driver di foto bukti, hanya bahan pemeriksaan admin)
- `driver_topup_codes` (kode unik 1-499 yang dipesan driver, berlaku 24 jam)
- `driver_deposit_proofs`
- `driver_settlements`
- `driver_settlement_items`
- `driver_commission_snapshots`

Settlement menyimpan snapshot rule commission yang dipakai saat perhitungan agar perubahan master berikutnya tidak mengubah historical settlement.

---

## 10. Order Domain

### 10.1 `orders`

Kolom minimum:

- `id`
- `order_code`
- `service_type_id`
- `customer_id`
- `merchant_id` bila relevan
- `merchant_branch_id` bila relevan
- `area_id`
- `branch_id` bila relevan
- `source`
- `status`
- `payment_status`
- `assigned_driver_id` bila ada
- `subtotal_amount`
- `delivery_fee_amount`
- `additional_charge_amount`
- `promo_discount_amount`
- `reward_discount_amount`
- `total_amount`
- `currency`
- `created_at`
- `updated_at`
- `completed_at`
- `cancelled_at`
- `deleted_at`

`source` membedakan portal Customer, Admin input, Driver self-input, dan WhatsApp draft.

### 10.2 Order status

Minimum lifecycle:

```text
WAITING_ADMIN
  ↓
WAITING_DRIVER
  ↓
ACCEPTED
  ↓
ASSIGNED
  ↓
GOING_TO_PICKUP
  ↓
ARRIVED_PICKUP
  ↓
PICKED_UP
  ↓
GOING_TO_CUSTOMER
  ↓
ARRIVED_CUSTOMER
  ↓
COMPLETED
```

Terminal exception states:

- `CANCELLED`
- `FAILED`

State transition harus melewati service command, bukan update kolom bebas dari client.

### 10.3 `order_items` dan options

`order_items` menyimpan item snapshot dan amount.

Kolom minimum:

- `order_id`
- `product_id` bila berasal dari catalog
- `product_name_snapshot`
- `unit_price_snapshot`
- `quantity`
- `subtotal_amount`
- `notes`

`order_item_options` menyimpan variant, topping, add-on, size, level, nama snapshot, quantity, dan additional amount.

### 10.4 Address snapshots

Order menyimpan:

- pickup snapshot
- destination snapshot
- sender snapshot bila Ed Send
- recipient snapshot bila Ed Send
- passenger snapshot bila Ed Car

Snapshot mencakup text address, area, district, village, latitude, longitude, dan location notes sesuai kebutuhan layanan.

### 10.5 `order_events`

Append-only event history:

- `order_id`
- `event_type`
- `from_status`
- `to_status`
- `actor_type`
- `actor_id`
- `source`
- `occurred_at`
- `metadata`

Event digunakan untuk timeline, notification trigger, audit context, dan reconstruction state.

### 10.6 `order_assignments` dan `order_offers`

`order_assignments` menyimpan Driver yang ditugaskan dan mode assignment:

- self-input
- direct assign
- offer / broadcast

`order_offers` menyimpan:

- `order_id`
- `driver_id`
- `offered_at`
- `expires_at`
- `responded_at`
- `response`
- `offer_sequence`
- `source`

Acceptance harus atomic dan hanya satu offer valid yang dapat mengubah order menjadi assigned.

### 10.7 `order_incidents`, `order_notes`, `order_files`

Incident memiliki structured reason, note, status, owner, escalation, dan resolution. Note dan file reference tidak menggantikan event state.

---

## 11. Service-Specific Pricing Data

### 11.1 Region-based delivery fee

Order menyimpan `delivery_fee_amount` dari Setup Charge yang aktif pada waktu order dibuat. Client tidak menghitung nominal final sendiri.

### 11.2 Ed Send charge

Ed Send menyimpan data berat / dimensi bila diperlukan:

- `actual_kg`
- `length_cm`
- `width_cm`
- `height_cm`
- `volumetric_kg`
- `chargeable_kg`
- `charge_rule_snapshot`
- `charge_nominal_snapshot`

Rumus volume:

```text
volumetric_kg = length_cm × width_cm × height_cm / 6000
```

Berat chargeable:

```text
chargeable_kg = MAX(actual_kg, volumetric_kg)
```

Threshold 20 kg dievaluasi oleh rule pada master Setup Charge. Nominal charge berasal dari master Setup Charge yang berlaku, lalu disimpan sebagai snapshot pada order. Jangan hardcode tariff di UI atau endpoint khusus client.

### 11.3 Fee and discount snapshots

Order menyimpan snapshot untuk:

- commission rule
- merchant fee rule
- promo rule
- reward rule
- additional charge rule
- delivery fee rule

Snapshot menyimpan rule id, version / effective period, calculation basis, dan nominal hasil.

---

## 12. Payment, Invoice, Reward, dan Rating

### 12.1 Payment entities

Entity:

- `payments`
- `payment_transactions`
- `payment_proofs`
- `payment_status_events`

Payment method:

- `CASH_COD`
- `BANK_TRANSFER`
- `QRIS`

Payment status dipisahkan dari order status. Contoh status:

- `PENDING`
- `INSTRUCTION_SENT`
- `SUBMITTED`
- `VERIFIED`
- `FAILED`
- `REFUNDED`

### 12.2 Invoice entities

Entity:

- `invoices`
- `invoice_items`
- `invoice_files`

Rules:

- Draft invoice dibuat saat order dibuat.
- Final invoice dibuat saat order completed.
- `invoice_number` berbeda dari `order_code`.
- Invoice dapat menghasilkan JPG untuk download / share WhatsApp.
- Invoice file reference mengarah ke R2 metadata, bukan menyimpan binary di database.

### 12.3 Reward and promo

Entity:

- `rewards`
- `reward_rules`
- `reward_redemptions`
- `promos`
- `promo_redemptions`
- `promo_eligibility_snapshots`

Reward redemption menyimpan:

- customer
- order
- rule snapshot
- nominal discount
- expiry context
- redemption status

Rule tidak mengizinkan reward dan promo digabung pada order yang sama ketika keduanya conflict.

### 12.4 Ratings

Entity `ratings` mendukung:

- Customer → Driver.
- Customer → Merchant.
- Driver → Customer.

Rating menyimpan order reference, actor, subject, score, review, visibility, dan moderation state.

---

## 13. Finance Domain

### 13.1 Finance entries

Entity:

- `finance_entries`
- `finance_entry_lines`
- `finance_accounts`
- `finance_posting_events`

Ketika order completed, sistem otomatis membuat transaksi keuangan terkait. Finance entry memiliki source order / payment / settlement dan tidak boleh dihapus.

### 13.2 Settlement

Entity:

- `driver_settlements`
- `driver_settlement_items`
- `merchant_settlements`
- `merchant_settlement_items`
- `settlement_approvals`

Status settlement:

- `DRAFT`
- `PENDING_REVIEW`
- `APPROVED`
- `PROCESSING`
- `COMPLETED`
- `FAILED`
- `VOIDED`

AI boleh membuat draft dan reconciliation. Transfer uang tetap dilakukan oleh manusia yang berwenang melalui workflow approval.

### 13.3 Refund

Entity `refunds` menyimpan:

- order / payment reference
- requested amount
- approved amount
- reason
- requested by
- approved by
- status
- approval reference
- completed_at

Refund tidak menghapus payment history dan tidak menghapus finance entry. Reversal dicatat sebagai entry baru atau `VOID` sesuai rule finance.

---

## 14. Notification, Support, dan File Entities

### 14.1 Notifications

Entity:

- `notifications`
- `notification_deliveries`
- `notification_preferences`

Channel:

- in-app
- WhatsApp
- push / PWA

Notification menyimpan event source, recipient, channel, delivery status, retry count, dan timestamps.

### 14.2 WhatsApp adapter records

Entity:

- `whatsapp_accounts`
- `whatsapp_routes`
- `whatsapp_messages`
- `whatsapp_delivery_events`

Mendukung multiple number dan routing berdasarkan area / cabang. Provider-specific payload disimpan sebagai metadata terbatas; domain order tetap memakai model Cak Ed.

### 14.3 Support

Entity:

- `support_requests`
- `support_messages`
- `support_attachments`
- `support_status_events`

Support request dapat terhubung ke order, payment, Driver, Merchant, atau Customer.

### 14.4 File assets

Entity `file_assets` menyimpan:

- `id`
- `storage_provider`
- `bucket`
- `object_key`
- `mime_type`
- `size_bytes`
- `checksum`
- `visibility`
- `owner_type`
- `owner_id`
- `uploaded_by`
- `created_at`
- `deleted_at`

Binary berada di Cloudflare R2. Access URL harus signed / controlled sesuai sensitivity.

---

## 15. AI and Audit Entities

### 15.1 AI entities

- `ai_agents`
- `ai_runs`
- `ai_messages`
- `ai_tool_calls`
- `ai_action_requests`
- `ai_action_approvals`
- `ai_evidence_refs`

`ai_action_requests` menyimpan target, action, requested changes, risk level, authority check, approval state, actor, dan execution result.

### 15.2 AI data boundaries

- AI tidak memiliki database credential langsung.
- Tool call memiliki permission dan input schema.
- Tool call dicatat sebelum dan sesudah eksekusi.
- Action high-impact berhenti pada approval state.
- Customer draft order tidak menjadi official order sebelum Customer submit.

### 15.3 `audit_logs`

Kolom minimum:

- `id`
- `actor_type`
- `actor_id`
- `source`
- `action`
- `entity_type`
- `entity_id`
- `before_data` bila relevan
- `after_data` bila relevan
- `metadata`
- `correlation_id`
- `occurred_at`

Audit mencakup order, Driver, finance, settings, user, role, permission, AI Agent, dan administrative action.

---

## 16. Critical Constraints and Indexes

### 16.1 Uniqueness

- Normalized Customer WhatsApp identity sesuai status active.
- `order_code` unik.
- `invoice_number` unik.
- Product slug unik dalam scope Merchant / branch sesuai kebutuhan.
- Active role / permission relation tidak duplikat.
- Satu active assignment yang valid per order.

### 16.2 Order indexes

Minimum query indexes:

- `orders(status, created_at)`.
- `orders(area_id, status, created_at)`.
- `orders(assigned_driver_id, status)`.
- `orders(customer_id, created_at)`.
- `orders(merchant_id, status, created_at)`.
- `order_events(order_id, occurred_at)`.
- `order_offers(driver_id, response, expires_at)`.

### 16.3 Dispatch indexes

- `driver_queue_entries(area_id, queue_status, queue_entered_at)`.
- `driver_queue_entries(driver_id, queue_status)`.
- `drivers(area_id, current_operational_state, verification_status)`.
- `driver_live_locations(driver_id, recorded_at)`.
- `driver_progress_snapshots(order_id, progress_type, recorded_at)`.

FIFO query harus memanfaatkan `queue_entered_at` secara eksplisit.

### 16.4 Finance indexes

- `payments(status, created_at)`.
- `driver_deposits(driver_id, status, deposit_date)`.
- `driver_settlements(status, period_start, period_end)`.
- `finance_entries(source_type, source_id)`.
- `refunds(status, created_at)`.

### 16.5 Integrity constraints

- Nominal tidak boleh negatif kecuali model adjustment yang eksplisit.
- Quantity order item harus positif.
- `chargeable_kg` tidak boleh lebih kecil dari `actual_kg` atau `volumetric_kg` ketika keduanya tersedia.
- `total_amount` harus konsisten dengan komponen harga pada saat order dibuat.
- Order completed tidak dapat kembali ke state aktif melalui update biasa.
- Payment verified membutuhkan actor dan event.
- Finance entry tidak dapat dihapus.

---

## 17. Migration and Seed Rules

### 17.1 Migration

- Migration database harus versioned.
- Migration harus reversible bila aman secara teknis.
- Data migration V1 → V2 dilakukan manual per table / entity yang disetujui.
- Jangan melakukan wholesale clone struktur V1.
- Mapping lama ke V2 harus memiliki audit / report hasil.
- Data rusak, obsolete, dan tidak relevan tidak dibawa otomatis.

### 17.2 Seed data

Seed hanya untuk reference data yang disetujui:

- Service types.
- Status reference.
- Payment methods.
- Initial roles dan permissions.
- Development-only sample data yang diberi environment guard.

Seed tidak boleh membuat user production atau transaksi production secara diam-diam.

### 17.3 Reference data ownership

Perubahan service, ongkir, reward, commission, merchant fee, dan permission dilakukan melalui master workflow yang memiliki actor dan audit.

---

## 18. Backup, Retention, dan Recovery

- Database backup harian.
- Retention weekly dan monthly.
- File penting di R2 memiliki backup periodik.
- Backup tidak boleh menjadi satu-satunya mekanisme audit.
- Restore drill harus diuji pada environment terpisah.
- Retention live GPS lebih pendek daripada progress snapshot dan audit log.
- Retention PII dan support attachment mengikuti kebutuhan operasional dan privacy policy yang disetujui.

Retention final harus dapat dikonfigurasi tanpa menghapus transaksi finance atau audit wajib.

---

## 19. Database Verification Checklist

- [x] PostgreSQL menjadi source of truth.
- [x] Fastify `/api/v1` menjadi owner business writes.
- [x] Drizzle ORM menjadi access layer.
- [x] Multi-area dan multi-branch ready.
- [x] Customer Guest dan WhatsApp identity tersedia.
- [x] Merchant catalog dan product snapshot tersedia.
- [x] Driver multi-order tersedia.
- [x] FIFO menggunakan `queue_entered_at`.
- [x] Driver status STAY / ON PROGRESS / BREAK dipisahkan dari verification status.
- [x] Live GPS dipisahkan dari progress GPS snapshot.
- [x] Order lifecycle dan event history tersedia.
- [x] Ed Send memakai `MAX(actual_kg, volumetric_kg)`.
- [x] Volumetric weight memakai `P×L×T/6000`.
- [x] Threshold 20 kg dan nominal charge berasal dari Setup Charge.
- [x] Payment, invoice, reward, promo, rating, refund, dan settlement tersedia.
- [x] Finance entry immutable dan reversal memakai audit / VOID rule.
- [x] AI action dan approval dapat diaudit.
- [x] File metadata terpisah dari binary R2.
- [x] Soft delete dan no-hard-delete finance diterapkan.
- [x] Migration V1 → V2 manual per entity.
- [x] Backup database dan R2 masuk baseline.

---

## 20. Final Status

```text
DATABASE.md
Status: APPROVED / FINAL
Version: v1.0

Completed:
- SITEMAP_FINAL.md
- ROLE_LAYOUTS_FINAL.md
- WIREFRAMES_FINAL.md
- README.md
- AGENTS.md
- DESIGN_SYSTEM.md
- DATABASE.md
- API_CONTRACT.md
- AI_AGENTS.md
- RBAC.md
- APPROVAL_MATRIX.md
- ACCEPTANCE_CRITERIA.md

Next:
- Phase 1 implementation after Owner approval
```

Tahap berikutnya adalah implementasi Phase 1 setelah Owner approval.

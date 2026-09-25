# Cak Ed V2

**Status proyek:** `APPROVED / FINAL DOCUMENTATION FOUNDATION`  
**Version:** `v1.0`  
**Product:** Cak Ed Delivery Platform  
**Primary language:** Bahasa Indonesia  
**Current implementation stage:** Phase 1 foundation tersedia dan migrasi PostgreSQL telah diverifikasi pada database uji lokal; production API assembly serta acceptance gate Phase 1 belum lulus.

Cak Ed V2 adalah platform delivery multi-layanan yang menghubungkan Customer, Merchant, Driver, dan tim Admin dalam satu order engine. Platform ini mendukung Ed Food, Ed Bike, Ed Send, Ed Shop, dan Ed Car dengan operasi berbasis region, dispatch hybrid, tracking berbasis progress, payment, settlement, reward, invoice, serta Hermes AI.

---

## 1. Status Paket Dokumentasi

| Dokumen | Status | Peran |
|---|---|---|
| `SITEMAP_FINAL.md` | ✅ COMPLETE | Source of Truth menu, submenu, workflow, dan access boundary |
| `ROLE_LAYOUTS_FINAL.md` | ✅ COMPLETE | Source of Truth layout dan hierarki informasi per role |
| `WIREFRAMES_FINAL.md` | ✅ COMPLETE | Source of Truth wireframe halaman dan alur kritis |
| `README.md` | ✅ COMPLETE | Pintu masuk proyek, scope, arsitektur ringkas, dan Definition of Done |
| `AGENTS.md` | ✅ COMPLETE | Kontrak kerja coding agent dan aturan repository |
| `DESIGN_SYSTEM.md` | ✅ COMPLETE | Token, komponen, state, responsive, dan accessibility |
| `DATABASE.md` | ✅ COMPLETE | Model data, relasi, lifecycle, dan audit |
| `API_CONTRACT.md` | ✅ COMPLETE | Kontrak API, command, query, event, dan error |
| `AI_AGENTS.md` | ✅ COMPLETE | Hermes agents, tools, guardrail, dan approval |
| `RBAC.md` | ✅ COMPLETE | Role, permission, dan scope akses |
| `APPROVAL_MATRIX.md` | ✅ COMPLETE | Authority, approval, dan high-risk action |
| `ACCEPTANCE_CRITERIA.md` | ✅ COMPLETE | Kriteria penerimaan dan Definition of Done per modul |

Dokumen di atas dibaca sebagai satu paket. `README.md` memberi konteks; dokumen final per domain memberi aturan detail.

---

## 2. Apa yang Dibangun

### 2.1 Satu gateway layanan

Customer membuka Cak Ed dan memilih layanan dari service cards:

- **Ed Food** — pesan makanan dan minuman dari Merchant.
- **Ed Bike** — perjalanan dengan motor.
- **Ed Send** — pengiriman barang dengan data pengirim dan penerima.
- **Ed Shop** — marketplace toko, UMKM, dan retail.
- **Ed Car** — perjalanan dengan mobil.

Customer dapat menggunakan layanan utama tanpa login wajib. Nomor WhatsApp menjadi identitas utama dan sistem membuat `customer_id` internal.

### 2.2 Satu order engine

Semua jalur order berakhir pada lifecycle order yang sama:

```text
Customer Portal / WhatsApp / Driver Self Input
                    ↓
              Order Created
                    ↓
              WAITING_ADMIN
                    ↓
        Admin Review / Dispatch
                    ↓
          Driver Accept / Assign
                    ↓
           Manual Driver Progress
                    ↓
          Completed / Cancelled
                    ↓
       Invoice / Finance / Rating
```

WhatsApp digunakan sebagai notification/action channel, bukan sebagai sumber data utama order.

### 2.3 Pengalaman per role

| Role | Fokus utama | Karakter UI |
|---|---|---|
| Super Admin / Owner | Control, KPI, approval, audit, cross-business insight | Professional, overview-first |
| Admin Operasional | Order aktif, dispatch, Driver, exception, incident | Dense, alert-oriented |
| Admin Keuangan | Payment, deposit, settlement, reconciliation, refund | Structured, traceable |
| Driver | Offer, active order, progress, deposit, incident | Mobile-first, large actions |
| Merchant | Incoming order, product, availability, performance | Simple, order-first |
| Customer | Service, marketplace, checkout, tracking, support | Friendly, visual, fast |

---

## 3. Fitur Utama

### 3.1 Customer

- Service launcher untuk lima layanan.
- Ed Food dan Ed Shop sebagai marketplace.
- Search, category, merchant, price, dan promo filter.
- Cart dan sticky cart bar.
- Hybrid single-page checkout.
- Guest order dan WhatsApp OTP opsional.
- Saved Addresses.
- Payment dan Payment History.
- Draft dan Final Invoice.
- Reward gratis ongkir dengan masa berlaku.
- Promo page terpisah dari Reward.
- Status order, progress card, dan timeline.
- Hubungi Driver melalui sistem tanpa mengekspos nomor Driver.
- Rating Driver dan Merchant.
- Support Center.
- Cancel flow dengan structured reason dan fee warning.
- AI sampai draft cart / draft order; submit final tetap Customer.

### 3.2 Driver

- Status `STAY`, `ON PROGRESS`, dan `BREAK`.
- Incoming offer dengan timeout 60 detik.
- Multi-order aktif tanpa limit sistem.
- Active orders yang dikelompokkan berdasarkan progress.
- Self-input order.
- Paste WhatsApp order dengan AI structured draft.
- Manual progress dari Accepted sampai Completed.
- Optional photo pickup dan delivery.
- Incident / Problem Center.
- Contact Customer, Admin, dan Merchant.
- Daily deposit dan income.
- Verification, document, device, dan session management.
- Offline queue terbatas untuk draft, progress, dan foto.
- AI sebagai FAQ / SOP assistant.

### 3.3 Merchant

- Incoming, Processing, Ready, Completed, dan Cancelled orders.
- Product management.
- Variant, topping / add-on, size, level, dan promo price.
- Product Availability sebagai halaman cepat.
- Bulk update dan availability history.
- Operating Hours dan temporary close.
- Branch / Outlet management.
- Promo management.
- Performance dan rating.
- Finance Summary / Settlement History.
- Incident Center.
- Merchant Staff Access.
- Verification Status.
- AI / Help untuk FAQ, product, order, promo, dan SOP.

### 3.4 Admin Operasional

- Order intake dan review.
- Input order dan paste WhatsApp.
- Driver assignment, direct assign, offer, broadcast, dan reassign.
- Hybrid queue: FIFO + jarak + status Driver.
- Driver Progress.
- Internal Tracking dan map operasi.
- Active order monitoring.
- Incident dan escalation.
- Merchant / Customer operational context.
- AI Operations untuk monitor, reminder, incident, dan dispatch assistance.

### 3.5 Admin Keuangan

- Payment status dan payment history.
- Driver deposit dan missing deposit queue.
- Late deposit monitoring.
- Partial match reconciliation.
- Failed transfer record.
- Driver settlement.
- Merchant settlement.
- Finance corrections.
- Refund review dan approval.
- Finance reports.
- AI Finance untuk analisis, draft, reconciliation, dan anomaly detection.

### 3.6 Super Admin / Owner

- Executive dashboard.
- Cross-division summary.
- Master Data.
- Driver, Merchant, Customer, dan Finance oversight.
- Dispatch dan internal tracking oversight.
- Approval Inbox.
- Reports.
- User, Role, Permission.
- Audit Log.
- AI Control Center.
- Owner-only critical settings.

---

## 4. Architecture Baseline

### 4.1 Logical architecture

```text
Customer / Driver / Merchant / Admin Portals
                       ↓
                 Cak Ed Web / PWA
                       ↓
                 Cak Ed API V2
                       ↓
                  Service Layer
          ┌────────────┼────────────┐
          ↓            ↓            ↓
      Order       Dispatch       Finance
      Service     Service        Service
          ↓            ↓            ↓
       PostgreSQL + ORM + Audit Layer
                       ↓
        WhatsApp / Notification / File Storage
```

### 4.2 Baseline technology decisions

- Application berbasis installable PWA.
- Backend memakai API versioning dengan prefix `/api/v1`.
- Database utama PostgreSQL pada VPS.
- ORM menggunakan Drizzle ORM.
- File, foto, bukti, dan asset user disimpan melalui Cloudflare R2.
- WhatsApp menggunakan abstraction layer agar provider dapat diganti.
- Notifikasi mendukung in-app, WhatsApp, dan push notification / PWA.
- Driver memiliki offline mode terbatas.
- Semua operasi penting memiliki audit trail.

### 4.3 Source of truth data

- Database Cak Ed adalah sumber utama lifecycle order.
- Order selesai menjadi sumber posting transaksi keuangan.
- Invoice draft dibuat saat order dibuat.
- Final invoice dibuat saat order selesai.
- Audit menyimpan actor, action, entity, timestamp, perubahan relevan, dan source human / AI / system.
- Data penting menggunakan soft delete.
- Transaksi keuangan tidak dihapus; pembatalan menggunakan `VOID`.

---

## 5. Order, Dispatch, dan Progress Rules

### 5.1 Jalur order Customer

```text
Service Card
  ↓
Service / Marketplace
  ↓
Cart atau Form
  ↓
Checkout
  ↓
Create order di database
  ↓
WAITING_ADMIN
  ↓
WhatsApp notification / action link
  ↓
Admin review
```

### 5.2 Jalur order WhatsApp

```text
WhatsApp text
  ↓
Admin atau Driver paste
  ↓
AI parsing
  ↓
Structured draft
  ↓
Human confirmation
  ↓
Order resmi dibuat
```

AI tidak boleh langsung membuat order final dari hasil parsing tanpa konfirmasi manusia.

### 5.3 Assignment modes

1. **Driver self-input** — Driver membuat order dari order WhatsApp yang dibawanya.
2. **Admin direct assign** — Admin menunjuk Driver; mode accept / confirm mengikuti pilihan per order.
3. **Admin offer / broadcast** — Driver menerima link offer dan Driver pertama yang valid menerima order sesuai locking transaksi.

### 5.4 Dispatch rules

- Offer timeout: 60 detik.
- Prioritas: hybrid FIFO + jarak + status Driver.
- Driver STAY masuk queue FIFO.
- Driver dengan satu atau lebih order aktif berstatus ON PROGRESS.
- Setelah order terakhir selesai, Driver kembali ke STAY sesuai aturan queue.
- Tidak ada batas maksimum order aktif dari sisi sistem.

### 5.5 Driver progress

```text
Accepted
  ↓
Menuju Pickup
  ↓
Tiba di Pickup
  ↓
Pickup
  ↓
Menuju Customer
  ↓
Tiba di Customer
  ↓
Completed
```

Progress diubah manual oleh Driver. GPS menjadi konteks dan snapshot, bukan mekanisme yang mengubah progress otomatis.

### 5.6 Customer tracking

Customer melihat:

- Status order.
- Progress card.
- Timeline.
- Driver info.
- Pickup dan destination.
- Estimated arrival bila tersedia.
- Payment dan invoice.

Customer tidak melihat live map Driver dan tidak melihat nomor HP Driver secara langsung.

---

## 6. Pricing, Payment, Reward, dan Finance

### 6.1 Ongkir

- Ongkir utama berasal dari Master Data berdasarkan Region.
- Admin Operasional boleh melakukan override pada order sesuai authority.
- Customer melihat ongkir sebelum submit.

### 6.2 Payment

Metode payment V2:

- Cash / COD.
- Transfer bank.
- QRIS.

### 6.3 Driver commission dan deposit

- Driver melakukan setoran harian.
- Komisi / potongan dapat diatur dari master setting berdasarkan layanan dan periode.
- Sistem menghitung expected amount, deposited amount, difference, dan status.

### 6.4 Reward dan promo

- Reward gratis ongkir memiliki masa berlaku.
- Reward memberikan potongan 15% dari total ongkir.
- Reward berlaku untuk semua layanan reguler.
- Reward tidak dapat digabung dengan promo lain.
- Promo memiliki halaman dan history sendiri.

### 6.5 Cancel dan refund

- Customer, Driver, dan Admin dapat melakukan cancel sesuai lifecycle dan authority.
- Cancel reason memakai structured reason.
- Alasan lokasi tidak ditemukan mengenakan biaya cancel 100% ongkir.
- Admin Keuangan dapat melakukan approval refund.

---

## 7. Hermes AI

Hermes adalah AI Operations Layer Cak Ed, bukan chatbot yang memiliki akses database langsung.

### 7.1 Delapan core agents

| Agent | Fokus |
|---|---|
| Order Agent | Order lifecycle, draft, dan order context |
| Dispatch Agent | Offer, queue, dan reassign sesuai rule |
| Operations Agent | Stuck order, reminder, incident, escalation |
| Driver Agent | FAQ, SOP, dan bantuan operasional Driver |
| Customer Agent | FAQ, service selection, product discovery, cart, draft order |
| Finance Agent | Reconciliation, settlement draft, anomaly, report |
| Fraud Agent | Abnormal activity, flag, temporary restriction |
| Report Agent | Executive, operations, finance, dan daily report |

### 7.2 AI authority model

```text
Hermes
  ↓
Cak Ed AI Tools
  ↓
Cak Ed API / Service Layer
  ↓
Business Rules / RBAC / Audit
  ↓
Database atau external provider
```

Hermes tidak menjalankan SQL langsung dan tidak mengakses database tanpa tool layer.

### 7.3 AI action levels

**Auto**

- Generate report.
- Send reminder.
- Send notification.
- Create summary.
- Calculate settlement draft.
- Detect stuck order.

**Auto + Rule**

- Offer Driver.
- Reassign Driver.
- Create incident.
- Temporary fraud restriction.
- Campaign selection berdasarkan rule yang sudah ditentukan.

**Human Approval**

- Refund money.
- Transfer settlement.
- Permanent ban.
- Change tariff.
- Change commission.
- Change permission.
- Change AI settings.
- High-impact operational action.

### 7.4 AI UI rule

Sebelum action yang membutuhkan approval, UI menampilkan:

- Target.
- Dampak.
- Data yang berubah.
- Evidence / reason.
- Approve.
- Reject.

---

## 8. Access Boundary Ringkas

| Area | Owner | Operasional | Keuangan | Driver | Merchant | Customer |
|---|---|---|---|---|---|---|
| Master ongkir | Full control | Use / override order | Read as needed | Use order value | Read order context | See checkout value |
| Dispatch | Full control | Full operational control | Read as needed | Accept / self-input | Read assigned order context | See order status |
| Finance detail | Full control | No full access | Full finance scope | Own income / deposit | Own summary only | Own payment / invoice |
| Permission | Manage | No | No | No | Staff scope only | No |
| AI settings | Owner-only | No | No | No | No | No |
| Live internal tracking | Yes | Yes | Need-to-know | Own context | Pickup context | No live map |

Aturan rinci berada di `RBAC.md` dan `APPROVAL_MATRIX.md` setelah dokumen tersebut selesai.

---

## 9. Project Structure Target

```text
cak-ed-v2/
├── README.md
├── AGENTS.md
├── SITEMAP_FINAL.md
├── ROLE_LAYOUTS_FINAL.md
├── WIREFRAMES_FINAL.md
├── DESIGN_SYSTEM.md
├── DATABASE.md
├── API_CONTRACT.md
├── AI_AGENTS.md
├── RBAC.md
├── APPROVAL_MATRIX.md
├── ACCEPTANCE_CRITERIA.md
├── docs/
├── apps/
│   ├── web/
│   └── api/
├── packages/
└── tests/
```

`sources/` pada workspace ini adalah material referensi read-only dan tidak boleh diedit, dipindahkan, dihapus, atau di-rename.

---

## 10. Development Phases

### Phase 0 — Decision and documentation freeze

Tujuan:

- Menyelesaikan keputusan Owner.
- Membekukan sitemap, role layout, dan wireframe.
- Menyelesaikan design, database, API, AI, RBAC, approval, dan acceptance documents.
- Menjaga material reference tetap read-only.

Exit condition:

- Tidak ada requirement blocking yang belum diputuskan.
- Semua dokumen source of truth saling konsisten.
- Owner menyetujui paket dokumentasi untuk implementasi.

### Phase 1 — Foundation

Tujuan:

- Menyiapkan repository dan runtime.
- Menyiapkan design tokens dan shared components.
- Menyiapkan authentication, session, device, user, role, dan permission.
- Menyiapkan API `/api/v1` dan audit foundation.
- Menyiapkan PWA shell untuk portal.

### Phase 2 — Core order engine

Tujuan:

- Customer identity dan guest flow.
- Service order forms.
- Order creation dan `WAITING_ADMIN`.
- Order detail, status, timeline, dan invoice draft.
- WhatsApp notification/action link.

### Phase 3 — Dispatch dan Driver operations

Tujuan:

- Driver status.
- Queue dan offer 60 detik.
- Direct assign dan broadcast offer.
- Multi-order Driver.
- Manual progress.
- Internal tracking dan GPS snapshots.
- Daily deposit dan incident.

### Phase 4 — Marketplace dan Merchant

Tujuan:

- Ed Food dan Ed Shop marketplace.
- Product, category, variant, add-on, size, level, dan promo price.
- Cart dan checkout.
- Merchant orders, availability, operating hours, branches, promo, staff, dan rating.

### Phase 5 — Finance, reward, dan support

Tujuan:

- Payment status.
- Settlement dan reconciliation.
- Merchant fee.
- Reward dan promo restriction.
- Refund.
- Final invoice.
- Rating dan Support Center.

### Phase 6 — Hermes AI

Tujuan:

- AI tools dan tool permission.
- Order parsing draft.
- Operations monitor.
- Dispatch assistance.
- Finance reconciliation.
- Customer assistance.
- Fraud flag.
- Report generation.

### Phase 7 — Pilot dan launch

```text
Internal Testing
      ↓
Limited Pilot
      ↓
Validation
      ↓
Full Production
```

V2 tidak langsung menggantikan V1 tanpa internal testing dan pilot terbatas.

---

## 11. Development Rules

1. Baca `README.md`, `AGENTS.md`, dan dokumen source of truth sebelum coding.
2. Jangan mengubah keputusan approved tanpa Owner approval dan pembaruan dokumen.
3. Jangan mengedit material di `sources/`.
4. Gunakan design tokens dan shared component library.
5. Jangan membuat endpoint di luar API contract tanpa alasan yang terdokumentasi.
6. Semua financial operation harus auditable.
7. Semua high-impact AI action harus mengikuti approval boundary.
8. AI tidak boleh mengakses database secara langsung.
9. Jangan memasukkan mock data ke production.
10. Jangan menyatakan fitur selesai sebelum acceptance criteria lulus.
11. Setiap perubahan lifecycle order harus diuji dari seluruh entry point: Customer, WhatsApp, Driver, Admin.
12. Responsive QA wajib dilakukan pada mobile, tablet, laptop, dan wide desktop.

---

## 12. Definition of Done

Sebuah modul dianggap selesai apabila:

- Requirement dan access boundary sudah dipetakan ke source of truth.
- UI mengikuti sitemap, role layout, wireframe, dan design system.
- API mengikuti `API_CONTRACT.md`.
- Database dan audit mengikuti `DATABASE.md`.
- Permission mengikuti `RBAC.md`.
- Approval mengikuti `APPROVAL_MATRIX.md`.
- Happy path dan failure path memiliki test.
- Loading, empty, error, retry, success, dan permission states tersedia.
- Responsive behavior lolos pada breakpoint yang ditetapkan.
- Data sensitif tidak bocor ke role yang tidak berhak.
- AI action memiliki log dan guardrail.
- Acceptance criteria lulus.
- Dokumentasi dan status modul diperbarui.

---

## 13. How to Continue

Urutan kerja dokumentasi berikutnya:

1. `AGENTS.md` — aturan kerja coding agent.
2. `DESIGN_SYSTEM.md` — design tokens dan shared components.
3. `DATABASE.md` — schema, entity, lifecycle, dan audit.
4. `API_CONTRACT.md` — endpoint dan contract.
5. `AI_AGENTS.md` — Hermes tools dan guardrail.
6. `RBAC.md` — permission per role.
7. `APPROVAL_MATRIX.md` — approval dan authority.
8. `ACCEPTANCE_CRITERIA.md` — testable requirements.

Paket governing documentation selesai. Phase 1 foundation sudah tersedia; domain Phase 2 tetap belum dimulai.

---

## 14. Final Status

```text
README.md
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

Phase 1 foundation:
- Implemented and running in production (app.caked.id — Docker Compose: app + db + caddy + backup + migrate)
- Tests, typecheck, lint, format, PWA check, and build: PASS (re-verified 25 Sep 2026, 8 file test / 79 test terkait AC-PLAT-001..007, lihat ACCEPTANCE_CRITERIA.md §21)
- PostgreSQL migration execution: VERIFIED — migrasi berjalan pada PostgreSQL produksi dan pada PostgreSQL 16 uji lokal
- Production API startup/persistence: RUNNING — compiled server melayani `/api/v1` dengan PostgreSQL produksi sebagai persistence layer

Next:
- Rekonsiliasi status: dokumen ini sebelumnya tertulis "NOT READY" padahal sistem sudah berjalan produksi sejak beberapa sesi lalu; koreksi dicatat 25 Sep 2026 setelah verifikasi ulang test AC-PLAT-001..007
- Gate Phase 2: Owner menyetujui pembukaan gate Phase 2 secara retroaktif pada 25 Sep 2026 (lihat AGENTS.md §14) — implementasi domain Phase 2 yang sudah berjalan di produksi (riwayat commit "Fase 2 #14/#19/#20/#21/#23/#24") kini dianggap sah; acceptance ID Phase 2 individual tetap harus dijalankan dan dicatat satu per satu
```

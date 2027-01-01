# Cak Ed V2 Agent Operating Contract

**Status:** `APPROVED / FINAL`  
**Version:** `v1.0`  
**Project:** CAK ED DELIVERY  
**Scope:** Semua coding agent, reviewer, automation, dan contributor yang bekerja pada Cak Ed V2.

Dokumen ini adalah kontrak kerja repository. Agent wajib membaca file ini dan [`README.md`](README.md) sebelum mengubah file project.

---

## 1. Protected Project Context

This directory is a local mirror of the ChatGPT project “CAK ED DELIVERY”.

- Treat every file under `sources/` as read-only reference material.
- Do not edit, rename, move, or delete synced project files.
- These files may be replaced the next time a task is created from this ChatGPT project.
- Do not use material in `sources/` as writable implementation code.
- When reference material conflicts with an approved V2 document, stop and report the conflict; do not silently choose a side.

---

## 2. Source of Truth and Reading Order

Read in this order before implementation:

1. `AGENTS.md` — operating contract and guardrails.
2. `README.md` — project scope, architecture baseline, phases, and Definition of Done.
3. `SITEMAP_FINAL.md` — page, menu, submenu, workflow, and access boundary.
4. `ROLE_LAYOUTS_FINAL.md` — layout hierarchy and responsive behavior per role.
5. `WIREFRAMES_FINAL.md` — critical page and flow structure.
6. Domain documents when available:
   - `DESIGN_SYSTEM.md`
   - `DATABASE.md`
   - `API_CONTRACT.md`
   - `AI_AGENTS.md`
   - `RBAC.md`
   - `APPROVAL_MATRIX.md`
   - `ACCEPTANCE_CRITERIA.md`

Priority when interpreting project decisions:

```text
Direct Owner instruction
        ↓
AGENTS.md constraints
        ↓
Approved final documents
        ↓
Current implementation
        ↓
Unapproved suggestion or assumption
```

If two approved documents contradict one another, pause the affected work and report the exact files and sections in conflict.

---

## 3. Non-negotiable Working Rules

1. Do not change approved product decisions without explicit Owner approval.
2. Do not invent a missing business rule when the decision affects data, money, access, order state, or AI authority.
3. Do not mark a phase complete while its acceptance criteria are incomplete.
4. Do not claim a feature works without fresh verification evidence.
5. Do not add a dependency when an existing project capability covers the need.
6. Do not create duplicate components, endpoints, roles, or business rules.
7. Do not put mock data, debug bypasses, or development secrets into production paths.
8. Do not expose personal, payment, Driver, or internal finance data outside its access boundary.
9. Do not make AI the final authority for high-impact actions.
10. Do not modify `sources/` under any circumstance within normal project work.

When blocked by an unresolved decision, state:

- The exact decision required.
- The files or flows affected.
- The safest implementation boundary until a decision is available.

---

## 4. Product and Architecture Guardrails

### 4.1 Platform baseline

- Cak Ed V2 is an installable PWA.
- API versioning uses `/api/v1`.
- PostgreSQL is the primary database.
- Drizzle ORM is the database access layer.
- Cloudflare R2 stores files, photos, proof, and user assets.
- WhatsApp integration uses an abstraction layer and provider adapter.
- Notifications support in-app, WhatsApp, and push / PWA channels.
- Driver supports limited offline mode.

### 4.2 Layering

```text
Portal UI
  ↓
API /api/v1
  ↓
Application service
  ↓
Business rules / RBAC / approval / audit
  ↓
Repository / ORM
  ↓
PostgreSQL or approved external adapter
```

Business writes must pass through the application service and API contract. UI code must not write directly to the database.

### 4.3 WhatsApp boundary

WhatsApp is a notification and action channel. It is not the primary order database.

Required behavior:

- Customer portal creates the order in the database before opening or sending WhatsApp action.
- Admin or Driver may paste WhatsApp text into the application.
- AI converts pasted text into a structured draft.
- A human confirms the draft before the official order is created.
- Provider replacement must not require rewriting order or business services.

---

## 5. Order and Dispatch Rules

### 5.1 Entry points

The order engine supports three entry modes:

1. Customer portal.
2. Admin or Driver pasted WhatsApp order.
3. Driver self-input order.

All modes converge into one lifecycle and one audit trail.

### 5.2 Customer order

- Customer may continue as Guest.
- Customer login is optional and uses WhatsApp OTP.
- Customer portal orders start at `WAITING_ADMIN`.
- Admin reviews before dispatch.
- Checkout must show service / merchant, item, address, ongkir, reward / promo, payment, notes, estimate, and total before submit.

### 5.3 Driver assignment

- Admin may direct assign.
- Admin may request Driver confirmation.
- Admin may offer or broadcast to eligible Drivers.
- Offer timeout is 30 seconds by default, adjustable 15-120 seconds in Master Data (Owner decision, 12 Nov 2026; was 60 seconds).
- Assignment uses hybrid FIFO + distance + Driver status.
- Transaction locking must prevent two Drivers from winning one order.
- When dispatch is on, an order is offered in three rounds: Gacor drivers first (ON BID, including drivers already on the road; ongkir above Rp50.000 or light work such as Ojek and Ed Send; declining carries no queue penalty), then the STAY queue, then drivers rated 4.5 or more when nobody waits in the queue (a driver with exactly one running order first). Owner decision, 13 Nov 2026.
- There is no system maximum for active orders per Driver.

### 5.4 Driver status and progress

Driver status:

- `STAY`
- `ON PROGRESS`
- `BREAK`

Order progress:

```text
Accepted
→ Menuju Pickup
→ Tiba di Pickup
→ Pickup
→ Menuju Customer
→ Tiba di Customer
→ Completed
```

Rules:

- Driver updates progress manually.
- GPS does not automatically change order progress.
- GPS may be used as operational context and snapshot evidence.
- Pickup photo is optional.
- Delivery photo is optional.
- GPS is active while Driver is online, including STAY and ON PROGRESS.

### 5.5 Cancellation and fee

- Customer, Driver, and Admin may cancel according to lifecycle and authority.
- Cancellation reason must be structured.
- Reason `Lokasi tidak ditemukan` charges 100% of the order ongkir.
- The fee warning must appear before Customer confirmation.

---

## 6. Role and Access Guardrails

### 6.1 Owner / Super Admin

Owner / Super Admin controls:

- Master ongkir.
- Master layanan.
- Permission and role configuration.
- AI settings.
- Cross-business oversight.
- High-impact approval.

### 6.2 Admin Operasional

Admin Operasional may:

- Edit order.
- Change Driver.
- Cancel order.
- Override ongkir on an order.
- See order nominal.
- Dispatch and handle incidents.

Admin Operasional must not access full internal finance detail.

### 6.3 Admin Keuangan

Admin Keuangan may:

- View order detail required for finance.
- Update payment status.
- Correct Driver deposits.
- Run settlement.
- Approve refund.
- View Merchant, Driver, and Customer data required for finance.

Admin Keuangan must not change Owner-only master settings, permissions, or AI settings.

### 6.4 Driver

Driver may access:

- Own self-input orders.
- Assigned or accepted orders.
- Manual progress actions.
- Own income and deposits.
- Own documents, device, and sessions.

Driver must not change global prices, roles, permissions, or other users’ private data.

### 6.5 Merchant

Merchant may access only its own Merchant / outlet scope:

- Orders.
- Products.
- Categories.
- Availability.
- Operating hours.
- Branches.
- Promos.
- Ratings.
- Incidents.
- Staff access.
- Finance summary and settlement history.

Merchant must not access internal Cak Ed finance detail, global dispatch, global permission, master ongkir, or AI settings.

### 6.6 Customer

Customer may access only its own:

- Profile.
- Saved addresses.
- Orders.
- Payment history.
- Invoice history.
- Rewards.
- Promo history.
- Ratings.
- Support requests.

Customer must not see live Driver map. **Owner decision, 25 Sep 2026:** the original blanket "Customer must not see Driver phone number" restriction is overridden specifically for the assigned driver's own WhatsApp number on that customer's own order invoice page (a "Hubungi WhatsApp" contact button) — this is the one exception; §8.4's phone-number rule is updated to match. Customer performs the final submit for any order drafted by AI.

---

## 7. AI Operating Contract

### 7.1 AI access

Hermes must not access PostgreSQL or R2 directly. Hermes uses approved AI tools that call the Cak Ed API and application services.

```text
Hermes
  ↓
Approved AI Tool
  ↓
Cak Ed API / Service
  ↓
RBAC + business rule + approval check
  ↓
Audited action
```

### 7.2 Core agents

- Order Agent.
- Dispatch Agent.
- Operations Agent.
- Driver Agent.
- Customer Agent.
- Finance Agent.
- Fraud Agent.
- Report Agent.

### 7.3 Allowed behavior

AI may:

- Parse WhatsApp text into draft order.
- Offer and reassign Driver according to dispatch rules.
- Send reminders.
- Detect stuck order.
- Create incident.
- Escalate exception.
- Analyze finance and create settlement draft.
- Mark a matched transaction as reconciled when the matching rule passes.
- Flag abnormal activity.
- Apply temporary restriction when the approved fraud rule allows it.
- Answer Customer FAQ, find products, build cart, and prepare draft order.

### 7.4 Restricted behavior

AI must not independently:

- Transfer money.
- Approve or execute refund money movement.
- Ban a Driver or Customer permanently.
- Change tariff.
- Change commission.
- Change reward policy.
- Change permission.
- Change AI settings.
- Submit a Customer order without Customer confirmation.

### 7.5 AI action preview

Any high-impact action must expose:

- Target.
- Proposed action.
- Data that will change.
- Impact.
- Evidence / reason.
- Approve.
- Reject.

Every AI action and decision must be auditable as source `AI`, including the acting agent and tool.

---

## 8. Data, Security, and Audit Rules

### 8.1 Identity and sessions

- WhatsApp is the primary Customer identity signal.
- System creates internal `customer_id`.
- Customer login is optional.
- Each portal host takes only its own roles: `admin.` Owner/Ops/Finance, `driver.` Driver, `merchant.` Merchant. The customer host (`app.`) serves the marketplace and the public registration forms and offers no portal sign-in (Owner decision, 28 Sep 2026).
- Driver, Admin (Owner, Ops, Finance) and Merchant sign in with Google, using the email already registered to their account; Google never creates an account. Their OTP sign-in stays switched off behind `STAFF_OTP_LOGIN_ENABLED` and sensitive actions use a fresh Google login. When Google is unavailable, any portal user may sign in with username (registered email) and a password they set themselves; failures lock the account for a while (Owner decisions, 28 Sep 2026).
- Merchant registration is public and approved by Admin. One login is one Merchant: WhatsApp number, email and outlet name may not belong to any existing account, pending application or outlet, so a Driver registers as a Merchant with different contact data. One NIK registers as a Driver only once.
- Sessions are long-lived where appropriate.
- Device management and session revoke are required.
- Sensitive actions require the applicable verification step.

### 8.2 Deletion

- Important data uses soft delete.
- Financial transactions must not be hard deleted.
- Financial reversal uses `VOID` with audit trail.
- Audit history must remain available to authorized roles.

### 8.3 Audit minimum

Record at minimum:

- Actor.
- Action.
- Entity / object.
- Timestamp.
- Before / after change where relevant.
- Source: human, AI, or system.
- Request / correlation identifier where available.

Audit coverage includes order, Driver, finance, settings, user, role, permission, AI agent, and administrative actions.

### 8.4 Personal data

- Do not put sensitive Customer data into public URLs.
- Do not expose Driver phone numbers directly to Customer, except the assigned driver's own number on that customer's own order invoice page (Owner decision, 25 Sep 2026 — see §6.6). Never expose any other driver's number, and never put it in a public URL/query string.
- Limit Customer address and GPS data to the operational purpose that requires it.
- Do not log secrets, OTP values, payment credentials, or unnecessary personal data.

---

## 9. Frontend and UX Rules

1. Use the shared design tokens and component library.
2. Do not create arbitrary colors, spacing, button variants, or icon styles.
3. Use Plus Jakarta Sans and the approved Cak Ed brand palette.
4. Use medium rounded corners and subtle shadows.
5. Use outline icons when inactive and filled icons when active.
6. Admin uses collapsible sidebar; mobile uses bottom navigation + More.
7. Customer uses compact hero + service cards.
8. Customer marketplace uses category chips and advanced filter bottom sheet.
9. Customer cart uses a sticky cart bar.
10. Customer checkout is one page divided into clear sections.
11. Desktop tables become mobile cards unless technical comparison requires horizontal structure.
12. Modal is for confirmation or short action; drawer is for detail or quick edit.
13. Labels stay above inputs; hint text is not the only label.
14. Error uses inline field error and summary when multiple fields fail.
15. Empty state includes explanation and CTA.
16. Loading uses skeleton for content and spinner for short actions.
17. API errors are contextual and include retry.
18. Status is communicated with color, icon, and label.
19. Driver progress buttons are large and clear.
20. Run responsive QA on mobile, tablet, laptop, and wide desktop.

---

## 10. Backend and API Rules

1. Business writes are owned by the API and application service layer.
2. All endpoints follow the approved API contract and `/api/v1` versioning.
3. Validate RBAC before executing a command.
4. Validate business state before changing order lifecycle.
5. Use idempotency for retryable create / submit operations.
6. Use transaction locking for Driver offer acceptance. Inside a transaction, pass `tx` to every helper: a helper that asks the pool for a second connection locks up the whole app once the pool is full (tests/db-pool.test.ts).
7. Keep order lifecycle transitions explicit and auditable.
8. Do not infer payment success from a client-only state.
9. Do not infer Driver progress from GPS alone.
10. Keep external providers behind adapters.
11. Emit domain events only from valid state transitions.
12. Include correlation context in logs and audit entries.

---

## 11. Testing and Verification Rules

Every meaningful change must be verified at the appropriate level:

### 11.1 Unit and domain tests

- Pricing and region-based ongkir.
- Reward and promo conflict.
- Cancel fee for lokasi tidak ditemukan.
- Order state transition.
- FIFO / hybrid dispatch selection.
- Offer timeout (30 seconds by default).
- Multi-order Driver behavior.
- Settlement and reconciliation.
- RBAC and approval checks.

### 11.2 Integration tests

- Customer order to `WAITING_ADMIN`.
- WhatsApp draft to human confirmation.
- Admin offer to one Driver acceptance.
- Driver progress to completed order.
- Completed order to invoice and finance posting.
- Refund approval.
- AI tool to API service with audit.

### 11.3 UI verification

- Desktop and mobile shell.
- Loading, empty, error, retry, success, and permission states.
- Keyboard navigation and visible focus.
- Contrast and status labels.
- Sticky cart and sticky Driver action.
- No Customer live map.
- No exposed Driver phone number, except the assigned driver's own number on that customer's own order invoice page (§6.6, §8.4).

### 11.4 Completion evidence

Before reporting completion, provide evidence for:

- Test command and result.
- Build or typecheck result where applicable.
- Lint / format result where applicable.
- Relevant UI or responsive check.
- Changed files.
- Remaining known limitations.

Do not use “should pass”, “looks good”, or similar wording as a substitute for verification.

---

## 12. Change Control

### 12.1 Approved changes

An agent may proceed without extra approval when the change:

- Implements an already approved requirement.
- Fixes a defect without changing intended behavior.
- Adds tests or documentation for existing behavior.
- Refactors internally while preserving public contract and behavior.

### 12.2 Changes requiring Owner decision

Pause and request an Owner decision when a change would:

- Add or remove a role.
- Change access boundary.
- Change order status or lifecycle.
- Change fee, reward, commission, or refund rule.
- Add a new payment method.
- Change AI authority.
- Change service scope.
- Change source-of-truth behavior.
- Change a final sitemap, layout, wireframe, or approved technical contract.

### 12.3 Conflict report format

```text
CONFLICT
Affected files: <file and section>
Decision A: <exact current rule>
Decision B: <exact conflicting rule>
Impact: <data / UI / API / permission impact>
Required decision: <specific Owner choice>
```

---

## 13. Definition of Done for Agents

A task is complete only when:

- The requested scope is implemented or documented.
- The implementation matches the source-of-truth documents.
- No protected `sources/` file was changed.
- Access boundaries are enforced.
- Audit behavior is present for important actions.
- Loading, empty, error, retry, success, and permission states are covered where relevant.
- Tests or verification commands were run and evidence is available.
- Documentation status is updated.
- No incomplete marker, secret, debug bypass, or unexplained workaround remains.
- Any limitation is explicitly reported.

The agent must not mark a task complete merely because files were edited or a build command was started.

---

## 14. Current Documentation Status

```text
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

Current implementation:
- Phase 1 foundation implemented and running in production (app.caked.id).
- Migrasi PostgreSQL terverifikasi pada Postgres produksi dan pada database uji lokal; production API assembly: RUNNING.
- Gate Phase 1: ACCEPTED — acceptance record AC-PLAT-001..007 direkam 25 Sep 2026 (lihat ACCEPTANCE_CRITERIA.md §21), semua PASS.
- Gate Phase 2: dibuka secara retroaktif atas persetujuan eksplisit Owner, 25 Sep 2026 — implementasi domain Phase 2 (chat, dispatch, profil driver, broadcast, dll.) yang sudah berjalan di produksi sejak sebelum gate ini formal kini dianggap sah dilanjutkan.
- Phase 4 (Marketplace/Merchant) dimulai 26-27 Sep 2026: Portal Merchant (profil, cabang opsional, produk), region ongkir cabang (ditetapkan Admin), dispatch manual (Admin assign driver ke order tanpa driver, dispatch offer/broadcast otomatis tetap ditahan), dan Marketplace Customer penuh (discovery publik, quote, checkout, keranjang, filter kategori, upload bukti transfer) — semua PASS, lihat ACCEPTANCE_CRITERIA.md §21 batch 6.
- Kode Tahap 5 (Caddy host block + CORS untuk subdomain admin/driver/merchant.caked.id) sudah siap, backward-compatible penuh — menunggu Owner membuat 3 DNS record baru di Cloudflare sebelum live di production.
- 27 Sep 2026 (lanjutan): Order Masuk Merchant (baca order Marketplace miliknya + status persiapan sendiri, terpisah dari status order Admin/Driver), jam operasional cabang (jadwal harian, menutup checkout otomatis di luar jam, terpisah dari toggle tutup-sementara manual), dan Promo Merchant otomatis (persen/nominal tetap, tanpa kode, tanpa approval — keputusan Owner) — semua PASS, lihat ACCEPTANCE_CRITERIA.md §21 batch 7-8.
- 27 Sep 2026 (lanjutan lagi): varian produk penuh (ukuran/topping/add-on, AC-MER-002 penuh), Ringkasan Finance Merchant + biaya admin Rp500/transaksi (AC-MER-007, cakupan laporan — belum ada payout engine, keputusan Owner), dan sistem banner iklan berbayar Marketplace (AC-MER-009: Admin/Ops kelola opsi penempatan, Merchant ajukan + bukti transfer + konfirmasi wa.me, Admin verifikasi manual) — semua PASS, lihat ACCEPTANCE_CRITERIA.md §21 batch 9-11.
- 27 Sep 2026 (lanjutan lagi): rating Merchant dari Customer (AC-MER-010), Merchant menolak order masuk = dibatalkan langsung tanpa biaya (AC-MER-011), jam operasional per-hari-dalam-minggu (perluasan AC-MER-003, opt-in), settlement Merchant mingguan dengan saldo minus maksimal -Rp50.000 (perluasan AC-MER-007), dan promo gratis ongkir Merchant minimal Rp1000 (perluasan AC-MER-006) — semua PASS, lihat ACCEPTANCE_CRITERIA.md §21 batch 12.
- 27 Sep 2026 (lanjutan lagi): redesain Beranda Customer (grid semua layanan ala Gojek) dan halaman browse Marketplace (ala ShopeeFood, Opsi B dipilih Owner dari 2 mockup kanvas terpisah) — pencarian nyata, pintasan urutkan rating/terbaru, badge rating di kartu Merchant. Rekaman acceptance PERTAMA untuk AC-CUS-001/002 (keduanya PASS parsial — lihat batas cakupan di ACCEPTANCE_CRITERIA.md §21 batch 13).
- 28 Sep 2026: order mandiri Customer untuk Ed Bike/Ed Send/Ed Car (form sesuai WIREFRAMES_FINAL.md §9.5, harga dari wilayah tujuan, mulai WAITING_ADMIN tanpa Driver). Ed Car punya jadwal jemput opsional (`orders.scheduled_pickup_at`, migrasi 0035) — keputusan Owner: order biasa + jadwal, tanpa status baru. AC-CUS-008 PASS; asumsi harga/area yang perlu ditinjau Owner ada di ACCEPTANCE_CRITERIA.md §21 batch 14.
- 28 Sep 2026 (lanjutan): 16 poin perapian Portal Driver & Admin — tanpa overflow horizontal, hero ungu solid, OFF BID paksa 23:59, dresscode advisor foto absen (40% ungu = penuh) memengaruhi Profesionalitas, informasi Admin bergambar, peringatan/blokir saldo (≤Rp10.000 / ≤Rp7.000), QRIS top-up, konfirmasi sebelum menutup form + draf tersimpan, saran pelanggan dari 4 digit WhatsApp, multi-outlet + Pembelian per outlet, dan Validasi Barang Ed Send (tier dimensi/berat bisa diatur Admin). Lihat ACCEPTANCE_CRITERIA.md §21 batch 15 untuk bukti dan keputusan yang saya ambil sendiri. Poin 11 Owner yang kalimatnya terpotong ("...dan pada section Alamat...") dikonfirmasi Owner 11 Okt 2026: salah ketik, tidak ada maksud lain — tidak ada pekerjaan tersisa untuk itu.
- 28 Sep 2026 (lanjutan): tampilan Admin baru — kerangka Opsi A (lembut) dengan panel live operasional ala Opsi C (dipilih Owner dari 3 mockup kanvas): Dashboard baru (kartu ringkasan, peta live, perlu perhatian, order terbaru, antrean STAY, grafik) dan kerangka sidebar/bilah atas untuk semua halaman Admin. Isi halaman Admin lain belum didesain ulang. Lihat ACCEPTANCE_CRITERIA.md §21 batch 16.
- 28 Sep 2026 (lanjutan): bilah atas Admin berfungsi — pencarian global (order, pelanggan, driver), lonceng notifikasi realtime (Driver, Customer, Merchant, pendaftaran; polling 20 detik, unread per admin), dan Order manual (izin `orders.correct`, `source ADMIN_INPUT`, mulai WAITING_ADMIN); halaman Order dan Data Driver mendapat kartu ringkasan dan semua halaman Admin memakai gaya bersama baru. Lihat ACCEPTANCE_CRITERIA.md §21 batch 17.
- 28 Sep 2026 (lanjutan): Keuangan, Laporan, dan Master Data Admin disusun ulang menjadi tiga halaman hub (kartu ringkasan, daftar bagian bergrup, bagian aktif tersimpan di URL) tanpa perubahan izin; tautan lama tetap berfungsi. Lihat ACCEPTANCE_CRITERIA.md §21 batch 18.
- 28 Sep 2026 (lanjutan): login Driver dan Admin hanya lewat Google (keputusan Owner) — email harus sudah terdaftar, tautan Google dibuat otomatis saat login pertama, OTP email/WhatsApp untuk staf disembunyikan lewat flag `STAFF_OTP_LOGIN_ENABLED` (default mati; tetap aktif bila `GOOGLE_*` belum diisi), aksi sensitif memakai login ulang Google. Marketplace, invoice, dan riwayat Customer tidak berubah. Lihat ACCEPTANCE_CRITERIA.md §21 batch 19.
- 28 Sep 2026 (lanjutan): Merchant ikut masuk dengan Google; form pendaftaran Merchant publik dengan persetujuan Admin (satu login = satu Merchant; WhatsApp, email, dan nama outlet tidak boleh dipakai akun atau outlet lain; Driver boleh mendaftar Merchant dengan data berbeda); NIK driver hanya sekali (yang ditolak boleh mendaftar ulang); kata sandi cadangan (username = email terdaftar) bila Google bermasalah; nama halaman login per portal (Portal Admin/Driver/Merchant Cak Ed). Lihat ACCEPTANCE_CRITERIA.md §21 batch 20.
- 28 Sep 2026 (lanjutan): kolom wilayah menjadi dropdown bercari "Desa/Kelurahan" dari Master Ongkir (LAMKOT paling atas, daftar menyatu dengan kolom) pada pendaftaran driver dan merchant serta form order (Driver, Order manual Admin, Marketplace, Ed Bike/Send/Car). Lihat ACCEPTANCE_CRITERIA.md §21 batch 21.
- 29 Sep 2026: Owner bisa menambahkan akun Ops Admin/Finance Admin langsung (tanpa Owner kedua), memakai sesi elevated sebagai pengganti persetujuan dua-orang yang mustahil dipenuhi selagi hanya ada satu Owner. Jalur terpisah dari sistem governance `ai_action_requests`, yang tetap berlaku untuk perubahan akses lain begitu Owner kedua ada. Lihat ACCEPTANCE_CRITERIA.md §21 batch 27.
- 29 Sep 2026 (lanjutan): kolom status Aktif/Nonaktif untuk akun Ops Admin/Finance Admin, hanya bisa diubah Owner (sesi elevated), lewat jalur langsung yang sama; menonaktifkan langsung mencabut sesi aktif akun itu. Lihat ACCEPTANCE_CRITERIA.md §21 batch 28.
- 29 Sep 2026 (lanjutan): perbaikan tampilan — tombol "Coba lagi" di panel Akses Owner tidak lagi terjepit sempit saat pesan galat panjang (bug CSS lama pada `.notice`, ditemukan lewat fitur Tambah Admin). Lihat ACCEPTANCE_CRITERIA.md §21 batch 29.
- 29 Sep 2026 (lanjutan): suite tes penuh dipastikan 100% lulus — `rating_configs` kini punya baris bawaan dari `ensureMasterDefaults()` (sebelumnya hanya terbuat otomatis saat pertama dibuka lewat aplikasi), dan tes bulk-import yang mengubah sementara data bisnis bersama (komisi, biaya, rating, aturan keuangan) kini selalu mengembalikannya lewat try/finally walau gagal di tengah jalan. Lihat ACCEPTANCE_CRITERIA.md §21 batch 30.
- 29 Sep 2026 (lanjutan): perapian dari testing produksi langsung Owner — "Menu Lainnya" Admin tidak lagi menduplikasi item Bottom Navigation, panel "Akses Owner" pindah dari Profil Saya ke rute tersendiri di Menu Lainnya (dibatasi izin `owner.users.manage`), dan baris layanan di Master Data digabung jadi satu tombol "Ubah" (mencakup komisi). Galat pendaftaran driver yang dilaporkan Owner dijelaskan sebagai proteksi anti-duplikat yang disengaja (WhatsApp/NIK sudah dipakai driver aktif atau pengajuan PENDING), bukan bug — solusinya menolak pengajuan lama lewat Verifikasi Pendaftaran. Lihat ACCEPTANCE_CRITERIA.md §21 batch 31.
- 4 Okt 2026: dari testing Google login di driver.caked.id — bug nyata diperbaiki (redirect callback Google OAuth memakai `/login` yang tidak pernah terdaftar sebagai route halaman, menjawab JSON `NOT_FOUND` mentah; diubah ke `/`), pesan baru `APPLICATION_PENDING` untuk pelamar Driver/Merchant yang pengajuannya masih PENDING, driver tanpa riwayat sama sekali menampilkan "Belum ada rating" (bukan nilai netral, keputusan Owner — menggantikan desain "nilai netral tanpa data" sebelumnya), ikon SVG di seluruh aplikasi kini `display:block` (memperbaiki pergeseran kecil ke bawah dari pusat visualnya) dan ikon FAB "Order baru" diperbesar, serta foto selfie pendaftaran kini tampil sebagai foto profil Driver (bukan ikon inisial) di halaman Profil Saya. Lihat ACCEPTANCE_CRITERIA.md §21 batch 32.
- 4 Okt 2026 (lanjutan): enam temuan testing produksi lagi — Driver hanya bisa ON BID sekali per hari atas inisiatif sendiri (Admin tetap bisa override, keputusan Owner), form Order Baru Driver tidak lagi tumpang tindih Bottom Navigation (bottom nav disembunyikan di halaman itu + tombol Kembali baru), halaman invoice pelanggan dipercepat (query backend dan fetch branding+order frontend diparalelkan, sebelumnya berurutan), ikon "Unduh" (invoice, QRIS) tidak lagi salah pakai ikon "upload" (ditambahkan ikon `download` baru), dialog penjelasan notifikasi muncul otomatis sebelum izin browser di invoice pelanggan (keputusan Owner: dialog sendiri, bukan blokir akses), dan chat pelanggan tidak lagi tertutup otomatis ke halaman invoice setiap 30 detik (poll status lama tidak berhenti saat chat dibuka). Lihat ACCEPTANCE_CRITERIA.md §21 batch 33.
- 4 Okt 2026 (lanjutan): redesain tampilan 11 poin (Driver, Admin, Marketplace) — ditinjau lewat pratinjau HTML dulu sebelum dikerjakan sesuai permintaan Owner. Warna brand dipertahankan seperti sekarang (bukan diganti). Driver: tombol Order Baru duplikat di Riwayat dihapus, riwayat Saldo jadi satu baris tipis, badge warna di Profil. Admin: bottom nav 5 prioritas BERBEDA PER PERAN (Dashboard/Order/Driver & Operasional/Keuangan/Lainnya — gerbang `drivers.manage`/`settlements.read.all`, bukan `drivers.read.all`, karena Finance Admin juga punya izin itu untuk alasan lain), KPI Dashboard jadi monokrom (berlaku ke semua halaman yang memakai komponen sama, bukan cuma Dashboard & Order), filter desktop tidak melebar penuh di layar ≥1280px. Marketplace: bottom nav baru (Beranda/Kategori/Pesanan/Profil), **login Google untuk Pelanggan (fitur baru)** — beda dari Google Driver/Admin/Merchant karena BOLEH membuat akun baru sendiri tanpa persetujuan Admin, lewat tiket sekali-pakai untuk melengkapi nomor WhatsApp (wajib, Google tidak menyediakannya); email yang sama dengan akun Driver/Admin/Merchant lama dipakai ulang, tidak membuat akun ganda. **Reward gratis ongkir kini berlaku juga di Marketplace/Ed Bike/Send/Car** (keputusan Owner membalik keputusan 27 Sep 2026 yang sebelumnya membatasi hanya ke Driver self-input), dibatasi agar tidak melebihi ongkir setelah promo Merchant. Banner jadi carousel otomatis, kartu Top Rating diperbesar (foto Merchant sungguhan BELUM bisa — kolom `logo_asset_id` ada di skema tapi tidak pernah dipakai, gap nyata untuk dikerjakan terpisah bila Owner mau), kotak pendaftaran mitra jadi pill bergaris tepi lembut. Lihat ACCEPTANCE_CRITERIA.md §21 batch 34.
- 28 Sep 2026 (lanjutan): galat `RATE_LIMITED` saat segarkan halaman diperbaiki (berkas statis tidak lagi dihitung dalam batas laju global), daftar cabang Merchant untuk Admin kini berhalaman dan bisa dicari, dan parser AI memilih katalog yang relevan dengan chat; dua kegagalan tes lama tuntas. Lihat ACCEPTANCE_CRITERIA.md §21 batch 22.
- 28 Sep 2026 (lanjutan): batasan per subdomain — driver./merchant./admin.caked.id masing-masing hanya menyajikan dan menerima masuk perannya sendiri, app.caked.id untuk marketplace serta pendaftaran driver/merchant (`/daftar/driver`, `/daftar/merchant`) dengan tautan ke caked.id, dan caked.id (profil publik) menuju semua pendaftaran; ditambah jaring pengaman halaman kosong. Lihat ACCEPTANCE_CRITERIA.md §21 batch 23.
- 28 Sep 2026 (lanjutan): Caddy kini memeriksa `/health/live` (bukan `/health/ready`) sehingga kegagalan latar belakang (notifikasi, penutupan harian, disk) tidak lagi mematikan seluruh website, dan memberi halaman pemulihan yang terbaca saat aplikasi benar-benar tak terjangkau. Lihat ACCEPTANCE_CRITERIA.md §21 batch 24.
- 28 Sep 2026 (lanjutan): OTP WhatsApp dibekukan sepenuhnya lewat flag `WHATSAPP_OTP_ENABLED` (bawaan mati); Riwayat Order Customer menjelaskan alternatifnya (link invoice), notifikasi WhatsApp lewat antrean tidak ikut dibekukan. Lihat ACCEPTANCE_CRITERIA.md §21 batch 25.
- 28 Sep 2026 (lanjutan): Customer melihat riwayat pesanannya dari link invoice (link lama yang masih berlaku ikut berlaku), dibatasi ke pemilik pesanan pada link itu, tanpa alamat jalan, dengan batas laju dan audit; menggantikan login OTP WhatsApp yang dibekukan. Lihat ACCEPTANCE_CRITERIA.md §21 batch 26.
- 6 Okt 2026: API key Hermes (role `REPORT_READER`, kuota harian, masa berlaku 90 hari, dashboard Owner di "Akses API Hermes") dan laporan harian 05.00 WIB (angka murni dari `buildDailyReport`, dikirim lewat WhatsApp; laporan lengkap untuk Owner/Finance, laporan operasional tanpa angka uang untuk key API) — **diverifikasi langsung di produksi 11 Okt 2026**: dashboard menunjukkan key "Hermes Finance" Aktif, terakhir dipakai 11 Okt 2026 05.00, dan Owner mengonfirmasi pesan WhatsApp laporan harian memang sampai.
- 7 Okt 2026: delapan perbaikan/verifikasi — peta Live Tracking kosong (createLiveMap kini menunggu event 'load'/'error' MapLibre, timeout 10dtk, fallback ke denah SVG bila gagal, root cause: sebelumnya "siap" diklaim sebelum style termuat), 5 pesan WhatsApp otomatis ke driver (top-up, klaim TF, perubahan data) kini bisa diedit Owner lewat sistem template yang sama dengan Invoice/Chat, placeholder "0" diterapkan di Cek Ongkir, thumbnail produk Merchant diperbaiki (kolom grid 48px vs thumbnail 56px), tes end-to-end baru membuktikan dengan order nyata: tingkatan biaya per satuan (Ed Send), Bike/Car melewati Pesanan Diambil DAN Tiba di Customer (bukan cuma satu langkah — detail yang baru diketahui), dan pembulatan ongkir ke atas Rp1.000 konsisten di kelima layanan.
- 11 Okt 2026: bug tampilan ditemukan saat memeriksa langsung dashboard Akses API Hermes — progress bar di dalam tabel (kolom "Kuota hari ini", "Dibandingkan driver teratas" di Laporan Performa) kosong total di layar sempit karena `.ce-progress` tanpa lebar eksplisit kolaps jadi 0px sebagai flex item kartu-HP. Diperbaiki dan **sudah di-deploy ke produksi**, dikonfirmasi langsung di admin.caked.id (bar sekarang terisi 3% sesuai data 1 dari 30).
- 11 Okt 2026 (lanjutan): digabung 4 commit yang 2 hari tidak ter-push dari `~/cak-ed-dev` (dikerjakan Owner langsung di VPS lewat `opencode`, baru ditemukan saat meninjau item 15) — Audit Phase 2 Acceptance (laporan 214 baris, `reports/PHASE2_ACCEPTANCE_VERIFICATION.md`), **upload logo & foto depan Merchant** (`PATCH /merchant/profile/photos`, publik lewat `/public/merchants/:id/photos/:kind`, tampil di Marketplace — mengisi gap `logo_asset_id` yang lama tercatat di Next), dan registry AI agent (`ai_agents` + seed 8 agent inti + "Developer Agent" di luar runtime, dokumentasi-only, `allowedTools`/`allowedRoles` kosong). Digabung lewat `git merge` (konflik otomatis teratasi di `ui.css`), ditambahkan test untuk upload foto Merchant (sebelumnya tanpa tes sama sekali), 494 test lulus, dan **sudah di-deploy ke produksi** termasuk migrasi 0049 (tabel `ai_agents` baru). Owner menegaskan rencana ke depan: sinkron dua arah antara pengerjaan lokal (Claude Code) dan VPS (Hermes + Telegram) — keduanya harus saling terintegrasi, bukan dua cabang terpisah.
- 11 Okt 2026 (lanjutan lagi): profil Hermes `finance` (VPS, di luar repo ini) ternyata memakai toolset `hermes-cli` — akses penuh (terminal, file write, browser, process_manage), bukan read-only seperti niat aslinya. Dikunci ke toolset `safe` (tanpa terminal/file/browser/process_manage); dicoba jalankan ulang manual dan tetap sukses menghasilkan narasi yang sama (tugas ini memang tak pernah butuh tool apa pun).
- 11 Okt 2026 (lanjutan lagi): empat temuan testing produksi Owner — dialog Klaim TF tidak lagi macet di "Memuat rekening…" tanpa penjelasan saat belum ada rekening bertipe Klaim TF aktif (pesan jelas + error handling yang sebelumnya tidak ada); bukti transfer pelanggan per order kini tampil di dialog klaim TF (sebelumnya hanya bukti pembayaran Admin ke driver yang tampil, dan baru setelah dibayar); kartu KPI di Order/Keuangan/Laporan bisa diklik ke bagian terkait; tab baru "Riwayat Saldo Driver" (gabungan semua driver, filter tanggal) dan filter rentang tanggal bebas + rincian per hari di Laporan Omset. Saat verifikasi ditemukan bug tambahan: `hub.select()` yang dipanggil dari kartu KPI memuat data tapi panelnya tetap tersembunyi di layar sempit (hanya baris daftar bagian sendiri yang membuka `is-detail`) — dipindah ke dalam `select()` agar berlaku untuk semua pemanggil, termasuk kartu lama di Keuangan yang diam-diam punya bug yang sama. 496 test lulus, **sudah di-deploy dan diverifikasi langsung di admin.caked.id** (dialog klaim, feed saldo gabungan, filter tanggal Omset 5-6 Okt, dan klik kartu KPI semua dicoba langsung).
- 12 Okt 2026: lima temuan testing produksi Owner lagi, halaman Pelanggan dan Dashboard Admin (PR #8, merged). Pelanggan (4 perbaikan): pencarian WhatsApp format lokal (`0812...`) tidak pernah cocok karena nomor tersimpan `+62...` — helper baru `phoneSearchDigits()` (`src/shared/security.ts`) dipakai juga untuk mengganti logika serupa yang punya bug identik di `orders/service.ts` (type-ahead Driver) dan `dashboard/feed.ts` (pencarian global bilah atas); baris daftar dirampingkan jadi 2 baris (detail lengkap pindah ke popup, pola `ce-list-item`/`ce-tappable-row`); "Lihat order" jadi popup berisi SEMUA order pelanggan itu lewat filter `customer_id` baru di `admin/orders` (sebelumnya pencarian berdasarkan nama — berisiko salah ambil pelanggan lain senama); opsi baru `closeAlign: 'left'` pada `openDialog()` dipakai hanya di dua popup baru ini. Dashboard (1 perbaikan): mobile dijadikan pola hub (`renderHub`, sama dengan Keuangan/Laporan/Master Data) — KPI tetap selalu terlihat, 4 bagian lain (Operasional langsung, Order & antrean, Grafik & analitik, Keuangan & lainnya) jadi satu-baris-per-bagian; polling peta live diperbaiki agar berhenti saat pindah bagian hub (bukan cuma pindah halaman) — sebelumnya memeriksa host seluruh halaman, sekarang memeriksa elemen canvas peta itu sendiri. Tidak ada data/menu yang dihilangkan. 516/516 test lulus; tervalidasi Playwright (tinggi halaman pas 1 layar, polling live berhenti benar dikonfirmasi 16 detik tanpa panggilan API baru). Lihat ACCEPTANCE_CRITERIA.md §21 batch 36.
- 12 Okt 2026 (lanjutan): 6 temuan dari audit frontend read-only (bukan dari testing Owner) — semua diperbaiki. (1) Interval carousel banner Marketplace (`marketplace.ts`, `bannerStrip()`) tidak pernah dibersihkan saat pindah halaman — sekarang berhenti sendiri begitu elemen carousel lepas dari dokumen, pola yang sama dengan `admin-live.ts`/`admin-dashboard.ts`. (2) Toggle ON BID Driver (`driver-bid.ts`, `switchOnBid()`) bisa macet tanpa pesan apa pun bila `GET driver/home` gagal — sekarang dibungkus `withBusy` sehingga koneksi yang tidak stabil (paling sering dialami Driver) menampilkan toast dan mengembalikan tombol ke keadaan semula. (3) Checkout Marketplace dan form Ed Bike/Send/Car tidak validasi field wajib sebelum submit (`novalidate` + tombol biasa, langsung `post()` ke API) — disamakan dengan pola yang sudah konsisten di `admin-order-create.ts`/`register.ts`/`driver-order-form.ts`: tombol `type="submit"`, event `submit` pada form, ringkasan `role="alert"`, tiap field wajib kosong ditandai "Wajib diisi." dan fokus ke yang pertama. (4) Tidak ada code-splitting antar portal — `app.ts` meng-import tiga shell (Admin/Driver/Merchant) secara statis, sehingga browser driver.caked.id/merchant.caked.id ikut mengunduh seluruh modul Admin yang tidak pernah dipakainya (aplikasi ini ESM asli tanpa bundler — `tsc` lalu disalin apa adanya — sehingga `import` statis benar-benar memicu fetch jaringan untuk seluruh graf modul yang di-import, bukan sekadar nama simbol); diganti `await import(...)` dinamis per shell berdasarkan `kind`. (5) Format tanggal diimplementasi ulang di beberapa file alih-alih memakai `ui/format.ts` yang sudah ada, dan sebagian kehilangan `timeZone: 'Asia/Jakarta'` (risiko tanggal salah hari bagi pengunjung di luar WIB) — `admin-connections.ts` dan satu pemakaian di `marketplace.ts` (jadwal jemput Ed Car, gaya sama persis) diganti memakai `dateTime()` bersama; tiga pemakaian lain yang gayanya sengaja beda (daftar Pesanan, dua `shareLinkRow` kedaluwarsa invoice) cukup ditambah `timeZone` yang hilang tanpa mengubah tampilannya. (6) Warna `#3c3747` ditulis langsung di 6 selector `ui.css`, bukan lewat token `--text-secondary` yang nilainya identik — diganti `var(--text-secondary)`, murni konsistensi (kontras tidak berubah, sudah lolos AA). Diverifikasi: typecheck/lint/build bersih, 516/516 test lulus (database test direset dulu — database lama menumpuk state dari `weekly-attendance.test.ts` yang bikin satu test gagal di percobaan pertama, bukan regresi dari perubahan ini), dan Playwright: carousel banner tidak crash 4 detik setelah pindah halaman (lewat 1 interval penuh), validasi Ed Bike menandai 6 field + fokus ke field pertama, toggle ON BID menampilkan toast error dan kembali aktif saat API gagal, dan ketiga shell (Admin/Driver/Merchant) tetap boot bersih lewat dynamic import tanpa error konsol. Lihat ACCEPTANCE_CRITERIA.md §21 batch 37.
- 12 Okt 2026 (lanjutan lagi): dua permintaan Owner sekaligus. **(1) Cache master data** (ongkir, komisi, konfigurasi rating) — `loadPricingContext()` (`pricing/context.ts`) menjalankan 6 query setiap quote harga, dan `config()` rating dibaca ulang di setiap perhitungan skor, padahal keduanya hampir selalu sama dengan request sebelumnya. Cache in-process (`src/shared/cache.ts`, TTL 30 detik sebagai jaring pengaman, satu proses Node saja di produksi jadi tidak perlu Redis) ditambah invalidasi eksplisit di SETIAP jalur tulis yang disusuri satu per satu: 8 fungsi `master/service.ts`, jalur bulk-import 'rates' (raw batched write yang tidak lewat fungsi service biasa), dan `setConfig` rating (dipakai juga sheet bulk-import 'rating'); sheet bulk-import lain sudah otomatis tercakup karena menulis lewat fungsi `master/service.ts` yang sama. `tests/pricing-cache.test.ts` membuktikan pembacaan BERIKUTNYA langsung dapat nilai baru (sengaja diverifikasi dengan mematikan sementara satu panggilan invalidate dan memastikan test gagal, baru dikembalikan). Ditemukan dan diperbaiki saat proses ini: satu test lama (`orders.test.ts`) mengubah `setupCharges` lewat raw DB write yang melewati API — tidak pernah realistis di produksi (§10.1), diubah ke `PATCH /admin/setup-charges` supaya cache ikut ter-invalidasi seperti di produksi. **(2) Animasi transisi halaman** di semua portal — perpindahan menu sebelumnya instan (`replaceChildren` tanpa transisi), terasa patah terutama setelah submit form. Satu class CSS bersama (`.ce-route-enter`, fade + translateY 220ms, token baru `--motion-page`) dipasang di SATU titik sentral per jalur navigasi: `router.ts` (berlaku otomatis ke Admin/Driver/Merchant, ketiganya pakai router yang sama) dan `marketplace.ts` (helper baru `mountPage()` menggantikan 9 pemanggilan `mount(root!, ...)` langsung, berlaku ke semua halaman Customer). `prefers-reduced-motion` sudah jadi aturan global di `ui.css` sebelumnya, jadi otomatis ikut dihormati. Tombol submit (`withBusy`, dipakai semua form) diganti dari `visibility:hidden` instan ke `opacity` dengan transisi, plus `transition: color` ditambahkan ke `.ce-btn`. Diverifikasi: typecheck/lint/build bersih, suite backend 520/520 (database test direset dulu; perubahan animasi murni CSS/frontend, tidak menyentuh backend), dan Playwright membuktikan `animation-name: ce-route-fade-in` 220ms muncul pas perpindahan rute Admin maupun Marketplace, serta tombol submit menunjukkan `is-busy`+`disabled` saat proses lalu berpindah halaman normal. Lihat ACCEPTANCE_CRITERIA.md §21 batch 38.
- 12 Okt 2026 (lanjutan lagi): audit round 2 (fokus aksesibilitas mendalam + responsive tablet/wide-desktop, terpisah dari audit round 1/batch 37) — 8 temuan, semua diperbaiki, PLUS satu bug CSS serius yang ditemukan tidak sengaja saat verifikasi: baris `.ce-doc-open` di `ui.css` punya nilai `width: 100` yang terpotong (tanpa `%;` dan `}` penutup) — browser menelan **seluruh ~75 baris CSS setelahnya** sebagai bagian dari rule yang sama (termasuk `.ce-paste-field`, `.ce-hero-balance`, `.ce-queue-you`/`.ce-queue-row`, `.ce-location-box`, `.ce-store*`, `.ce-product-grid/card`, `.ce-cart-float`, `.ce-variant-group`, dst. — semuanya diam-diam TIDAK PERNAH diterapkan browser sejak baris itu rusak). Baris duplikat/rusak dihapus (versi bersihnya sudah ada tepat di bawahnya); dikonfirmasi lewat `document.styleSheets` sebelum/sesudah bahwa seluruh selector yang tadinya hilang kini terdaftar, dan screenshot antrian STAY Driver membuktikan badge "Anda" kini benar-benar tampil sebagai pill berwarna (sebelumnya pasti teks polos tanpa gaya). Delapan temuan audit: (1) nilai KPI meluber di breakpoint tablet 768-1279px (`overflow-wrap`/`word-break` sebelumnya cuma ada di media block ≤767px, dipindah ke rule dasar `.ce-kpi-value`). (2) Marketplace tidak punya batas lebar kontainer sama sekali di desktop lebar (`.ce-marketplace` baru, `max-width:480px` sama seperti shell Driver). (3) Tabel Admin di lebar tablet tidak punya petunjuk visual bahwa kolom kanan (Total/Aksi) bisa di-scroll — ditambah "scroll shadow" CSS murni (gradient yang `background-attachment: local`/`scroll` berlapis) di `.ce-data-wrap`. (4) `address-suggest.ts` (saran alamat) belum bisa dinavigasi keyboard (Arrow/Enter/Escape) — disamakan dengan pola `region-combobox.ts` yang sudah ada (role=combobox, aria-activedescendant). (5) Jarak aman tombol submit form Order Baru Driver terhadap sticky bar totalnya cuma ~4px dari 150px padding — diukur ulang dengan Playwright (klaim audit "~110px" TIDAK terbukti, tapi 4px tetap terlalu tipis), dinaikkan ke 190px. (6) Tiga badge oranye (`.ce-map-pin-queue`, `.ce-photo-index`, `.ce-queue-you`) pakai teks putih di atas `--brand-accent` (~2.17:1, gagal WCAG AA) — diganti `--brand-on-accent` (~4.77:1, lolos), token yang sama yang sudah dipakai benar oleh `.ce-hero-code`. (7) Panel lonceng notifikasi Admin (`admin-topbar.ts`) kurang `aria-modal` dan tidak memindah fokus saat dibuka — ditambah `aria-modal="true"`, fokus otomatis ke item pertama saat dibuka, dan Tab/Shift+Tab kini memutar di dalam panel (tidak kabur ke halaman di belakangnya); Escape (sudah ada) tetap menutup dan mengembalikan fokus ke lonceng. (8) Tombol "Order manual" kehilangan nama aksesibel di lebar mobile karena labelnya `display:none` — ditambah `aria-label="Order manual"` langsung di tombol. Diverifikasi: typecheck/lint/build bersih, suite backend 520/520 dari database test yang direset dan dimigrasi ulang (satu kegagalan `weekly-attendance.test.ts` di percobaan sebelum reset adalah pola flakiness lama dari state menumpuk, bukan regresi), dan Playwright membuktikan tiap fix secara terpisah: rasio kontras terukur 4.77:1 untuk ketiga badge, panel notifikasi mendapat fokus awal + Tab/Shift+Tab terbukti memutar di dalam panel + Escape mengembalikan fokus ke lonceng, dan tombol Order manual tetap bernama "Order manual" bagi pembaca layar walau labelnya tersembunyi secara visual di 390px. Lihat ACCEPTANCE_CRITERIA.md §21 batch 39.

- 12 Okt 2026 (lanjutan lagi): audit keamanan backend pertama (3 subagent paralel: RBAC/batas akses, integritas keuangan/otoritas AI, keamanan data/autentikasi/injeksi) — 3 bug nyata ditemukan dan diperbaiki, semua diverifikasi dengan test yang "bergigi" (dibuktikan gagal sebelum fix, lulus sesudahnya). **(1) Rate limit per-IP bisa dilewati total** — `TRUST_PROXY=true` (docker-compose.prod.yml) membuat Fastify mempercayai SELURUH rantai header `X-Forwarded-For`, termasuk entri yang bisa diisi bebas oleh klien; karena Caddy (satu-satunya yang bisa menjangkau `app`, yang tidak membuka port publik sendiri) menambahkan alamat asli ke AKHIR header alih-alih menggantinya, satu mesin bisa memutar nilai XFF palsu di setiap request dan membuat setiap pembatasan per-IP (login, OTP, guard spam pendaftaran Merchant) menghitungnya sebagai identitas berbeda-beda — dibuktikan: 130 request spoofed menghasilkan 0 dari limit (seharusnya ada yang kena 429). Diganti ke `TRUST_PROXY=uniquelocal` (`src/config/env.ts` kini menerima string CIDR/preset, bukan cuma boolean) — hanya mempercayai hop dari rentang privat RFC1918 (jaringan Docker tempat Caddy berada), sehingga XFF palsu di awal rantai diabaikan dan alamat asli (yang ditambahkan Caddy, tak bisa dikendalikan klien) yang dipakai. **(2) Data NPWP/profil perusahaan bisa dibaca sesi mana pun** — `GET /admin/reports/company-profile` (`src/modules/reports/service.ts`) cuma memanggil `authenticate()` tanpa pengecekan permission sama sekali, beda dari semua endpoint laporan lain yang mewajibkan `settlements.read.all`; dibuktikan: sesi Driver bisa membaca NPWP (200, bukan 403) sebelum fix. Ditambahkan `requireAccess(principal)` yang sama seperti endpoint saudaranya. **(3) 3 jenis foto bukti tidak bisa diakses siapa pun (termasuk Admin)** — dispatcher akses file bersama (`readFile()` di `src/modules/drivers/service.ts`, dipakai SATU-SATUNYA jalur untuk semua foto bukti di seluruh aplikasi) tidak mengenali 3 `ownerType` yang sudah ditulis modul lain: `DRIVER_REFUND_REQUEST` (bukti transfer refund driver, finance/refunds.ts), `PAYROLL_SLIP` (bukti bayar gaji, hr/payroll.ts), `STAFF_SHIFT_COMPLAINT` (foto bukti/penyelesaian komplain shift, hr/attendance.ts) — ketiganya selalu 404 untuk SEMUA peran sejak fitur-fitur itu dibuat; bug ketersediaan (bukan kebocoran), tapi berarti Finance Admin/Owner tidak pernah benar-benar bisa melihat bukti yang mereka sendiri upload. Ditambahkan 3 cabang baru mengikuti pola yang sama (permission admin ATAU pemilik data). Tiga temuan lain diperiksa dan BUKAN bug kode — butuh keputusan Owner, didokumentasikan di "Next" di bawah, bukan diputuskan sendiri (AGENTS.md §2 aturan #2). Diverifikasi: typecheck/lint/build bersih, suite backend 524-526/526 lulus (2-4 kegagalan tersisa murni karena waktu uji bertepatan tengah malam WIB — pesan error menyebut eksplisit "before 01:00 WIB catch-up window" dan "previous business day" di `health.test.ts`/`marketplace.test.ts`, tidak menyentuh modul yang diubah sama sekali, dikonfirmasi dengan menjalankan ulang di luar jendela waktu itu).

- 13 Okt 2026: link pendaftaran Driver/Merchant kanonik di subdomain sendiri — `driver.caked.id/daftar` dan `merchant.caked.id/daftar` sebagai URL kanonik baru untuk pendaftaran publik, menggantikan `app.caked.id/daftar/driver`/`/daftar/merchant` sebagai link utama yang dibagikan ke calon mitra. Murni aditif: tautan lama tetap berfungsi persis seperti sebelumnya (host dengan kind salah, mis. `driver.caked.id/daftar/merchant`, tetap redirect ke `app.`, tidak pernah menampilkan form bukan miliknya), tanpa perubahan Caddy/CORS/DNS/migrasi karena infrastruktur subdomain sudah hidup sejak batch 23. Diverifikasi: typecheck/lint/build bersih, `tests/portal-hosts.test.ts` 7/7 lulus lewat PostgreSQL lokal. Lihat ACCEPTANCE_CRITERIA.md §21 batch 42.
- 13 Okt 2026 (lanjutan): 4 perbaikan form pendaftaran Driver dari testing produksi Owner — Jenis kelamin jadi tombol enum (bukan dropdown), "Tahun pembuatan" motor kini wajib diisi (frontend + backend), section "Rekening (opsional)" dihapus dari pendaftaran (driver yang sudah terverifikasi tetap bisa mengisinya lewat jalur self-service yang sudah ada, baru tampil di Data Driver setelah disetujui Admin), dan field tanggal diberi `appearance:none` supaya tidak lagi lebih sempit dari field lain (kuirk widget native WebKit). Diverifikasi: typecheck/lint/build bersih, `tests/drivers.test.ts` 11/11 lulus; full suite 539/542 lulus, 3 kegagalan tersisa dikonfirmasi flaky/tidak terkait (modul lain, lulus saat diisolasi atau diulang tanpa perubahan kode). Lihat ACCEPTANCE_CRITERIA.md §21 batch 43.
- 13 Okt 2026 (lanjutan lagi): foto KTP di form pendaftaran Driver kini wajib (sebelumnya opsional, frontend + backend); semua label field/judul card/teks tombol di form pendaftaran Driver dan Merchant disamakan ke Title Case (tiap kata diawali huruf kapital) — hint/kalimat penjelasan sengaja tetap sentence case; `capitalize:true` (auto title-case saat blur, pola yang sudah ada) ditambahkan ke field teks bebas yang belum punya (`region_name` Driver & Merchant, `contact_reference` Merchant). Diverifikasi: typecheck/lint/build bersih, 3 file test terkait 33/33 lulus; full suite 540-541/542 lulus di dua kali jalan, satu-satunya kegagalan (`weekly-attendance.test.ts`) pola flakiness lama yang sudah didokumentasikan sejak batch 37, tidak terkait perubahan ini. Lihat ACCEPTANCE_CRITERIA.md §21 batch 44.
- 18 Okt 2026: pertanyaan wajib baru "Apakah Pernah Gabung Delivery Lokal / Ojek Online?" di form pendaftaran Driver (tombol Pernah/Tidak di bawah Foto KTP) — bila "Pernah", muncul kolom wajib "Sebutkan Nama Delivery Lokal / Ojek Online Nya"; bila "Tidak", kolom itu hilang dan tidak wajib. 2 kolom nullable baru di `driver_applications` (migrasi `0058`), murni untuk screening satu kali oleh Admin saat review — sengaja tidak dibawa ke profil `drivers` yang berkelanjutan. Diverifikasi: typecheck/lint/build bersih, `tests/drivers.test.ts`/`google-staff-login.test.ts`/`merchant-applications.test.ts` 33/33 lulus; full suite 541/542, satu-satunya kegagalan (`weekly-attendance.test.ts`) pola flakiness lama yang sama, tidak terkait. Lihat ACCEPTANCE_CRITERIA.md §21 batch 45.
- 18 Okt 2026 (lanjutan): CI/CD disatukan ke `main` (`ci.yml`/`production.yml` sebelumnya cuma ada di `migration/vps-source-20261016-195308`, jadi trigger otomatis `staging.yml` tidak pernah bisa menyala — PR #24, plus PR #25 fix pre-existing bug `tests/step-up.test.ts` yang baru ketahuan karena ini CI run pertama repo ini). Trigger otomatis dibuktikan menyala lewat push verifikasi. **Staging (`https://staging.caked.id`) berhasil dihidupkan pertama kalinya** setelah menemukan dan memperbaiki 4 masalah berurutan di VPS (`.env.production` tidak pernah dibuat, `docker compose` butuh flag `--env-file` eksplisit, nilai kosong `VAR=` di template env ditolak validasi `.optional()`, `POSTGRES_PASSWORD` cuma berlaku saat volume pertama kali diinisialisasi) — detail lengkap di `docs/CICD.md` §Status verifikasi, diverifikasi langsung dari browser Owner (`/health/live` merespons normal lewat HTTPS). `.env.production.example` diperbaiki supaya deploy berikutnya tidak kejebak hal yang sama. Lihat ACCEPTANCE_CRITERIA.md §21 batch 46.
- 20 Okt 2026: branch `migration/vps-source-20261016-195308` (kode VPS: parser order dua tahap/KelontongAI, `orders.parties_snapshot`, dll.) digabung ke `main`, dan staging kini men-deploy `main` (keputusan Owner: satu branch untuk staging dan produksi). Fitur "Pernah gabung delivery lokal / ojek online?" ternyata dibuat dua kali secara paralel (`platform_*` di main, `previous_delivery_*` di VPS); kode memakai `platform_*`, dan migrasi `0061` menyamakan kolom di database mana pun serta menyalin jawaban lama. `production.yml` diperbaiki (gerbang staging mencocokkan SHA yang benar-benar di-deploy, login GHCR lewat `sudo` + token workflow, `APP_IMAGE` di compose). Dua tes yang sudah gagal di branch VPS dituntaskan: parser draf tidak lagi menjadikan sisa chat ("ya, bayar cod. WA ...") atau nama wilayah saja sebagai alamat tujuan (AC-OPS-009), dan **keputusan Owner 20 Okt 2026: penerima dan detail barang Ed Send tidak wajib** (aturan VPS dipakai, tes lama disesuaikan). Smoke test lokal lewat browser: 29 halaman Admin (Owner/Ops/Finance, desktop dan HP), 5 halaman Driver, Marketplace, dan form pendaftaran memuat tanpa galat. Kolom `previous_delivery_*` yang tersisa dari duplikasi itu dihapus lewat migrasi `0062` (20 Okt 2026; jawaban sudah disalin ke `platform_*`). CI kini menjalankan seluruh tes termasuk tes database (Postgres 16 service, PR #32).
- 12 Okt 2026 (lanjutan lagi): empat keputusan Owner dari audit keamanan 12 Okt 2026 dieksekusi semua. **(1) Lantai -Rp50.000 settlement Merchant otomatis — diklem.** `runWeeklyMerchantSettlement` (`src/modules/finance/merchant-settlement.ts`) kini meng-clamp `balanceAfter` ke -50000 persis seperti jalur koreksi manual, dengan `note` yang mencatat berapa yang "dihapuskan" saat terjadi klem (mis. "Lantai saldo -Rp50.000 diterapkan otomatis; Rp200 tidak tercatat di saldo."). **Ditemukan saat implementasi: tanpa klem, proses ini sebenarnya lebih parah dari dugaan audit awal** — `merchants.balance_amount` sudah punya CHECK constraint DB `>= -50000` sejak lama (tidak diketahui audit pertama), jadi upaya menulis saldo lebih minus dari itu bukan "diam-diam lolos" tapi **crash dan rollback transaksi batch MINGGUAN UTUH** (satu merchant bermasalah membatalkan settlement SEMUA merchant minggu itu) — dibuktikan langsung dengan membalik fix dan melihat `PostgresError: violates check constraint`. **(2) Endpoint Customer membatalkan order sendiri — dibangun penuh** (backend + UI). `POST /api/v1/customer/orders/:id/cancel` + `GET /api/v1/customer/order-cancel-reasons` (`src/modules/orders/service.ts`/`routes.ts`) — pakai `requireCustomerIdentity` (bukan `requireOwnCustomer`) supaya Guest checkout ikut bisa membatalkan, sama seperti saat checkout sendiri; `cancelInTx` kini menerima `by.type: 'CUSTOMER'` (skema `cancel_reasons.allowed_actors` ternyata SUDAH default `'CUSTOMER,DRIVER,ADMIN'` sejak awal — cuma endpoint-nya yang tidak pernah dibuat). UI: halaman "Pesanan Saya" Marketplace (`src/web/marketplace.ts`) dapat tombol "Batalkan" pada order aktif, dialog alasan + peringatan biaya dinamis sebelum konfirmasi (AGENTS.md §5.5), pola identik dialog cancel Driver/Admin yang sudah ada. **(3) Elevated session untuk 3 approval finance — diwajibkan.** `reviewDeposit`/`claims.review`/`refunds.review` (`src/modules/finance/service.ts`/`claims.ts`/`refunds.ts`) kini memanggil `authorize(..., true)` sama seperti `settlements.adjust`; UI Admin (`admin-finance.ts`) ditambah `friendlyError()` di ketiga dialog supaya Admin Keuangan yang kena `ELEVATION_REQUIRED` diarahkan ke "Profil Saya" alih-alih melihat pesan error mentah. **(4) AI governance gateway — dibangun duluan sebelum dibutuhkan.** Modul baru `src/modules/ai/governance.ts` + tabel baru `ai_action_proposals` (migrasi 0056, terpisah dari `ai_action_requests` yang sudah dipakai untuk jalur dual-control RBAC manusia — kolomnya mewajibkan `users.id`/`sessions.id` yang tidak dipunyai actor AI, jadi tidak dipakai ulang supaya dua alur tidak tercampur): `authorizeAiTool()` menegakkan `allowedTools` registry (celah yang ditemukan audit — sebelumnya nol kode yang memeriksa ini), `proposeAiAction()` auto-authorize untuk tool yang sudah di daftar aman AGENTS.md §7.3 (kosong hari ini karena semua tool di registry 8 agent memang sudah masuk §7.3, dikonfirmasi ulang satu per satu) atau mengantre PENDING untuk tool di `AI_TOOLS_REQUIRING_APPROVAL` (set kosong, siap diisi begitu ada tool §7.4 sungguhan), `decideAiAction()` Owner-only (permission baru `owner.ai_actions.approve`) + elevated. Halaman Admin baru "Aksi AI" (`owner-ai-actions.ts`, menu Pengaturan) menampilkan keenam field wajib §7.5 (Target, Aksi diusulkan, Data berubah, Dampak, Bukti, tombol Setuju/Tolak) — diverifikasi lewat Playwright penuh termasuk validasi catatan wajib. `writeAudit`/`writeAuditBatch` (`src/shared/audit.ts`) diperbaiki sekalian: sebelumnya TIDAK PERNAH bisa menghasilkan `actorType: 'AI'` sama sekali (hanya SYSTEM/USER/ANONYMOUS) meski §8.3 mewajibkan "Source: human, AI, atau system" — celah murni di helper bersama, tidak berubah perilaku untuk pemanggil manapun yang sudah ada (tidak ada yang pernah memakai `source: 'ai'` sebelumnya). Diverifikasi: typecheck/lint/build bersih, suite backend **540/540 lulus bersih** (database direset+dimigrasi ulang, tanpa satu pun kegagalan — termasuk migrasi baru), setiap fix dibuktikan "bergigi" (test sengaja dibalik dulu, dipastikan gagal persis sesuai skenario, baru dikembalikan), dan Playwright membuktikan dialog batal Customer (peringatan biaya 100% utk Lokasi tidak ditemukan, hilang utk alasan gratis) serta dialog Aksi AI (semua field §7.5 tampil, validasi catatan wajib) bekerja end-to-end.
- 20 Okt 2026: keputusan Owner poin 4 — Owner menunjuk Driver aktif menjadi Ops Admin dan/atau Finance Admin pada login yang sama (satu akun, dua portal): `POST/DELETE /api/v1/owner/staff-accounts/:user_id/roles[/:role_code]` (izin `owner.users.manage`, sesi elevated, alasan wajib, audit `role.assigned`/`role.revoked`; peran Driver tidak berubah, OWNER tidak bisa diberikan lewat jalur ini). Tampilan mengikuti host (driver.caked.id memuat Portal Driver, admin.caked.id memuat Portal Admin) dan Profil menampilkan tautan pindah portal; daftar Pengguna Owner kini bisa dicari (nama/email). Dites di `tests/staff-accounts.test.ts`.
- 20 Okt 2026 (poin 1): verifikasi pendaftaran driver kini punya status Interview dan Training. Ops mengirim undangan interview dengan satu klik (`POST /api/v1/admin/driver-applications/:id/interview`, jadwal + lokasi, pesan WhatsApp dari template `DRIVER_INTERVIEW_INVITE` yang bisa diedit Owner, audit `driver_application.interview_invited`; pendaftar berstatus Interview tetap terblokir dari pendaftaran ganda). Saat disetujui, Ops memilih mulai sebagai Training atau Aktif (`initial_status`, bawaan API ACTIVE); driver berstatus `TRAINING` bekerja seperti Aktif (keputusan Owner: top-up, ON BID, absen, menerima order; `OPERATIONAL_DRIVER_STATUSES` di `drivers/status.ts`), tetapi dibebaskan dari iuran, denda harian/mingguan, BPJSTK, dan tidak mendapat reward (tutup hari tetap mengakhiri shift-nya), status hanya menandai tahap awal, dan Ops mengaktifkannya dari Data Driver (`PATCH /admin/drivers/:id`, tanpa sesi elevated). Migrasi `0063`. Lokasi interview berupa kolom panjang (maks 500 karakter) dengan isian bawaan alamat resmi Kantor Cak Ed Delivery (Jl. Sunan Giri Gang Beringin Indah no 3, Tumenggungan, Lamongan + tautan peta, Owner 20 Okt 2026); mengirim ulang undangan ke pendaftar berstatus Interview meminta konfirmasi dulu. Dites di `tests/drivers.test.ts`.
- 20 Okt 2026 (poin 3): masuk dengan kata sandi kini menerima email terdaftar, Nama Stay (`drivers.username`, unik tanpa membedakan huruf besar/kecil), atau nomor WhatsApp terdaftar (`POST /auth/password/login` memakai field `identifier`; `email` lama tetap diterima; salah identitas dijawab sama seperti salah kata sandi). Data Driver mendapat kolom dan pencarian Nama Stay, Ops dapat mengubahnya lewat Kelola akun (`PATCH /admin/drivers/:id`, `username`), dan Antrean Stay driver menampilkan Nama Stay bila ada. Dites di `tests/password-login.test.ts` dan `tests/drivers.test.ts`.
- 20 Okt 2026 (poin 5): driver tidak bisa OFF BID selama masih ada order aktif (`DRIVER_HAS_ACTIVE_ORDERS`, berlaku untuk toggle sendiri dan absen pulang; Admin dan penutupan harian tidak terhalang). Pada penutupan 23.59 order yang masih terbuka diselesaikan otomatis sebelum total hari, iuran, dan reward dihitung (`orders/auto-complete.ts`): status COMPLETED, komisi dipotong normal, pembayaran dianggap sudah diterima (VERIFIED), invoice FINAL, audit `order.auto_completed` sumber system, kolom `orders.auto_completed_at` (migrasi `0064`) dan label "Selesai otomatis" di daftar Order Driver serta daftar/detail Order Admin (keputusan Owner). Notifikasi invoice WhatsApp ke pelanggan tidak dikirim untuk order selesai otomatis. Dites di `tests/finance.test.ts`.

- 21 Okt 2026 (poin 19): kolom Tipe tarif di form order Driver/Order manual Admin dan Cek Ongkir disarankan otomatis dari Master Ongkir (asal dan tujuan sama-sama NO LAMKOT → NO LAMKOT dengan kolom Rute; selain itu LAMKOT, ongkir dari region tujuan); pilihan manual tetap bisa diubah. Dites di `tests/tariff-suggest.test.ts`.
- 21 Okt 2026 (poin 17/18 tahap 1): Ed Shop punya dua charge terpisah — Jumlah Item (jumlah jenis produk; Rp per item mulai item ke-N, aturan `service_quantity_tiers.kind='ITEM'`, diatur di Master Data > Satuan dan tarif jumlah, migrasi `0065`) dan Jumlah Order (total kuantitas dalam satuan, tingkatan rasio yang sudah ada). Kolom Jumlah Item ada di form Shop, popup Pesanan diambil, dan Cek Ongkir; keduanya tampil sebagai baris terpisah di invoice. Tahap 2 dikerjakan di baris berikutnya. Dites di `tests/pricing.test.ts` dan `tests/pickup-details.test.ts`.
- 21 Okt 2026 (poin 17/18 tahap 2): satu order bisa memuat dua layanan (Ed Food + Ed Shop) — tiap tempat di Marketplace punya `service_code` (kolom `order_items.service_code`, migrasi `0066`; disimpan juga di `pickupSnapshot`). Ongkir tetap satu dari layanan order; charge jumlah order/jumlah item dihitung terpisah per layanan dengan tingkatan satuannya sendiri (`QuoteInput.parts`, `PricingRules.partTiers`, `loadServiceTiers`) lalu dijumlahkan, tampil sebagai baris terpisah berlabel layanan di invoice. Dihitung ulang saat pickup (`settleOrderCharges`). Ed Send + Ed Shop belum termasuk; estimasi di form pesanan masih memakai layanan utama. Dites di `tests/pricing.test.ts` dan `tests/pickup-details.test.ts`.
- 21 Okt 2026 (poin 26): driver ON BID tanpa order yang posisi terakhirnya di luar radius geofence area (Master Data > Jam operasional & geofence) tetap ON PROGRESS — bukan STAY dan tidak masuk antrean; masuk kembali ke radius → STAY (antrean dari belakang, `staySince` baru). Dihitung di `isOutsideGeofence`/`operationalState` (`drivers/operations.ts`), dipicu `syncDriverState` setiap laporan lokasi (`reportLocation`) dan saat ON BID. Tanpa geofence aktif atau tanpa posisi terkirim dianggap di dalam radius (tidak menghukum GPS mati). Berlaku terlepas dari flag `enforced` (flag itu hanya untuk absensi). Dites di `tests/driver-status.test.ts`.
- 21 Okt 2026 (poin 23): Collect data outlet Food/Shop. Admin menunjuk driver collector + fee per outlet (Admin > Driver > Collector Outlet; kolom `drivers.data_collector` / `collector_fee_amount`, migrasi `0067`). Driver collector melihat kartu Collect di Beranda dan mengirim data wajib: foto tampak depan, titik lokasi (GPS), WhatsApp outlet, region ongkir (harus ada di master ongkir), foto menu opsional (`outlet_submissions`, `src/modules/catalog/collector.ts`). Admin (`catalog.manage`) menyetujui → outlet masuk master `outlets` (kolom baru `whatsapp_number`) dan fee snapshot saat kirim langsung masuk saldo driver (entri ledger `COLLECTOR_FEE`, tanpa klaim terpisah — keputusan Owner 21 Okt). Ditolak = tanpa fee, alasan wajib. `COLLECTOR_FEE` dihitung bersama reward di biaya (`rewardExpenseOf`). Dites di `tests/outlet-collector.test.ts`.
- 12 Nov 2026 (dispatch, perintah Owner): order berstatus WAITING_ADMIN (portal pelanggan, Marketplace, Order manual) ditawarkan otomatis ke antrean STAY satu per satu, terlama dulu (`src/modules/orders/dispatch.ts`, tabel `order_offers`, kolom `orders.dispatch_state`, migrasi `0088`). Saklar Aktif/Tidak Aktif di Master Data > Dispatch Order Ke Driver (`app_settings.order_dispatch`, bawaan mati; waktu tawar bawaan 30 detik (keputusan Owner 12 Nov 2026, menggantikan 60 detik di §5.3), jumlah driver bawaan 3). Saat aktif, order ditawarkan tanpa menunggu tinjauan Admin (§5.2 berlaku lagi saat saklar mati). Driver: popup penuh layar dengan bunyi dan hitung mundur, konfirmasi sebelum menolak; menolak atau mengabaikan 2 kali sehari turun ke urutan terbawah antrean. Tidak ada yang mengambil: Ops Admin mendapat popup dengan antrean STAY, atau rekomendasi driver yang sedang jalan (alamat sama, sejalan, terdekat, jumlah order aktif). Menerima penawaran memakai jalur yang sama dengan Tugaskan Driver (`assignInTx`, mode `OFFER_ACCEPTED`) sehingga antrean ikut sinkron. Pelanggan melihat animasi maskot "Mencari Driver". Batas platform: PWA tidak bisa membuka popup di atas aplikasi lain; di luar aplikasi driver mendapat notifikasi yang harus diketuk. Dites di `tests/order-dispatch.test.ts` dan `scripts/dispatch-smoke.mjs`.
- 13 Nov 2026 (Gacor, perintah Owner): badge Gacor untuk driver pilihan (`drivers.gacor_since`, migrasi `0089`). Menu Admin Driver > Gacor (`/driver/gacor`, `src/modules/drivers/gacor.ts`): tab Daftar (tambah/hapus, izin `drivers.manage`), Rekomendasi (driver reguler 5 besar jumlah order atau omset ongkir 30 hari, bisa Terima atau Abaikan 30 hari), Performa (Baik atau Perlu Evaluasi dari rating, jumlah order, pembatalan; penurunan tetap keputusan admin). Urutan penawaran dispatch: Gacor dulu, lalu antrean STAY, lalu rating >= 4,5 (`order_offers.tier`, `offerNext` di `dispatch.ts`). Badge dan nama emas berkilau di Beranda driver dan kartu driver pelanggan, dengan ikon (i) penjelasan. Dites di `tests/driver-gacor.test.ts` dan `scripts/gacor-smoke.mjs`.
- 22 Des 2026: Merchant bisa membuat promo lagi dari formulirnya (`POST /merchant/promos` menolak `null` yang dikirim formulir untuk isian opsional kosong), dan nilai awal pilihan berbentuk tombol kini tampak terpilih (Jenis Diskon, Status Buka Sementara, dll.). Ditemukan saat merekam video tutorial Merchant. Dites di `tests/marketplace.test.ts`.
- 22 Des 2026 (keputusan Owner): PIN Verifikasi Tambahan berlaku 12 jam sejak dimasukkan ("cukup sekali sehari"), sama untuk Owner, Admin OPS, HRD, dan Finance; ini menggantikan "berlaku selama sesi" (24 Sep 2026) dan tidak lagi hangus bersama token akses. Mengubah email, kata sandi, tautan Google, atau PIN sendiri butuh PIN dari 10 menit terakhir. Aturannya hanya di `src/modules/auth/elevation.ts`. Portal tidak pernah meminta PIN hanya karena sebuah halaman dibuka: aksi yang membutuhkannya membuka satu popup di tempat, lalu lanjut sendiri (`src/web/ui/step-up-gate.ts`). PIN atau kata sandi salah untuk orang yang sudah masuk dijawab 422, bukan 401, karena 401 berarti sesi habis dan mengeluarkan akun.
- 22 Des 2026: semua yang menunggu keputusan staf muncul dan hilang seketika di semua layar yang terbuka. Daftar antrean dan siapa yang memutuskan ada di `src/modules/dashboard/queues.ts` (`GET /admin/queues`, juga dipakai Dashboard); sinyalnya topik realtime `review`, dikirim dari `writeAudit` untuk jenis catatan di `REVIEWED_RECORDS` (`src/shared/audit.ts`). Antrean baru: tambahkan di kedua tempat itu, di lonceng (`dashboard/feed.ts`), dan di peta menu `src/web/ui/waiting.ts`. Daftar di layar memakai `createListLoader` (`src/web/ui/list-loader.ts`) bersama `liveRefresh`. Dites di `tests/review-queues.test.ts`, `tests/waiting-counts.test.ts`, `tests/list-loader.test.ts`, dan `scripts/verification-smoke.mjs`.
- 23 Des 2026 (audit Charge Hujan, permintaan Cak Ed): hujan kini dibaca dari satelit Himawari-9 milik NOAA (`src/modules/weather/rain-satellite.ts`), menggantikan prakiraan Open-Meteo yang meleset dan hanya boleh dipakai nonkomersial. Hujan dicek di setiap langkah order, bukan hanya saat halaman dibuka; hasilnya tetap saran, driver yang menyalakan (satu ketukan bila satelit mencatat hujan, foto kamera bila belum) dan Admin yang memutuskan. Foto menyimpan jam, titik GPS, catatan satelit, dan penilaian AI (sumber `AI`, hanya saran). Ikut diperbaiki: charge tunggu naik dan foto nota pelanggan hilang saat charge hujan diubah. Aturan dan angka ketepatannya di `docs/CHARGE_HUJAN.md`. Dites di `tests/charge-hujan.test.ts` dan `tests/rain-satellite.test.ts`.

Next:
- `production.yml` belum pernah sukses sampai akhir — login GHCR kini memakai pola staging (PR #27); run pertama atas izin Owner 20 Okt 2026.
- Acceptance ID Phase 2 individual (lihat ACCEPTANCE_CRITERIA.md bagian Customer/Driver/Admin/dst.) tetap harus dijalankan dan dicatat statusnya satu per satu — dibukanya gate tidak membuat kriteria itu otomatis PASS.
- Gap Merchant yang tersisa: AC-MER-008 (staff Merchant sengaja ditahan, Fase 1 satu akun pemilik).
- Deploy produksi (`docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build`) sudah menjalankan service `migrate` yang mengeksekusi migrasi lalu `seed` (`ensureMasterDefaults`) otomatis, jadi default baru (biaya admin Merchant Rp500, reason `MERCHANT_REJECTED`) terisi sendiri saat deploy — tidak perlu `db:seed` manual di VPS. `db:seed` manual hanya relevan di lingkungan lokal/dev, yang tidak menjalankan service `migrate` itu.
- Akses `merchant.caked.id` (Tahap 5): kode sudah 100% siap (Caddyfile + CORS `MERCHANT_ORIGIN` sudah ada) — tinggal Owner membuat DNS record `merchant.caked.id` di Cloudflare mengarah ke VPS yang sama, lalu isi `MERCHANT_DOMAIN=merchant.caked.id` dan `MERCHANT_ORIGIN=https://merchant.caked.id` di `.env.production`, lalu deploy ulang. Tidak ada perubahan kode yang diperlukan.
- Reward Customer kini berlaku di Marketplace dan Ed Bike/Send/Car juga, tidak lagi terbatas ke `DRIVER_SELF_INPUT` — keputusan 27 Sep 2026 dibalik oleh Owner pada 4 Okt 2026 (lihat ACCEPTANCE_CRITERIA.md §21 batch 34).
- ~~Foto Merchant (logo/menu) belum bisa ditampilkan~~ — **selesai**: upload logo & foto depan sudah bisa sejak 11 Okt 2026 (lihat entri 11 Okt di atas). ~~Foto menu per-produk masih belum ada~~ — **ternyata sudah lengkap sejak 5 Okt 2026** (catatan "belum ada" di sini sebelumnya salah/basi, baru ditemukan dan dikoreksi 12 Okt 2026): skema (`merchant_product_photos`, sampai 9 foto), API (`GET/POST/DELETE /merchant/products/:id/photos`, publik via `/public/merchant-products/:id/photos/:id`), editor foto di form produk Merchant (`merchant-variants.ts`, label "Utama" di foto pertama), dan tampilan kartu produk Marketplace semuanya sudah terpasang dan diuji (`tests/product-variants.test.ts`, 8/8 PASS, diverifikasi ulang segar 12 Okt 2026).
- Redesain tampilan Marketplace bergaya Gofood/ShopeeFood/GrabFood: **selesai** (27 Sep 2026, Opsi B ala ShopeeFood dipilih Owner) — lihat ACCEPTANCE_CRITERIA.md §21 batch 13. Ed Bike/Send/Car di Beranda kini membuka form order mandiri Customer (28 Sep 2026, batch 14).
- Dua batas tetap yang berulang kali dilampaui data uji lokal (`LIMIT 200` cabang Merchant di daftar Admin dan `LIMIT 150` katalog parser AI) sudah diganti: daftar cabang kini berhalaman dan bisa dicari, katalog parser diurutkan menurut relevansi dengan chat (28 Sep 2026, batch 22).
```

Owner telah menyetujui pembukaan gate Phase 2 (25 Sep 2026); pekerjaan domain Phase 2 dapat dilanjutkan, dengan acceptance ID-nya tetap direkam satu per satu.

<!-- ngodingpakeai:skill:start -->
# NgodingPakeAI — Codebase Sync

NgodingPakeAI is the **project-memory and codebase-context layer** for AI coding agents.
It does NOT replace you — it gives you organized project memory and safe codebase
context through its CLI. When the user asks to **connect, index, or sync** this
repository with NgodingPakeAI, follow this skill.

> The CLI is the security gate. It decides what may leave the machine. You operate
> it; you never upload files yourself or call the HTTP API directly.

## Prerequisites
- Node.js available (the CLI runs via `npx ngodingpakeai …`).
- Workspace ID: `4f432b52-26f7-4ddc-bf79-cc432364e856`
- An access token starting with `ngpk_`. Provide it via the `NGODINGPAKEAI_TOKEN`
  environment variable (preferred) or the `--token` flag on `connect`.
  Create one at https://www.ngodingpakeai.com/settings (API keys). Synced content is viewable at https://www.ngodingpakeai.com/workspace/4f432b52-26f7-4ddc-bf79-cc432364e856.

## How sync works (one mode — YOU write the summaries)
NgodingPakeAI never uploads or stores raw source code. Instead **you**, the
agent, write short natural-language summaries of the code — locally, where you
already have file access — and the CLI uploads only file metadata + those
summaries. The server embeds them for semantic search and codebase chat, then
rolls them up into canonical repository/app/package docs. Every generated doc
keeps the exact contributing file paths and commit as source metadata.

## Existing codebase? The summary sync builds the pending plan for you
There are two safe entry points for an existing codebase:
- When this skill was installed from a Wiki/workspace page, the **Workspace ID
  above is the exact target**. Connect this repo to that workspace and do not
  choose a default workspace, create a new one, or follow another workspace
  link.
- When onboarding starts without a workspace target, the web app prepares an
  empty workspace with one **pending baseline plan** before the agent connects.

After the final summary sync, the
server reads the docs it just built and works BACKWARDS to produce the planning
documents — a PRD, then fitur and sub-fitur — describing the app **as it already
is**. Those fitur are created with status `done` and **no tasks**, because the
code for them already exists.

This means a user with an existing project does NOT have to write a PRD by hand.
They connect, sync once, and the workspace is populated.

## Project started from a template (`ngodingpakeai create`)
When the user began from a template in the web app, the copied prompt ran
`npx ngodingpakeai create --token …`. That command already downloaded the
source, made the first git commit, wrote `.ngodingpakeai/config.json`, and
installed this skill. In that case:
- **Skip `connect`.** The workspace, plan, and repo exist on the server and are
  bound by the config file. Never create another workspace for this folder.
- **Run the project's own setup first.** Templates ship their setup instructions
  (`AGENTS.md` "first prompt" section and/or `.agents/skills/*/SKILL.md`, e.g.
  `starter-setup`). Follow them to install dependencies, prepare the local
  database, and start the dev server — before working any task. Explain each
  step in plain language; the user may never have run a project before.
- The forked plan already describes what the template contains (fitur marked
  `done`). New work comes from the plan's planned fitur via `task next`.
- Commit after each completed task so the user always has a known-good state
  to return to. If something breaks, run `npm run doctor` (or the template's
  equivalent) and the dev-server logs before changing code.

## Reverse state transitions
The server owns the reverse state. Advance it by completing the CLI sync flow;
never edit the database, call the HTTP API directly, or invent a separate state
command. The expected transitions are:

- `waiting`: the prepared plan is waiting for the repository connection or first metadata pass.
- `syncing`: the CLI has started a sync run; wait for `sync` to complete.
- `awaiting_summaries`: `sync --plan` completed, but the agent still needs to write the requested summaries.
- `building_wiki`: the final `sync` uploaded summaries successfully and the server is rebuilding repository documentation.
- `running`: the wiki is ready and the server is generating the reverse PRD and feature inventory.
- `done`: the reverse plan is populated; its features describe existing code and have no implementation tasks.
- `error`: the server could not build the reverse plan; show the printed workspace/plan link and ask the user to retry from the web UI.

For a prepared reverse plan, `sync --plan` moves the flow toward
`awaiting_summaries`; writing `summaries.json` and running the final
`sync` moves it toward `building_wiki`. The server then advances the state
to `running` and `done` asynchronously. Run `status` after sync to confirm
the upload and report the exact link printed by the CLI, but do not poll or
manually mutate reverse state from the agent.

What you must do about it:
- The pending plan row exists before sync starts, but its CONTENTS take ~1–6
  minutes (the server is writing the PRD and reading out the fitur). The CLI
  prints the workspace link — **give that link to the user** and tell them the
  plan is still being assembled. Do not wait/poll for it, and do not re-run sync
  to "make it finish".
- This reverse bootstrap happens ONLY for the prepared pending plan in its
  reserved workspace. If the skill above contains a real Workspace ID from an
  existing Wiki page, keep the sync in that exact workspace; do not redirect it
  to the reserved/default workspace.
- Never try to build the PRD or fitur yourself through the CLI. The server does
  it from the summaries you already wrote.

## Instructions — the sync loop
1. `npx ngodingpakeai doctor` — check environment + connectivity.
2. `npx ngodingpakeai connect --workspace 4f432b52-26f7-4ddc-bf79-cc432364e856 --token "$NGODINGPAKEAI_TOKEN"` — link this repo to the workspace (first time only).
3. `npx ngodingpakeai sync --plan` — detects repository apps/packages, scans + uploads file METADATA (paths/hashes only), then writes `.ngodingpakeai/pending.json`: the list of new/changed files that need summaries (already curated — lockfiles/fixtures/barrels are excluded, so no wasted effort).
4. **Write the summaries.** Read each file in `pending.json` and produce `.ngodingpakeai/summaries.json` (format below). Only files in the pending list — unchanged files keep their existing summaries.
5. `npx ngodingpakeai sync` — validates and uploads summaries only. It FAILS with a list if any pending file is missing a summary (fix and re-run; `--allow-missing` skips them only if the user says so). **This final summary pass CLOSES the cycle** — run it only when every task is done (see hard rule 6). The earlier `sync --plan` metadata pass never closes a cycle.
6. `npx ngodingpakeai status` — confirm; then report to the user: files indexed/summarized, warnings, and the exact plan link printed by the CLI. Its canonical shape is `/workspace/<workspaceId>?plan=<planId>`. Do not guess either id.

## summaries.json format
A FLAT JSON object keyed by file path — no wrapper, no `version`, no `files` array:
```json
{
  "src/server/services/plan.service.ts": {
    "summary": "Service layer untuk plan/PRD: CRUD, chat persistence, kompaksi riwayat.",
    "sections": [
      { "symbol": "planService.createPlan", "startLine": 1, "endLine": 120,
        "summary": "Membuat plan baru dari jawaban onboarding; alokasi slug unik." }
    ]
  }
}
```
Field names are exact: `summary`, `sections[]`, and inside a section `symbol` (NOT `symbolName`), `startLine`, `endLine`, `summary`. `sections` is optional.

Rules for good summaries:
- **Bahasa Indonesia**, 1–3 kalimat per summary. Sebut nama simbol, route, dan tabel yang relevan — itu yang membuat pencarian akurat.
- Every summary (file-level AND section-level) must be **10–2000 characters**; the CLI rejects anything outside that before uploading.
- Jelaskan peran file dalam app/package-nya serta interface yang dibentuk (route, API, event, export, worker) bila ada. Ringkasan ini menjadi bukti untuk dokumen kanonis, bukan dokumentasi per-folder.
- `sections`: bagi file per fungsi/kelompok logis dengan rentang baris nyata. File kecil boleh tanpa `sections` sama sekali.
- Do NOT put file hashes anywhere. The CLI computes them itself while scanning — they appear in neither `pending.json` nor `summaries.json`. If you edit a file after summarizing it, just run `sync --plan` again.
- **NEVER paste code, credentials, connection strings, or API keys into a summary.** Describe behavior, don't quote source.

`pending.json` (written by `sync --plan`) is `{ repo, generatedForCommit, files: [{ path, reason, language, size }] }` — `reason` is `new` | `changed` | `needs_summary`. Summarize exactly the paths it lists.

## Hard rules — do not violate
1. Use the CLI for everything. Do not upload files yourself or call the HTTP API directly.
2. Raw source code must never leave the machine — the CLI only uploads metadata + your summaries, and the server rejects/strips anything else.
3. Never put secrets in summaries. Never read or print `.env*` files.
4. Respect `.gitignore` and `.ngodingpakeaiignore`. If the CLI blocks a file, do not bypass it.
5. Always report the sync summary and https://www.ngodingpakeai.com/workspace/4f432b52-26f7-4ddc-bf79-cc432364e856. Only pass on links the CLI actually printed — never assemble one from an id yourself.
6. **For active implementation plans, run the final `sync` ONLY when every task is done — never mid-cycle.** The final summaries pass closes the cycle, rebuilds the wiki, and records a wiki version. `sync --plan` is metadata discovery only and is safe. A prepared reverse baseline plan has no tasks, so its first summary sync is the entry point.
7. **Workspace targeting is fixed.** Use the exact Workspace ID embedded above and the repo's `.ngodingpakeai/config.json`. Never infer a workspace from a plan, account default, URL, or another agent session. If the server reports a workspace conflict or the target looks wrong, STOP and ask the user; never retry with another workspace ID.

## Command reference
| Command | Purpose |
| --- | --- |
| `npx ngodingpakeai doctor` | Verify environment, token, and connectivity. |
| `npx ngodingpakeai connect --workspace <id> --token <ngpk_…>` | Link the repo to a workspace. |
| `npx ngodingpakeai status` | Show connection + last sync state. |
| `npx ngodingpakeai sync --plan` | Upload metadata + write `pending.json` (files needing summaries). |
| `npx ngodingpakeai sync` | Validate + upload `summaries.json`. Fails if pending summaries are missing. |
| `npx ngodingpakeai sync --if-changed` | Skip instantly when HEAD commit is already synced (cheap for loops/CI). |
| `npx ngodingpakeai index` | Local scan preview only (no upload). |
| `npx ngodingpakeai plan get <planId>` | Print a plan's PRD (project context) before working its tasks. |
| `npx ngodingpakeai task next --plan <planId>` | Serve the SINGLE next task to work (full prompt inline), page-ordered & frontend-first. The main loop; `--json` to script. |
| `npx ngodingpakeai task get <ref>` | Fetch a task's title + plan/feature context (no per-task prompt or description; combine with the PRD + your code reading). |
| `npx ngodingpakeai task start <ref>` | Mark a task in-progress (status: doing). |
| `npx ngodingpakeai task complete <ref>` | Mark a task done. |
| `npx ngodingpakeai task fail <ref> "<reason>"` | Report a task stuck/failed with a reason. |
| `npx ngodingpakeai task reset <ref> "<reason>"` | Put a task back to `todo`; a `done` task asks for confirmation. **Only when the user asks.** |
| `npx ngodingpakeai disconnect` | Unlink the repo. |

> `<ref>` is a task reference: either the readable path `<plan>/<feature>/<task>`
> (e.g. `tokoku/autentikasi/buat-form-login`, as shown by `task next`) or the
> task's UUID. Both resolve to the same task — prefer the readable path.

## What the workspace can do after sync
- **A plan built from the code** (first sync of an empty workspace): PRD + fitur + sub-fitur describing what already exists, so the user can plan the NEXT change against it instead of starting from a blank page.
- **Codebase chat**: the user asks questions about their codebase in the web app; answers cite `path:line` from your summaries.
- **Canonical docs**: one repository overview, one overview per meaningful app/package, plus one interface/user-flow document for each app when applicable. They are rebuilt from summaries, with source paths + commit stored as metadata.
- Semantic + symbol search over the whole index; feature → file mapping.
- "Continue project" guidance based on what's already implemented.

## Working on tasks (assigned via a `<task>` block)
When the user hands you a task — usually by pasting a block like:

```
Work on NgodingPakeAI task:

<task identifier="manajemen-konten/transaksi/buat-tabel-transaksi-migrasi">
<title>Buat tabel transaksi & migrasi</title>
<feature>Manajemen Konten</feature>
</task>
```

Use the `identifier` as the `<ref>` below (readable path; the task's UUID also
works). Drive it through the CLI — do NOT guess the work from the title alone:

1. `npx ngodingpakeai task get <ref>` — read the task's `title` + its feature/plan
   context. Figure out the work from the `title`, the PRD (`plan get`), and your
   own reading of the codebase (there's no per-task prompt or description).
2. `npx ngodingpakeai task start <ref>` — mark it in-progress before you begin.
3. Do the work. First explore the existing code & conventions, then follow them.
   Stay within the task's scope — don't invent files/libraries outside the stack.
4. When done: `npx ngodingpakeai task complete <ref>`.

### If you get stuck (don't go silent)
If you can't finish — blocked, missing info, repeated failure — REPORT it instead
of stalling:

```
npx ngodingpakeai task fail <ref> "alasan singkat: apa yang nge-block & sudah coba apa"
```

This flips the task to `failed` and records your reason so the human can unblock
it. Reporting a clear blocker is success, not failure.

### Putting a task back to `todo` (reset) — only when the USER asks
A task can be sent back to `todo` so it can be picked up fresh later:

```
npx ngodingpakeai task reset <ref> "alasan singkat kenapa dibalikin"
```

This clears the "already pulled" mark and appends your reason to the task's log —
the earlier log lines stay, so the history of what was tried is preserved.

**Never reset a task on your own initiative.** Do it ONLY when the user explicitly
asks (e.g. "balikin task ini ke todo", "reset task itu", "batalin yang lagi
dikerjain"). Do not reset to escape a task you find hard — if you're blocked, use
`task fail` and explain. Resetting a `done` task reopens finished work, so the CLI
will show the task and require explicit user confirmation. Never answer that prompt
on the user's behalf or add `--yes` unless the user has explicitly confirmed the
completed-task reset.

### Working through tasks — ONE task at a time via `task next` (the main loop)
Never use `task list`; it is retired and does not return tasks. If the plan ID
is missing, ask the user for the target plan before fetching any tasks.
Do NOT pull the whole backlog and grind through it in one context — that's what makes
output degrade. Instead let the server hand you ONE task at a time and give each its own
clean focus. The backlog is ordered into **phases** (build order) and, within each phase,
**layers** (`frontend` first, then `backend`), then by page (feature) and position. `task
next` walks that order for you: it returns the SINGLE next task — the FIRST page's frontend
tasks first, backend later.

When the user says "kerjakan task" (or hands you a feature/plan instead of a single
`<task>` block), read the PRD once, then loop:

```
npx ngodingpakeai plan get <planId>                    # PRD: project goal, features, tech stack (once)
npx ngodingpakeai task next --plan <planId> --json     # THE single next task
```

The `task next` JSON is `{ done, task, progress }`:
- `done: true` → no task left. **STOP and report to the user.** You're finished.
- `task` → `{ ref, title, ... }` — work from the `title`, backed by the PRD and your own
  reading of the codebase. There is no per-task `prompt` or `description` field; don't wait
  for one.
- `progress` → `{ page, phase: { current, total }, layer, remainingInPage, remainingInLayer }`
  — mostly context, BUT track `layer` and `phase.current`: a change marks a **checkpoint**
  where you stop for the user to verify (see below).

**Checkpoints — stop at each layer/phase boundary.** Remember the `layer` and
`phase.current` of the task you just finished. When `task next` returns a task whose
`layer` differs (e.g. frontend→backend) OR whose `phase.current` is higher, do NOT
`task start` it. STOP, report what's done (e.g. "✅ Frontend phase 1 done — click through
it in the browser"), and WAIT for the user to say "lanjut"/"continue". Then resume
`task next` and keep going to the next boundary. The FIRST task of a session (no previous
task) is NOT a checkpoint — just start it.

For each served task:
1. Read the PRD FIRST (once, at the start) — it's the project's intent.
2. **Checkpoint gate:** if this task's `layer`/`phase.current` crossed a boundary vs the
   last one you finished, STOP and wait for the user (above) instead of starting.
3. `task start <ref>` — mark it in-progress.
4. Do ONLY this task, to completion: explore the existing code & conventions first, then
   follow them. Do NOT read or start any other task while this one is open.
5. `task complete <ref>` (or `task fail <ref> "alasan"` if blocked).
6. Call `task next` again for the next one. Repeat until `done: true` (pausing at each
   layer/phase boundary for the user to verify).

**One task per loop = clean context = sharper output.** Trust the order — never batch
several tasks into one context to "save round-trips"; that defeats the whole point.

**Frontend-first:** `task next` serves `frontend` tasks before `backend`. A frontend task
builds the UI on mock/stub data, ASSUMING the API contract; backend tasks come later and
implement that contract. During a frontend task don't wait on backend — stub it. (If you
ever pull a task by ref directly, `task get` on a locked future phase or the other layer
returns **423 Locked** — that work isn't available yet; keep following `task next`.)

---
_Generated by NgodingPakeAI for AI coding agents. Source of truth: https://www.ngodingpakeai.com._
<!-- ngodingpakeai:skill:end -->
- 21 Okt 2026 (Send+Shop): satu order Ed Send boleh punya tempat tambahan ber-layanan Ed Shop (`placeServiceAllowed` di `orders/service.ts`; Ed Send + Ed Food tetap ditolak). Charge jumlah barang (satuan Ed Send, total dus semua titik) dan charge jumlah order/jumlah item Ed Shop dihitung terpisah per layanan di `settleOrderCharges`. Form driver: pilihan "Layanan tempat ini" (Ed Send/Ed Shop) pada tempat tambahan; popup Pesanan diambil menampilkan blok per tempat (Send hanya parkir, Shop berisi pembelian). Dites di `tests/pickup-details.test.ts`.
- 21 Okt 2026 (poin 27 Boncengan): driver utama menandai driver kedua di detail order ("Tandai boncengan"; `POST /driver/orders/:id/boncengan`, kandidat `GET /driver/boncengan/candidates`: ON BID, area sama, belum pegang order). Ongkir menjadi 2,5x (`QuoteInput.ongkir_multiplier`; charge jumlah order dan jumlah item tidak berlaku pada order boncengan, charge lain tetap dari ongkir biasa), dibagi 60:40 (`orders.boncengan_driver_id`/`boncengan_main_percent`, migrasi `0068`, konstanta `BONCENGAN_*` di `orders/service.ts`). Komisi dihitung dari total, lalu dibagi sesuai porsi (`commissionShares` di `finance/ledger.ts`): tiap driver dipotong komisi bagiannya saat order selesai (juga selesai otomatis); indeks unik komisi kini per (order, tipe, driver). Driver kedua dihitung sibuk (`syncDriverState`). Saldo driver kedua harus cukup untuk bagiannya. Satu order = satu invoice; pembagian uang tunai antar driver di luar sistem. Dites di `tests/boncengan.test.ts`.
- 21 Okt 2026 (Merchant): outlet punya jam buka/tutup WIB (format 24 jam, tutup boleh 24:00; `src/shared/hours.ts`), WhatsApp outlet (opsional) dan WhatsApp pemilik (opsional) dari form collect. Menu Admin/Owner > Merchant (`/merchant`, izin `catalog.manage`): Daftar Outlet per kategori klaim (Belum diklaim / Menunggu klaim / Sudah diklaim / Nonaktif) + tab Pendaftaran Merchant. Fondasi klaim: pendaftaran merchant dengan nama mirip outlet terdata menanyakan "Ya, ini outlet saya" (`claim_outlet_id`); disetujui Admin menautkan `outlets.claimed_merchant_id`. Migrasi 0069.
- 16 Nov 2026 (Owner): sistem rating driver 3 tahap, aturan di `src/modules/ratings/quality.ts`. Rating dihaluskan (awal 4,5, bobot 30 penilaian; kurang dari 30 = "Baru" dan tidak ikut ronde rating 4,5 dispatch), 90 hari terakhir bobot 1 dan yang lebih lama 0,4, satu pelanggan maksimal 3 penilaian terbaru per driver, admin bisa menyembunyikan penilaian (Rating Driver > Ulasan Pelanggan) dan ada tab Perlu Dicek untuk pola janggal. Bintang 1-3 meminta alasan; merchant lama, cuaca, alamat, dan ongkir tidak dihitung ke driver. Skor mutu 0-100 = rating 50 + ketepatan waktu dan selesai tanpa batal 30 + komplain dan tolak penawaran 20 (kolom `drivers.quality_score`, diperbarui tiap penilaian dan tiap jam), dipakai urutan dispatch ronde rating dan urutan pilih driver marketplace. Pemutus seri reward bulanan memakai penilaian bulan penilaian saja.
- 16 Nov 2026 (Owner, poin 18 dan 20 dari 23 poin marketplace): komplain pelanggan dari halaman invoice punya tujuan Driver / Admin / Cak Ed Delivery (`support_requests.complaint_target`); hanya komplain Driver ikut skor mutu (bobot 2x alasan bintang rendah), dihitung selama belum selesai dan setelah selesai kecuali admin menandai "Tidak Terbukti" (`driver_fault = false`). Durasi order (`src/modules/ratings/duration.ts`): terlambat bila lebih dari 1,5x waktu biasa region dan selisih minimal 15 menit, waktu tunggu di toko (ARRIVED_PICKUP sampai PICKED_UP) dikeluarkan, order terjadwal, multi pickup, toko tutup, dan auto-selesai tidak dihitung; order selesai kurang dari 25% waktu biasa ditandai mencurigakan. Keduanya masuk bagian ketepatan waktu skor mutu dan tab Perlu Dicek.
- 23 Des 2026 (Owner: audit Rating Driver, porsi 3 faktor dan penayangannya; porsi tetap dan aturan barunya disetujui 23 Des): Rating Driver (3 Faktor) adalah Skor Gabungan 0-5 dengan porsi tetap Penilaian Pelanggan 40, Performa 35 (ON BID 40, order 35, hari reward 25), Profesionalitas 25 (jaket 50, absensi lengkap 25, order tidak dibatalkan 25). Rumus murni di `src/modules/insights/rating-score.ts`, pembacaan data di `insights/driver-scores.ts`, dipakai bersama oleh popup Rating Saya dan daftar Admin. Penilaian Pelanggan = rating dihaluskan yang dilihat pelanggan (`drivers.rating_summary`). Target mengikuti jumlah hari selesai sejak ON BID pertama atau `fees_start_date`; hari yang masih berjalan hanya bisa menambah; bagian tanpa data dilewati, bukan diberi nilai tengah; driver Training tidak dinilai dari hari reward; skor tampil setelah 50 order selesai dan 7 hari berjalan. Hitungan order dan pembatalan driver satu pintu di `ratings/driver-orders.ts`: pembatalan karena toko, produk, alamat, atau pelanggan tidak menurunkan Skor Gabungan, Skor Mutu, Gacor, maupun Papan Risiko. Label pelanggan di Pilih Driver: Driver Baru (kurang dari 30 order selesai), angka rating, atau Belum Ada Penilaian (`src/web/ui/rating-text.ts`). Ronde rating dispatch tidak berubah (minimal 30 penilaian dan 4,5).
- 23 Des 2026 (Cak Ed, parser chat WhatsApp): Order Manual dan Order Baru driver memakai satu pembaca chat, `src/shared/order-chat` (`readChat`); jangan menulis aturan baca chat di tempat lain. Hasil yang ragu wajib masuk `checks`, sisa chat masuk `unread`, dan keduanya tampil lewat `src/web/ui/chat-report.ts`. Region dari chat dicocokkan ke Master Ongkir: nama jalan tidak dianggap desa, nama desa yang dipakai beberapa desa ditawarkan sebagai pilihan. Order Manual juga menyarankan region dari order lama (`src/modules/orders/region-history.ts`); terisi otomatis hanya bila pelanggan dan alamatnya sama. AI (`orderAssistant`) hanya mengisi yang kosong, nilainya wajib tertulis di chat (`src/modules/orders/chat-assist.ts`), nomor telepon disamarkan, dan kegagalannya ditampilkan. Contoh chat acuan ada di `tests/fixtures/order-chats.ts`: setiap chat yang salah terbaca ditambahkan ke sana dulu, baru aturannya diperbaiki.
- 23 Des 2026 (Cak Ed, cadangan AI): AI hanya cadangan terakhir saat pembaca lokal tidak lengkap. Penyedia bawaan server: Groq (`GROQ_API_KEY`) bila ada, selain itu Gemini (`createOrderAssistant`). Gemini menolak lokasi IP VPS, jangan diakali lewat proxy. Instruksi AI dan validasi jawaban dipakai bersama; jangan digandakan per penyedia.
- 23 Des 2026 (Cak Ed, Ed Food vs Ed Send): driver yang membelikan atau harus antre = Ed Food; pelanggan sudah memesan dan driver tinggal mengambil = Ed Send.
- 27 Des 2026 (Cak Ed, cadangan AI di Order Baru driver): form driver tetap mengisi dari pembacaan di HP lebih dulu; hanya bila `needsAssistant` (`src/shared/order-chat/needs-assistant.ts`, dipakai HP dan server) menyatakan belum lengkap, form memanggil `POST /api/v1/driver/orders/parse` dan menambahkan kolom yang kosong saja (`src/web/ui/driver-chat-ai.ts`). Ketikan driver selalu menang; offline atau AI gagal tidak menghalangi. Chat driver karena itu ikut dikirim ke penyedia AI (nomor telepon disamarkan).
- 27 Des 2026 (Cak Ed, Tarik/Setor Tunai): layanan `ED_CASH`, satu alamat, driver ke lokasi pelanggan. Data uang di `orders.cash_detail` (migrasi `0144`, aturan di `src/shared/cash-service.ts`); nominal uang tidak pernah masuk total order atau omzet. Biaya Admin `CASH_ADMIN` flat Rp5.000 (diubah admin). Driver yang bertugas wajib memilih sebelum berangkat (`cash_detail.handler`): DRIVER = Biaya Admin hak driver, ikut setoran, omset, dan reward; ADMIN = Biaya Admin masuk Cak Ed (dipotong dari saldo, `CASH_ADMIN_FEE`, di luar setoran dan omset) dan uang lewat rekening Cak Ed (Setor: driver menyetor, Admin Keuangan meneruskan; Tarik: Admin Keuangan mentransfer ke rekening driver), bukti transfer Admin diunggah di detail order (`settlements.verify`). Pelanggan hanya bisa transfer ke Rekening TF Cak Ed (akun titipan); rekening driver hanya lewat Order Manual. Foto bukti transfer dan serah terima wajib. Tidak bisa boncengan, tidak ada di Order Baru driver. Dites di `tests/cash-service.test.ts`.
- 27 Des 2026 (Cak Ed, menu Pengaturan per peran): izin `settings.tariff.read` (Tarif Dan Layanan serta Aturan Dan Program: Owner, Finance, HRD) dan `settings.system.read` (Tampilan Dan Sistem termasuk Impor Massal: Owner, Finance), migrasi `0146`. Admin OPS tidak punya keduanya; `masterdata.read` tetap miliknya hanya untuk layar harian (satuan, area, katalog, cari region), jadi endpoint baca halaman pengaturan baru jangan memakai `masterdata.read`. Opsi Penempatan Banner hanya Owner (`masterdata.manage`). Mitra, tujuan, dan ongkir di Master Mitra (`partners.tariff.manage`) serta pengaturan Game Balap (`game.config.manage`) hanya diubah Owner dan HRD; Admin OPS melihat dan tetap memilih driver mitra. Uji: `tests/settings-access.test.ts`.
- 27 Des 2026 (Cak Ed, isian mengikuti chat): di Order Baru driver dan Order Manual, setelah chat diterapkan, mengubah kolom chat membaca ulang (`src/web/ui/chat-sync.ts`) dan semua kolom yang bisa diisi dari chat mengikuti chat terbaru, termasuk yang sempat diketik; menghapus chat mengosongkannya. Jenis layanan pilihan orang, foto, charge, dan tempat tambahan tidak ikut diubah.
- 28 Des 2026 (Cak Ed, Gratis Ongkir): persen dan rumus reward Gratis Ongkir bersifat internal. Halaman invoice pelanggan hanya menyebut jumlah pesanan, rentang hari, "Gratis Ongkir", dan "Syarat Dan Ketentuan Berlaku"; `customerRewardSummary` tidak mengirim `reward_percent`. Jangan menampilkannya lagi di halaman, pesan, atau materi untuk pelanggan; pengaturan dan laporan Admin tetap memuatnya. Dites di `tests/portal.test.ts`.
- 28 Des 2026 (Cak Ed, Panduan pelanggan): app.caked.id punya Panduan Dan FAQ sendiri (`src/web/guide/customer.ts`), dibuka tanpa masuk dari Beranda, Profil, dan halaman invoice, dengan video kelompok `pelanggan` di babnya. Mengubah layar pelanggan berarti mengubah bab terkait. Berkas MP4 diunggah Owner lewat Panduan di portal Admin.

## 2027-01-01 — Detail pesanan dari chat tidak hilang
- Kolom detail order bernama menurut layanan (`src/shared/order-detail.ts`): Detail Pesanan, Detail Belanja, Barang Yang Dikirim, Jumlah Penumpang. Order Manual, panel, Order Baru, dan detail order memakai nama yang sama.
- Panel tidak punya kolom Catatan, jadi keterangan pelanggan dari chat ikut ke kolom detail.
- Rincian di bawah label pesanan tidak dipotong pada "di <tempat>" bila tempatnya sudah disebut.
- Tes yang memakai absen staf harus mengisi jam datang sendiri (aturan telat berlaku sejak 1 Jan 2027).
- Order Manual dan panel menerima banyak tempat (Ed Food, Ed Shop) lewat `extra_pickups`; harganya dari mesin yang sama dengan Order Baru driver (LAMKOT, Beda Arah).

## 2027-01-01 Banyak tempat: chat tanpa butir dan detail per tempat

- `splitPlaces` (src/shared/order-chat/places.ts) tidak bergantung pada tanda butir: chat yang disalin dari WhatsApp sering kehilangannya, baris baru yang menentukan. Contoh baru untuk parser ini diuji juga tanpa butir.
- Dengan lebih dari satu tempat, tiap tempat punya kolom detail sendiri (Order Baru driver, Order Manual, /panel); yang dikirim tetap satu `item_description` berkelompok lewat `joinPlaceDetails`.
- 1 Jan 2027 (Cak Ed, login WhatsApp terbalik): pelanggan dan merchant membuktikan nomor dengan mengirim kode dari WhatsApp mereka; nomor Cak Ed tidak mengirim apa pun. Kode di `src/modules/auth/wa-login.ts`, pengaturan/kesehatan di `wa-login-settings.ts`, layar di `src/web/ui/wa-login.ts`, migrasi `0152`. Saklar Owner bawaan mati dan hanya bisa menyala setelah webhook terbukti menerima pesan. Saat menyala: admin/driver hanya Google dan kata sandi, semua rute kode keluar ditutup, akun merchant yang juga punya peran lain wajib Google. Aturan tetap: kode terikat cookie `ce_wl` peramban peminta, pesan harus utuh termasuk kalimat peringatan, jalur yang rusak disembunyikan lewat `auth/capabilities`. Alamat `/api/v1/webhooks/fonnte/<kunci>` memuat rahasia: jangan pernah masuk log (Caddy `log_skip`).

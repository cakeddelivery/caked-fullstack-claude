# CAK ED V2
## ROLE LAYOUTS FINAL

**Status:** `APPROVED / FINAL`  
**Version:** `v1.0`  
**Fungsi:** Source of Truth untuk layout halaman, hierarki informasi, navigasi, responsive behavior, dan prioritas aksi setiap role Cak Ed V2.  
**Sumber utama:** [`SITEMAP_FINAL.md`](SITEMAP_FINAL.md)

> Dokumen ini menerjemahkan sitemap final menjadi kerangka layout yang dapat dipakai untuk wireframe, design system, dan implementasi UI. Dokumen ini tidak mengubah keputusan bisnis, workflow, atau access boundary pada sitemap.

---

## 1. Status Paket Dokumen

| Dokumen | Status | Fungsi |
|---|---|---|
| `SITEMAP_FINAL.md` | ✅ COMPLETE | Struktur halaman, menu, submenu, workflow, dan boundary akses |
| `ROLE_LAYOUTS_FINAL.md` | ✅ COMPLETE | Layout dan hierarki halaman per role |
| `WIREFRAMES_FINAL.md` | ✅ COMPLETE | Wireframe hierarchy halaman utama dan alur kritis |
| `README.md` | ✅ COMPLETE | Onboarding, scope, dan cara menjalankan proyek |
| `AGENTS.md` | ✅ COMPLETE | Kontrak kerja coding agent |
| `DESIGN_SYSTEM.md` | ✅ COMPLETE | Token, komponen, state, dan aturan visual |
| `DATABASE.md` | ✅ COMPLETE | Model data dan relasi |
| `API_CONTRACT.md` | ✅ COMPLETE | Kontrak endpoint dan payload |
| `AI_AGENTS.md` | ✅ COMPLETE | Tool, guardrail, dan approval AI |
| `RBAC.md` | ✅ COMPLETE | Role, permission, dan scope akses |
| `APPROVAL_MATRIX.md` | ✅ COMPLETE | Authority dan approval workflow |
| `ACCEPTANCE_CRITERIA.md` | ✅ COMPLETE | Kriteria penerimaan per modul |

---

## 2. Layout Principles Global

### 2.1 Shared design DNA

Semua role menggunakan satu design system Cak Ed dengan perbedaan pada prioritas dan density:

- Customer: colorful, friendly, visual, service-first.
- Driver: mobile-first, action-first, low cognitive load.
- Merchant: order-first, sederhana, tidak terasa seperti ERP.
- Admin Operasional: data-dense, alert-oriented, exception-oriented.
- Admin Keuangan: structured, transaction-focused, traceable.
- Super Admin / Owner: cross-business visibility, KPI, approval, control, AI oversight.

Identitas visual bersama:

- Primary brand color: ungu.
- Accent color: oranye.
- Font: Plus Jakarta Sans.
- Medium rounded corners: target umum 10–14px.
- Card: subtle shadow, tidak heavy shadow.
- Icon: outline saat inactive, filled saat active.
- Motion: subtle transition sekitar 150–250ms.
- Illustration: modern semi-3D untuk customer, promo, dan empty state.

### 2.2 Desktop shell

```text
┌────────────────────────────────────────────────────────────┐
│ Brand       Breadcrumb / Page Title       Search  Bell  User│
├───────────────┬────────────────────────────────────────────┤
│ Collapsible   │ Page Header                                 │
│ Sidebar       │ Primary Action / Filters                    │
│               ├────────────────────────────────────────────┤
│ Navigation    │ Main Content                                │
│               │ Table / Cards / Dashboard / Form            │
│               ├────────────────────────────────────────────┤
│               │ Detail Drawer atau contextual panel         │
└───────────────┴────────────────────────────────────────────┘
```

Aturan:

- Sidebar dapat collapse menjadi icon-only.
- Breadcrumb digunakan pada admin desktop.
- Header memakai background putih / neutral dengan subtle border.
- Search global dan command palette tersedia pada portal admin.
- Detail order, driver, finance, dan entity lain dibuka melalui detail drawer bila konteksnya membutuhkan inspeksi cepat.
- `Open Full Detail` tersedia dari drawer untuk halaman detail penuh.

### 2.3 Mobile shell

```text
┌────────────────────────────┐
│ Back / Title        Bell    │
├────────────────────────────┤
│ Context / Status / Alert    │
├────────────────────────────┤
│ Main prioritized content    │
│                            │
│                            │
├────────────────────────────┤
│ Bottom Navigation           │
└────────────────────────────┘
```

Aturan:

- Desktop sidebar berubah menjadi bottom navigation + More.
- Tabel mayoritas berubah menjadi responsive card.
- Drawer berubah menjadi full-screen detail atau bottom sheet.
- Informasi mobile diprioritaskan; bukan desktop yang sekadar diperkecil.
- CTA utama ditempatkan dekat konteks yang sedang dikerjakan.

### 2.4 Shared page patterns

| Pattern | Layout default | Penggunaan |
|---|---|---|
| Dashboard | KPI + alerts + task + summary | Owner, Ops, Finance, Merchant |
| Data management | Header + filter + table/card + drawer | Order, driver, merchant, finance |
| Action form | Section cards + review + submit | Input order, checkout, settings |
| Progress | Status card + timeline + next action | Driver dan Customer tracking |
| Approval | Approval inbox + preview + approve/reject | Owner, Finance, AI |
| AI | Chat + action cards + structured result blocks | Semua portal sesuai authority |
| Empty state | Illustration + explanation + CTA | Semua list yang belum memiliki data |
| Error state | Contextual error + retry | Semua halaman yang memanggil API |

### 2.5 Status presentation

Status selalu memakai kombinasi warna, icon, dan label:

- Success
- Warning
- Danger
- Info
- Neutral

Status Driver yang wajib konsisten:

- `STAY`
- `ON PROGRESS`
- `BREAK`

---

## 3. Super Admin / Owner Layout

### 3.1 Layout goal

Owner harus dapat memahami kondisi bisnis dan exception utama tanpa membuka banyak halaman. Layout mengutamakan KPI, alert, task, approval, dan ringkasan lintas divisi.

### 3.2 Desktop shell

Sidebar order:

```text
Dashboard
Transaksi
Driver & Dispatch
Driver Progress
Tracking
Merchant
Pelanggan
Keuangan
Approval Inbox
AI
Laporan
Master Data
User & Role
Notifikasi
Pengaturan
```

Header:

- Page title
- Global search
- Area / branch context
- Notification bell
- User menu
- Quick command palette

### 3.3 Dashboard layout

```text
┌────────────────────────────────────────────────────────────┐
│ Good morning, Owner                         [Ask Cak Ed]    │
├──────────────┬──────────────┬──────────────┬──────────────┤
│ Orders Today │ Active Order│ Revenue       │ Drivers Online│
├──────────────┴──────────────┴──────────────┴──────────────┤
│ Needs Attention                  │ Cross-division Summary  │
│ - Order stuck                    │ Operations              │
│ - Settlement mismatch            │ Finance                 │
│ - Merchant delayed               │ Merchant                │
├─────────────────────────────────┴─────────────────────────┤
│ Tasks / Approval Inbox             │ AI Alerts               │
└────────────────────────────────────────────────────────────┘
```

Prioritas informasi:

1. Needs Attention.
2. KPI utama.
3. Approval dan task.
4. Ringkasan operasi, finance, merchant, dan customer.
5. Insight AI.

CTA utama:

- Open Approval Inbox
- Open Stuck Orders
- Open Finance Mismatch
- Ask Cak Ed

### 3.4 Transaksi dan order detail

Desktop:

- Page header dengan New Order, Paste WhatsApp Order, dan filter.
- Quick filter berdasarkan status, service, region, driver, merchant, dan payment.
- Table order dengan status badge.
- Detail order melalui drawer.
- Full detail untuk audit dan histori lengkap.

Mobile:

- Filter button membuka bottom sheet.
- Order berubah menjadi card.
- Status dan next action berada di bagian atas card.
- Detail dibuka sebagai full-screen page.

### 3.5 Driver, dispatch, progress, dan tracking

Desktop memakai tiga area yang saling terhubung:

1. **Dispatch board** — order menunggu Driver, offer aktif, timeout, dan reassign.
2. **Driver board** — STAY, ON PROGRESS, BREAK, dan jumlah order aktif.
3. **Progress / tracking view** — timeline order, snapshot GPS, pickup, dan tujuan.

Internal map boleh tampil sebagai panel pendukung. Map bukan satu-satunya sumber informasi; status, timeline, dan alert harus tetap dapat dipahami tanpa map.

### 3.6 Finance, approval, dan audit

- Finance summary memakai KPI, outstanding, cash position, dan alert.
- Approval Inbox memakai list request di kiri dan action preview di kanan.
- Audit memakai global table dan timeline per entity.
- High-risk action menampilkan target, dampak, data yang berubah, alasan, serta Approve / Reject.

### 3.7 AI Owner

Layout AI terdiri dari:

- AI dashboard
- Ask Cak Ed chat
- Agent activity
- AI alerts
- Insight cards
- Structured result blocks
- Action preview

AI action tidak tampil sebagai chat biasa saja. Sistem harus membedakan informasi, rekomendasi, draft action, automated action, dan action yang membutuhkan approval.

### 3.8 Mobile Owner

Bottom navigation prioritas:

```text
Home
Orders
Approvals
AI
More
```

More berisi Driver, Tracking, Finance, Merchant, Customer, Reports, Master Data, User & Role, Settings, dan Notifications.

---

## 4. Admin Operasional Layout

### 4.1 Layout goal

Admin Operasional bekerja berdasarkan exception: order aktif, Driver yang belum merespons, pickup yang terlambat, incident, dan assignment yang perlu tindakan.

### 4.2 Desktop shell

Sidebar order:

```text
Dashboard
Transaksi
Driver & Dispatch
Driver Progress
Tracking
Driver
Merchant
Pelanggan
Master Data Operasional
AI Operations
Laporan Operasional
Notifikasi
More
```

### 4.3 Operations dashboard

```text
┌────────────────────────────────────────────────────────────┐
│ Operations Command Center                  [New Order]     │
├─────────────┬─────────────┬─────────────┬────────────────┤
│ New Orders  │ Waiting      │ Active       │ Stuck / Alert  │
│             │ Driver       │ Orders       │                │
├─────────────┴─────────────┴─────────────┴────────────────┤
│ Needs Attention: order / driver / merchant exceptions     │
├─────────────────────────────────┬────────────────────────┤
│ Driver Status                    │ Active Order Queue      │
│ STAY / PROGRESS / BREAK          │ grouped by progress    │
├─────────────────────────────────┴────────────────────────┤
│ Incident Feed                    │ AI Operations Summary   │
└────────────────────────────────────────────────────────────┘
```

Prioritas:

1. Order yang belum memiliki Driver.
2. Order stuck atau melewati SLA operasi.
3. Driver status dan offer timeout.
4. Incident yang membutuhkan intervensi.
5. Ringkasan AI Operations.

Map tidak menjadi elemen dominan.

### 4.4 Order management

Desktop:

- Table + quick filters.
- Filter status, service, region, merchant, driver, dan waktu.
- Detail drawer dengan next action.
- Action bar: edit, assign, offer, reassign, cancel, report issue.

Mobile:

- Card per order.
- Sticky next action.
- Quick action sheet untuk assign, contact, incident, dan cancel.
- Timeline order berada di bagian detail.

### 4.5 Dispatch dan progress

Dispatch layout menampilkan:

- Order queue.
- Eligible Driver.
- FIFO position.
- Distance context.
- Driver status.
- Offer countdown 60 detik.
- Offer history.
- Reassign action.

Progress layout menampilkan timeline order dan Driver action terakhir. Snapshot GPS ditampilkan sebagai bukti/context, bukan sebagai pengganti manual progress.

### 4.6 AI Operations

AI Operations memakai tiga panel:

1. Monitor order dan alert.
2. Recommended action.
3. Action history / escalation.

AI dapat mengirim reminder, membuat incident, melakukan escalation, serta offer / reassign sesuai rule. Penutupan incident otomatis hanya untuk kasus aman dan rule-based.

### 4.7 Mobile Operations

Bottom navigation:

```text
Home
Orders
Dispatch
AI
More
```

More berisi Tracking, Progress, Driver, Merchant, Customer, Incidents, Reports, Notifications, Profile, dan Settings terbatas.

---

## 5. Admin Keuangan Layout

### 5.1 Layout goal

Admin Keuangan membutuhkan view yang terstruktur, dapat ditelusuri, dan memisahkan expected, actual, pending, matched, mismatch, dan completed.

### 5.2 Desktop shell

Sidebar order:

```text
Dashboard
Transaksi
Pembayaran
Setoran Driver
Settlement
Rekonsiliasi
Refund
Merchant Finance
Laporan Keuangan
AI Finance
Approval Inbox
Notifikasi
More
```

### 5.3 Finance dashboard

```text
┌────────────────────────────────────────────────────────────┐
│ Finance Overview                           [Export Report] │
├──────────────┬──────────────┬──────────────┬─────────────┤
│ Gross Order  │ Expected Cash│ Outstanding  │ Pending Settle│
├──────────────┴──────────────┴──────────────┴─────────────┤
│ Reconciliation Status                                      │
│ Matched │ Partial Match │ Missing Deposit │ Failed Transfer│
├─────────────────────────────────┬────────────────────────┤
│ Finance Alerts                   │ Settlement Queue        │
├─────────────────────────────────┴────────────────────────┤
│ Recent Transactions / Audit Trail                          │
└────────────────────────────────────────────────────────────┘
```

### 5.4 Data view

Desktop:

- Table dengan filter periode, status payment, service, driver, merchant, dan settlement.
- Detail drawer untuk inspeksi cepat.
- Full detail untuk correction dan audit.
- Export berada pada page header.

Mobile:

- Responsive card dengan nominal utama, status, dan discrepancy.
- Detail transaction menjadi full-screen.
- Action sensitif menggunakan confirmation modal.

### 5.5 Deposit dan settlement

Setiap card / row utama memprioritaskan:

- Expected amount.
- Amount deposited.
- Difference.
- Proof.
- Status.
- Last action.
- Next action.

Settlement flow memakai draft → review → approval → completed. AI dapat menyiapkan draft dan reconciliation, tetapi tidak memindahkan uang.

### 5.6 Refund dan correction

Refund / correction page memakai split view:

- Request list.
- Detail order dan payment.
- Reason.
- Impact.
- Audit history.
- Approve / Reject / Request Correction.

### 5.7 AI Finance

AI Finance menampilkan:

- Reconciliation result.
- Missing payment detection.
- Deposit check.
- Settlement draft.
- Anomaly explanation.
- Finance report.

Setiap hasil AI menampilkan sumber data, status draft / matched, dan action yang masih membutuhkan manusia.

### 5.8 Mobile Finance

Bottom navigation:

```text
Home
Transactions
Settlement
AI
More
```

More berisi Deposits, Reconciliation, Refund, Merchant Finance, Reports, Approval Inbox, Notifications, dan Profile.

---

## 6. Driver Layout

### 6.1 Layout goal

Driver memakai aplikasi sambil bergerak dan dalam kondisi koneksi tidak selalu stabil. Semua halaman memprioritaskan status, order aktif, next action, dan tombol besar.

### 6.2 Mobile shell

```text
┌────────────────────────────┐
│ Halo, Driver        Bell   │
├────────────────────────────┤
│ STAY / ON PROGRESS / BREAK │
├────────────────────────────┤
│ Daily Deposit Status       │
├────────────────────────────┤
│ Quick Actions              │
│ [Input] [Paste WA] [Issue]│
├────────────────────────────┤
│ Active Orders              │
├────────────────────────────┤
│ Incoming Offers            │
├────────────────────────────┤
│ Home Orders Progress AI More│
└────────────────────────────┘
```

### 6.3 Home

Urutan informasi:

1. Status Driver dengan toggle / action yang jelas.
2. Daily Deposit Status.
3. Active Orders.
4. Incoming Offers.
5. Income Today.
6. Quick actions.
7. Notification dan AI shortcut.

Status menggunakan badge + icon + label, bukan warna saja.

### 6.4 Incoming offer card

```text
┌────────────────────────────┐
│ ORDER BARU       00:42     │
│ Ed Food                    │
│ Pickup: Merchant           │
│ Tujuan: Customer           │
│ Ongkir: RpX                │
│ [Lihat Detail]             │
│ [Accept]       [Reject]    │
└────────────────────────────┘
```

Countdown 60 detik harus terlihat tanpa membuka detail. Setelah expired, offer masuk Expired Offer History.

### 6.5 Active order dan progress

Setiap order card menampilkan:

- Service.
- Pickup.
- Destination.
- Customer.
- Payment method.
- Ongkir.
- Current progress.
- Next action.
- Contact action.

Progress action memakai tombol besar dan satu next action utama:

```text
Accepted → Menuju Pickup → Tiba di Pickup → Pickup
→ Menuju Customer → Tiba di Customer → Completed
```

Driver dapat melihat beberapa order aktif yang dikelompokkan berdasarkan progress.

### 6.6 Self input dan Paste WhatsApp

Kedua flow memakai stepper ringkas:

```text
Service → Customer → Location → Fee → Payment → Review → Submit
```

Paste WhatsApp memakai tambahan:

- Structured draft.
- Field confidence.
- Missing field warning.
- Edit draft.
- Confirm.

Submit tidak aktif sebelum field wajib dan review selesai.

### 6.7 Incident dan contact

Incident dimulai dengan pilihan alasan berbentuk card / list yang mudah disentuh. Setelah alasan dipilih, tampilkan catatan, bukti opsional, lalu Submit.

Contact actions:

- Customer.
- Admin.
- Merchant.

Kontak tidak menampilkan nomor yang tidak diperlukan.

### 6.8 More, offline, dan security

More:

```text
Setoran
Income
Ratings
Incidents
Profile
Documents
Device
Sync Status
```

Offline screen menampilkan:

- Online / Offline.
- Pending upload.
- Unsynced actions.
- Retry sync.
- Last sync time.

---

## 7. Merchant Layout

### 7.1 Layout goal

Merchant portal harus langsung menjawab tiga kebutuhan: order masuk, produk tersedia, dan performa singkat. Layout tidak menggunakan struktur ERP yang berat.

### 7.2 Desktop shell

```text
Home
Orders
Products
Categories
Promo
Performance
Finance
Notifications
More
```

Header menyediakan merchant / branch context, search, notification, dan profile.

### 7.3 Home layout

```text
┌────────────────────────────────────────────────────────────┐
│ Merchant Home                              [Add Product]   │
├─────────────┬─────────────┬──────────────┬───────────────┤
│ New Orders  │ Processing  │ Completed     │ Sales Today   │
├─────────────┴─────────────┴──────────────┴───────────────┤
│ Incoming Orders                  │ Availability Alert     │
├─────────────────────────────────┼────────────────────────┤
│ Performance Summary              │ Promo Alert             │
├─────────────────────────────────┴────────────────────────┤
│ Quick Actions: Add / Availability / New Orders / Promo    │
└────────────────────────────────────────────────────────────┘
```

### 7.4 Orders

Desktop menggunakan table; mobile menggunakan card.

Order card / row menampilkan:

- Order ID.
- Customer.
- Items dan variant.
- Notes.
- Total.
- Status.
- Waktu.
- Driver.
- Payment status ringkas.

Primary actions:

- Accept / process.
- Ready for pickup.
- Report issue.
- Contact admin.

### 7.5 Products, categories, dan availability

Product management memakai table di desktop dan product card di mobile. Form product dibagi menjadi:

1. Basic info: name, photo, category.
2. Pricing: price, promo price.
3. Options: variant, topping / add-on, size, level.
4. Availability: available, unavailable, temporary unavailable.
5. Branch assignment.
6. Review dan save.

Availability page menyediakan bulk update dan history.

### 7.6 Promo, hours, branch, dan performance

- Promo memakai tab Active, Scheduled, Expired, dan History.
- Operating Hours memakai daily, temporary close, holiday close, special hours, dan branch hours.
- Branch page memakai list + branch detail drawer.
- Performance menampilkan order count, sales, best product, cancel rate, rating, promo performance, dan product performance.

### 7.7 Finance Summary dan Incident

Finance Summary memakai empat KPI utama:

- Gross Sales.
- Merchant Fee.
- Pending Settlement.
- Completed Settlement.

Incident Center memakai status Open, In Progress, Resolved, dan History. Merchant tidak melihat detail finance internal Cak Ed.

### 7.8 Mobile Merchant

```text
Home
Orders
Products
Performance
More
```

More membuka Promo, Availability, Operating Hours, Branch, Ratings, Finance, Incidents, AI / Help, Profile, dan Staff.

---

## 8. Customer Layout

### 8.1 Layout goal

Customer harus dapat memilih layanan, membuat order, melihat status, dan meminta bantuan tanpa mempelajari struktur aplikasi.

### 8.2 Customer home

```text
┌────────────────────────────┐
│ Halo 👋              Bell  │
│ Area aktif                 │
├────────────────────────────┤
│ Mau Cak Ed bantu apa?      │
├──────────────┬─────────────┤
│ Ed Food      │ Ed Bike     │
├──────────────┼─────────────┤
│ Ed Send      │ Ed Shop     │
├──────────────┴─────────────┤
│ Ed Car                     │
├────────────────────────────┤
│ Active Order               │
├────────────────────────────┤
│ Promo horizontal cards     │
├────────────────────────────┤
│ Featured Merchant          │
│ Recommended Product        │
│ Reward Highlight           │
├────────────────────────────┤
│ Home Orders Tracking AI Me │
└────────────────────────────┘
```

Customer home memakai compact hero, bukan banner raksasa. Service cards adalah entry point utama.

### 8.3 Food dan Shop marketplace

Desktop dapat memakai split discovery layout; mobile memakai urutan vertical:

```text
Search
Category Chips
Filter Button
Promo / Featured
Merchant Section
Recommended Products
Product List / Grid
Sticky Cart Bar
```

Filter lanjutan dibuka melalui bottom sheet. Filter wajib:

- Kategori.
- Merchant.
- Harga.
- Promo.

Product card menampilkan foto, nama, harga, harga promo, merchant, kategori, badge, dan tombol tambah.

Product detail:

- Produk sederhana: modal / bottom sheet.
- Produk dengan variant, topping, size, atau level kompleks: full detail page atau bottom sheet yang lebih lengkap.

Cart memakai sticky bar:

```text
3 Item • Rp48.000                 [Lihat Keranjang]
```

### 8.4 Service order pages

Semua service page memakai pola:

```text
Service Header
Location / Customer Data
Order Fields
Fare Summary
Payment
Notes
Review
Submit
```

Ed Food dan Ed Shop menambahkan merchant, product, cart, address, reward, dan item summary. Ed Bike, Ed Send, dan Ed Car menggunakan form sesuai kebutuhan masing-masing.

### 8.5 Checkout

Checkout memakai hybrid single-page layout: satu halaman dengan section/card yang jelas.

Urutan section:

1. Merchant / pickup.
2. Item / service detail.
3. Destination / address.
4. Ongkir.
5. Reward / promo.
6. Payment method.
7. Notes.
8. Estimated process.
9. Total.
10. Final review dan submit.

Semua informasi wajib terlihat sebelum submit.

### 8.6 Order success dan tracking

Order success menampilkan:

- Order ID.
- Ringkasan order.
- Tracking CTA.
- Share WhatsApp.
- Draft invoice.

Tracking memakai:

```text
Order Status
Progress Card
Timeline
Driver Info
Contact Driver
Order Summary
Payment
Invoice
Share WhatsApp
```

Tidak ada live map Driver. Tombol Hubungi Driver dapat sticky selama order aktif, tetapi nomor Driver tidak ditampilkan.

### 8.7 Orders, Reward, Promo, Payment, Invoice

- Orders memakai tab Waiting Admin, Waiting Driver, Active, Completed, Cancelled, dan History.
- Reward memakai card available, expiry, used, history, dan restriction.
- Promo memakai halaman terpisah dengan Active, Eligible, Terms, dan History.
- Payment menampilkan method, instruction, status, dan history.
- Invoice membedakan draft dan final, dengan Download JPG, Share WhatsApp, dan history.

### 8.8 Profile, address, ratings, support, cancel

Profile memakai section card:

- Identity dan WhatsApp.
- Saved Addresses.
- Favorite address.
- GPS point.
- Notes.
- Login / OTP.
- Devices.
- Preferences.

Cancel flow memakai structured reason dan fee warning sebelum confirmation. Untuk lokasi tidak ditemukan, fee yang ditampilkan adalah 100% ongkir.

Support memakai category cards untuk FAQ, order issue, payment issue, driver issue, merchant issue, contact admin, dan create request.

### 8.9 AI Customer

AI entry point dapat muncul sebagai menu dan floating shortcut. Layout AI memakai:

- Quick actions.
- Choose service.
- Find product.
- Build cart.
- Track order.
- FAQ.
- Draft order preview.

AI boleh mengubah draft cart sebelum checkout. Final submit tetap berada di tangan Customer.

---

## 9. Shared Critical Layouts

### 9.1 Order detail drawer

```text
┌─────────────────────────────────────┐
│ Order ID                  [Open Full]│
├─────────────────────────────────────┤
│ Status + next action                 │
├─────────────────────────────────────┤
│ Customer / Merchant / Driver         │
├─────────────────────────────────────┤
│ Pickup → Destination                 │
├─────────────────────────────────────┤
│ Items / Service / Payment / Total    │
├─────────────────────────────────────┤
│ Timeline                             │
├─────────────────────────────────────┤
│ Action: Assign / Progress / Issue    │
└─────────────────────────────────────┘
```

### 9.2 Progress timeline

Timeline wajib membedakan:

- Event.
- Timestamp.
- Actor.
- Source human / AI / system.
- GPS snapshot bila tersedia.
- Catatan / bukti bila ada.

### 9.3 AI action preview

Sebelum aksi yang membutuhkan approval, tampilkan:

- Target action.
- Entity yang terdampak.
- Data yang berubah.
- Dampak finansial / operasional.
- Alasan atau evidence.
- Approve.
- Reject.

### 9.4 Approval inbox

Desktop memakai split view list + detail. Mobile memakai list card lalu full-screen detail.

Setiap request menampilkan:

- Request type.
- Requester.
- Target.
- Reason.
- Created time.
- Risk level.
- Required action.
- Audit history.

### 9.5 Form dan validation

- Label selalu berada di atas field.
- Error tampil inline.
- Error summary muncul jika error lebih dari satu.
- Success memakai toast dan immediate state update.
- Destructive action memakai confirmation.
- High-risk action memakai alasan wajib dan secondary verification.

---

## 10. Responsive Rules dan Acceptance Checklist

### 10.1 Breakpoint behavior

Layout wajib diuji pada:

- Mobile.
- Tablet.
- Laptop.
- Wide desktop.

Transformasi utama:

```text
Desktop Sidebar       → Bottom Navigation + More
Desktop Table         → Mobile Card
Detail Drawer         → Full-screen / Bottom Sheet
Dense Admin Data      → Prioritized Mobile Data
Desktop Form          → Stacked Mobile Sections
```

### 10.2 Mobile action rules

- Satu primary CTA per konteks.
- Tombol Driver progress berukuran besar dan mudah disentuh.
- Customer checkout selalu menampilkan total sebelum submit.
- Merchant quick action terlihat dari Home.
- Finance mismatch terlihat tanpa membuka banyak level halaman.
- Admin exception terlihat sebelum laporan sekunder.

### 10.3 Accessibility baseline

- Keyboard navigation untuk desktop.
- Sufficient contrast.
- Visible focus state.
- Status tidak disampaikan dengan warna saja.
- Form error tidak hanya disampaikan melalui toast.
- Touch target cukup besar untuk Driver dan Customer.

### 10.4 Layout acceptance checklist

- [x] Setiap role memiliki desktop/mobile shell.
- [x] Setiap role memiliki primary navigation.
- [x] Dashboard memiliki hierarki informasi yang jelas.
- [x] Order, progress, tracking, dan exception memiliki layout eksplisit.
- [x] Customer tidak mendapatkan live map Driver.
- [x] Driver memiliki layout multi-order dan offline status.
- [x] Merchant memiliki product availability, hours, branch, promo, finance summary, incident, staff, dan verification.
- [x] Customer memiliki Promo terpisah dari Reward, Saved Addresses, Payment History, Invoice History, Rating History, Support Center, cancel fee warning, dan guest conversion.
- [x] AI memiliki action preview dan authority boundary.
- [x] Responsive transformation terdokumentasi.

---

## 11. Final Status

```text
ROLE_LAYOUTS_FINAL.md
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

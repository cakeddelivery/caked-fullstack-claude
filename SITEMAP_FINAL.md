# CAK ED V2
## SITEMAP FINAL

**Status:** `APPROVED / FINAL`  
**Version:** `v1.0`  
**Fungsi:** Source of Truth untuk struktur halaman, navigasi, menu, submenu, dan batas akses Cak Ed V2.  
**Cakupan role:** Super Admin / Owner, Admin Operasional, Admin Keuangan, Driver, Merchant, Customer.

> Dokumen ini membekukan sitemap yang telah disepakati. Perubahan terhadap menu inti, workflow, atau access boundary memerlukan keputusan Owner baru dan pembaruan versi dokumen.

---

## 1. Prinsip Produk dan Information Architecture

### 1.1 Portal dan role

Cak Ed V2 terdiri dari enam pengalaman utama:

1. **Super Admin / Owner** — kontrol bisnis, konfigurasi, approval, audit, dan visibilitas lintas divisi.
2. **Admin Operasional** — order aktif, dispatch, driver, exception, dan operasi harian.
3. **Admin Keuangan** — pembayaran, setoran, settlement, rekonsiliasi, refund, dan laporan keuangan.
4. **Driver** — order aktif, progress lapangan, setoran harian, dan bantuan operasional.
5. **Merchant** — order masuk, produk, ketersediaan, jam operasional, performa, dan ringkasan settlement.
6. **Customer** — pemilihan layanan, pemesanan, marketplace, tracking, reward, invoice, rating, dan bantuan.

### 1.2 Layanan utama Customer

Beranda Customer menggunakan service launcher berupa card sederhana:

- **Ed Food** — marketplace makanan dan minuman.
- **Ed Bike** — perjalanan dengan motor.
- **Ed Send** — pengiriman barang.
- **Ed Shop** — marketplace toko, UMKM, dan retail.
- **Ed Car** — perjalanan dengan mobil.

### 1.3 Aturan arsitektur navigasi

- Portal desktop menggunakan **collapsible sidebar**.
- Portal mobile menggunakan **bottom navigation** dengan item prioritas dan **More** untuk fungsi sekunder.
- Customer tidak wajib login untuk menggunakan layanan utama.
- WhatsApp adalah channel notifikasi dan aksi operasional; database Cak Ed tetap menjadi sumber data order.
- Menu AI tersedia pada semua portal, tetapi cakupan tugas dan authority mengikuti role.

---

## 2. Global, Public, Authentication, dan Shared Pages

### 2.1 Public dan entry pages

- Landing / Service Launcher
- Pilih area atau region aktif
- Pilih layanan
- Informasi layanan
- Merchant / shop discovery
- Search
- Notification permission / PWA install prompt

### 2.2 Guest dan authentication pages

- Continue as Guest
- Login dengan WhatsApp OTP
- Verifikasi OTP
- Guest session
- Convert guest history to account
- Device / session confirmation
- Active sessions
- Revoke device / session
- Login history

Nomor WhatsApp menjadi identitas utama Customer dan sistem membuat `customer_id` internal. Login tetap opsional.

### 2.3 Shared utility pages

- Notification Center
  - Order update
  - Driver assigned
  - Incoming offer
  - Promo
  - Reward
  - Payment
  - Settlement
  - Incident
  - Admin message
  - System
- Search
- Help / FAQ
- Error state dengan retry
- Empty state dengan CTA
- Loading state
- Access denied
- Session expired
- Offline / sync status untuk Driver

---

## 3. Super Admin / Owner Sitemap

### 3.1 Desktop navigation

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

Sidebar dapat collapse menjadi icon-only mode.

### 3.2 Dashboard

- KPI utama
- Alert
- Task
- Ringkasan lintas divisi
- Order aktif
- Driver status
- Settlement / outstanding summary
- Incident summary
- Needs Attention
- Quick actions

Dashboard Owner berfokus pada kontrol lintas bisnis, bukan sekadar kumpulan grafik.

### 3.3 Transaksi

- Order Baru
- Order Waiting Admin
- Order Waiting Driver
- Order Aktif
- Order Selesai
- Order Cancelled
- Order History
- Order Detail
- Input Order
- Paste WhatsApp Order
- Draft Order Review
- Search Order
- Quick Filters
- Detail Drawer
- Open Full Detail

### 3.4 Driver dan Dispatch

- Konfirmasi Driver
- Assign Driver
- Direct Assign
- Offer Driver
- Broadcast Offer
- Driver Accept / Reject
- Driver Queue / FIFO
- Driver Aktif
- Driver STAY
- Driver ON PROGRESS
- Driver BREAK
- Expired Offer History
- Reassign Driver
- Dispatch Rules
- Assignment History

Mode assignment yang dibekukan:

1. Driver self-input order.
2. Admin direct assign.
3. Admin offer / driver accept.

### 3.5 Driver Progress

- Progress Order Aktif
- Order Accepted
- Menuju Pickup
- Tiba di Pickup
- Pickup / Ambil Pesanan
- Menuju Customer
- Tiba di Customer
- Completed
- Progress Timeline
- Progress History
- Progress Timestamp
- GPS Snapshot per Progress
- Exception / Kendala

### 3.6 Tracking dan Operations Map

- Live Tracking Order
- Live Driver Map
- Titik Driver
- Titik Pickup
- Titik Tujuan
- Driver Aktif
- Driver STAY
- Driver ON PROGRESS
- Driver BREAK
- Last Known Location
- Snapshot GPS
- Tracking History

Map merupakan alat internal operasi. Customer tidak mendapatkan live map driver.

### 3.7 Driver management

- Data Driver
- Driver Detail
- Driver Onboarding
- Self-registration Review
- Admin Registration
- Verifikasi Perubahan Driver
- Dokumen Driver
- Rating Driver
- Reward Driver
- BPJSTK Driver
- Status Driver
- Setoran Driver
- Denda Target
- Iuran Operasional
- Income dan Settlement Driver
- Device / Session Driver

Dokumen onboarding Driver mencakup KTP, SIM, STNK, foto kendaraan, foto diri, dan rekening / informasi pembayaran.

### 3.8 Merchant management

- Data Merchant
- Merchant Detail
- Verification Status
- Branch / Outlet
- Operating Hours
- Product Catalog
- Product Availability
- Promo
- Merchant Staff
- Rating Merchant
- Merchant Incident
- Merchant Settlement Summary

### 3.9 Pelanggan

- Data Pelanggan
- Customer Detail
- Guest Customer
- Customer Account
- Saved Addresses
- Loyalty Pelanggan
- Reward Customer
- Rating History
- Order History
- Customer Support History

### 3.10 Keuangan

- Setoran Driver
- Missing Deposit Queue
- Late Deposit Monitoring
- Partial Match Reconciliation
- Klaim Transfer
- Failed Transfer Record
- History Mutasi
- Cash Position
- Financial Accounts
- Iuran Operasional
- Denda Target
- Driver Settlement
- Merchant Fee
- Merchant Settlement
- Refund
- Finance Corrections
- Finance Reports

### 3.11 Approval Inbox

- Refund Approval
- Finance Correction Approval
- Settlement Approval
- Sensitive Operational Action
- AI Action Approval
- Permission Change Approval
- Approval History

### 3.12 AI

- Ask Cak Ed
- Executive Assistant
- Business Insight
- Operations Insight
- Finance Insight
- Driver Insight
- Customer Insight
- AI Reports
- AI Alerts
- Agent Activity
- Agent Approval
- AI Configuration

### 3.13 Laporan

- Executive Report
- Operational Report
- Order Report
- Driver Report
- Merchant Report
- Customer Report
- Finance Report
- Settlement Report
- Incident Report
- Rating Report
- AI Report

### 3.14 Master Data

- Layanan
- Ongkir berdasarkan Region
- Divisi
- Biaya Tambahan
- Charge Fee
- Aturan Reward
- Aturan Charge
- Komisi Driver
- Merchant Fee
- Jam Operasional
- Branch / Area
- Geofencing & System
- Marketplace Ranking
- Manual Pinning Merchant / Produk
- Payment Method
- Cancel Reason
- Incident Reason
- Notification Rules

### 3.15 User, Role, dan Settings

- User
- Role
- Hak Akses / Permission
- Profil Owner
- Notifikasi
- System Settings
- WhatsApp Provider / Adapter
- Multiple WhatsApp Number
- Routing Area / Cabang
- AI Settings
- Audit Log
- Session dan Device Security
- Backup / Recovery Settings

---

## 4. Admin Operasional Sitemap

### 4.1 Desktop navigation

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

### 4.2 Dashboard

- Order aktif
- Driver status
- Incoming offer
- Order belum mendapat driver
- Alert
- Stuck order
- Incident
- Quick action
- Daily operations summary

### 4.3 Transaksi

- Order Baru
- Order Waiting Admin
- Order Waiting Driver
- Order Aktif
- Order Selesai
- Order Cancelled
- Riwayat Order
- Input Order
- Paste WhatsApp Order
- Review Draft Order
- Edit Order
- Order Detail
- Search dan Quick Filter

### 4.4 Driver dan Dispatch

- Konfirmasi Driver
- Assign Driver
- Direct Assign
- Offer / Broadcast Driver
- Driver Accept / Reject
- Driver Queue / FIFO
- Driver Aktif
- Driver STAY
- Driver ON PROGRESS
- Driver BREAK
- Reassign Driver
- Expired Offer
- Dispatch History

### 4.5 Driver Progress dan Tracking

- Progress Order Aktif
- Timeline Progress
- Kendala / Exception
- Live Tracking Order
- Live Driver Map
- Snapshot GPS
- Last Known Location
- Pickup / Destination View

### 4.6 Driver dan Customer

- Data Driver
- Verifikasi Perubahan Driver
- Rating Driver
- Status Driver
- Data Pelanggan
- Customer Detail
- Customer Order History
- Customer Issue

### 4.7 Merchant dan Master Data Operasional

- Merchant List
- Merchant Detail
- Merchant Open / Closed Status
- Branch / Outlet
- Product Availability
- Operating Hours
- Layanan — read / operational use
- Ongkir — use dan override pada order
- Charge / biaya tambahan — use pada order
- Cancel Reason
- Incident Reason

### 4.8 AI Operations

- Operations Assistant
- Order Monitor
- Dispatch Assistant
- Driver Recommendation
- Stuck Order Detection
- Incident Assistant
- Customer Issue Assistant
- Daily Operations Summary

### 4.9 Laporan dan utility

- Laporan Operasional
- Order Performance
- Driver Performance
- Merchant Performance
- Cancel Report
- Incident Report
- Notification Center
- Profile
- Device / Session

---

## 5. Admin Keuangan Sitemap

### 5.1 Desktop navigation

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

### 5.2 Dashboard

- Settlement summary
- Outstanding
- Cash position
- Payment status
- Missing deposit
- Late deposit
- Partial match
- Failed transfer
- Refund summary
- Finance alert
- Daily financial summary

### 5.3 Transaksi dan pembayaran

- Order Finance View
- Order Detail
- Payment Status
- Edit Payment Status
- Cash / COD
- Transfer Bank
- QRIS
- Payment Instruction
- Payment History
- Invoice View
- Invoice History

### 5.4 Setoran dan settlement

- Setoran Driver
- Expected Amount
- Amount Deposited
- Proof
- Deposit Status
- Missing Deposit Queue
- Late Deposit Monitoring
- Deposit Correction
- Driver Settlement
- Settlement History
- Merchant Settlement
- Pending Settlement
- Completed Settlement

### 5.5 Rekonsiliasi dan koreksi

- Financial Accounts
- Cash Position
- History Mutasi
- Partial Match Reconciliation
- Failed Transfer Record
- Finance Corrections
- Reconciliation History
- Audit Trail

### 5.6 Refund dan finance reports

- Refund Request
- Refund Review
- Refund Approval
- Refund History
- Laporan Keuangan
- Revenue
- Commission
- Promo / Reward Impact
- Merchant Fee
- Driver Settlement Report
- Outstanding Report
- Daily / Weekly / Monthly Report

### 5.7 AI Finance

- Finance Assistant
- Reconciliation
- Driver Settlement Draft
- Anomaly Detection
- Missing Payment
- Setoran Driver Check
- Daily Financial Summary
- Finance Report

### 5.8 Finance boundary

Admin Keuangan boleh melihat detail order yang diperlukan untuk finance, mengubah status pembayaran, mengoreksi setoran, melakukan settlement, melihat data merchant, serta melihat data Driver / Customer sebatas kebutuhan finansial. Admin Keuangan tidak mengubah permission, master layanan, ongkir, atau setting AI yang khusus Owner.

---

## 6. Driver Sitemap

Driver adalah portal mobile-first, cepat, minim langkah, dan mendukung koneksi buruk.

### 6.1 Bottom navigation

```text
Home
Orders
Progress
AI
More
```

### 6.2 Home

- Status Driver
  - STAY
  - ON PROGRESS
  - BREAK
- Quick Actions
  - Input Order
  - Paste WhatsApp Order
  - Update Status
  - Setoran Harian
  - Report Problem
- Active Orders
- Incoming Offers
- Income Today
- Daily Deposit Status
- Notifications
- AI Help Shortcut

### 6.3 Incoming Offers

- Offer List
- Countdown 60 detik
- Order Summary
- Pickup
- Destination
- Ongkir
- Accept
- Reject
- Expired Offer History
- Assigned Order Confirmation

### 6.4 Active Orders

- Semua Order Aktif
- Group by Progress
- Order Detail
- Customer Info
- Pickup
- Destination
- Ongkir
- Payment Method
- Notes
- Contact Customer
- Progress Action

Tidak ada batas maksimum order aktif dari sisi sistem. Tampilan wajib tetap terkelompok dan terbaca saat order aktif banyak.

### 6.5 Driver Progress

- Accepted
- Menuju Pickup
- Tiba di Pickup
- Pickup / Ambil Pesanan
- Menuju Customer
- Tiba di Customer
- Completed
- Progress Timestamp
- Progress History
- Optional Photo Pickup
- Optional Photo Delivery

Progress order diubah manual oleh Driver. GPS dapat menjadi data pendukung dan validasi operasional, tetapi sistem tidak mengubah progress otomatis berdasarkan GPS.

### 6.6 Self Input Order

- Pilih Layanan
- Customer
- Pickup
- Destination
- Region
- Ongkir
- Payment Method
- Notes
- Review
- Submit

Order self-input tercatat sebagai order milik Driver tersebut.

### 6.7 Paste WhatsApp Order

- Paste Chat
- AI Parse
- Structured Draft
- Field Confidence
- Edit Draft
- Confirm
- Create Order
- Parse History
- Failed Parse

AI hanya membuat draft. Driver wajib mengedit atau mengonfirmasi sebelum order resmi dibuat.

### 6.8 Incident / Problem Center

- Customer Tidak Merespons
- Lokasi Tidak Ditemukan
- Merchant Tutup
- Produk Kosong
- Kendaraan Bermasalah
- Order Bermasalah
- Lainnya
- Incident History

Flow:

```text
Pilih Alasan → Catatan → Bukti Opsional → Submit
```

### 6.9 Contact

- Hubungi Customer
- Hubungi Admin
- Hubungi Merchant

Kontak dilakukan melalui action yang dikendalikan sistem; nomor yang tidak diperlukan tidak diekspos.

### 6.10 Setoran dan income

- Setoran Hari Ini
- Expected Amount
- Amount Deposited
- Proof
- Status
- Notes
- Deposit History
- Income Today
- Daily Income
- Weekly Income
- Monthly Income
- Commission
- Deductions
- Settlement History

### 6.11 AI Driver

- Driver Assistant
- FAQ
- SOP
- Order Help
- Incident Help
- Ringkasan Hari Ini

AI Driver tidak menentukan accept / reject, area ramai, atau prioritas multi-order.

### 6.12 Profile, security, dan offline

- Personal Data
- Vehicle
- KTP
- SIM
- STNK
- Photo
- Bank / Payment Info
- Documents
- Verification Status
- Current Device
- Active Sessions
- Revoke Device
- Login History
- Online / Offline Indicator
- Unsynced Actions
- Pending Upload
- Retry Sync
- Last Sync Time

Offline queue terbatas pada draft note, draft progress, dan photo queue. Submit final dan aksi yang membutuhkan server tetap memerlukan kondisi koneksi yang aman.

---

## 7. Merchant Sitemap

Merchant portal dibuat sederhana dan order-first; bukan ERP penuh.

### 7.1 Desktop navigation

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

### 7.2 Mobile navigation

```text
Home
Orders
Products
Performance
More
```

### 7.3 More

- Promo
- Product Availability
- Operating Hours
- Branch / Outlet
- Ratings
- Finance Summary
- Incidents
- AI / Help
- Profile
- Staff Access

### 7.4 Home

- Incoming Orders
- Processing Orders
- Completed Orders Today
- Sales Summary
- Product Availability Alert
- Promo Alert
- Performance Summary
- Notifications
- Quick Actions
  - Add Product
  - Update Availability
  - View New Orders
  - Set Promo

### 7.5 Orders

- New Orders
- Processing
- Ready
- Completed
- Cancelled
- Order Detail
- Order History

Order Detail menampilkan Order ID, customer, item, variant / add-on, notes, total, status, waktu, driver, dan ringkasan payment status.

Action yang tersedia:

- Accept / process
- Ready for pickup
- Report issue
- Contact admin

### 7.6 Products dan Categories

**Products**

- Product List
- Add Product
- Edit Product
- Category
- Price
- Promo Price
- Photo
- Variant
- Topping / Add-on
- Size
- Level
- Availability
- Product Status

**Categories**

- Category List
- Add Category
- Edit Category
- Reorder Category
- Active / Inactive

### 7.7 Product Availability

- Available
- Unavailable
- Bulk Update
- Temporary Unavailable
- Availability History

### 7.8 Promo, hours, dan branch

**Promo**

- Active Promo
- Scheduled Promo
- Expired Promo
- Promo Price
- Promo History

**Operating Hours**

- Daily Hours
- Temporary Close
- Holiday Close
- Special Hours
- Branch Hours

**Branch / Outlet**

- Branch List
- Branch Detail
- Operating Hours per Branch
- Products per Branch
- Status
- Contact
- Area

### 7.9 Performance dan rating

- Order Count
- Sales Summary
- Best Product
- Cancel Rate
- Rating
- Promo Performance
- Product Performance
- Merchant Rating
- Review List
- Rating Trend
- Feedback

### 7.10 Finance Summary

- Gross Sales
- Merchant Fee
- Pending Settlement
- Completed Settlement
- Settlement History

Merchant hanya melihat ringkasan keuangan dan settlement miliknya, bukan detail finance internal Cak Ed.

### 7.11 Incidents, AI, profile, dan staff

**Incident Center**

- Product Unavailable
- Order Issue
- Pickup Delay
- Merchant Closed
- Customer Issue
- Driver Issue
- Incident History

**AI / Help**

- FAQ
- Product Help
- Order Help
- Promo Help
- SOP

**Profile**

- Merchant Info
- Logo / Photo
- Contact
- Address
- Region
- Branch
- Documents
- Verification Status

**Staff Access**

- Merchant Owner
- Merchant Staff
- Simple Role
- Session / Device

**Search**

- Order
- Product
- Customer Name
- Order ID

---

## 8. Customer Sitemap

Customer portal harus paling sederhana, cepat, dan service-first.

### 8.1 Bottom navigation

```text
Home
Orders
Tracking
AI
Profile
```

Reward, Promo, Payment, Invoice, Support, dan halaman tambahan lain masuk melalui Home, Profile, atau context halaman terkait agar bottom navigation tetap bersih.

### 8.2 Home

- Greeting
- Region / Area Aktif
- Service Cards
  - Ed Food
  - Ed Bike
  - Ed Send
  - Ed Shop
  - Ed Car
- Active Order
- Promo
- Featured Merchant
- Recommended Product
- Reward Highlight
- Notification
- AI Shortcut

### 8.3 Ed Food

- Food Home
- Search Makanan / Merchant
- Categories
- Merchant
- Product
- Promo
- Produk Populer
- Produk Terbaru
- Filter Kategori
- Filter Merchant
- Filter Harga
- Filter Promo
- Product Detail
- Variant
- Topping / Add-on
- Size
- Level
- Product Notes
- Cart
- Checkout
- Delivery Address
- Ongkir
- Reward
- Payment Method
- Total
- Order Success

Marketplace Food menggunakan kombinasi kategori, merchant, dan produk rekomendasi. Urutan dapat mempertimbangkan region, popularitas, promo, dan manual pinning admin.

### 8.4 Ed Shop

- Shop Home
- Search Product
- Categories
- Merchant / Shop
- Product
- Promo
- Filter Kategori
- Filter Merchant
- Filter Harga
- Filter Promo
- Product Detail
- Variant
- Quantity
- Cart
- Checkout
- Address
- Ongkir
- Reward
- Payment Method
- Total
- Order Success

Ed Shop menggunakan engine marketplace yang sama dengan Ed Food, dengan konteks toko / UMKM / retail.

### 8.5 Ed Bike

- Pickup
- Destination
- Customer Data
- Detail Perjalanan
- Notes
- Region-based Fare
- Payment Method
- Review
- Submit
- Order Success

### 8.6 Ed Send

- Sender
- Recipient
- Pickup
- Destination
- Item Detail
- Item Type
- Size / Weight bila diperlukan
- Notes
- Region-based Fare
- Payment Method
- Review
- Submit
- Order Success

### 8.7 Ed Car

- Pickup
- Destination
- Passenger Info
- Jumlah Penumpang
- Jadwal bila diperlukan
- Notes
- Region-based Fare
- Payment Method
- Review
- Submit
- Order Success

### 8.8 Orders

- Waiting Admin
- Waiting Driver
- Active
- Completed
- Cancelled
- Order History
- Order Detail
- Search Order

Semua order dari portal Customer dibuat di sistem dengan status awal `WAITING_ADMIN` sebelum diteruskan ke operasi / Driver.

### 8.9 Tracking

- Order Status
- Progress Card
- Timeline
- Driver Info
- Contact Driver
- Order Summary
- Payment
- Invoice
- Share WhatsApp
- Estimated Arrival bila tersedia

Tracking Customer menggunakan progress dan timeline. Tidak ada live map driver dan nomor HP Driver tidak ditampilkan.

### 8.10 Reward

- Reward Available
- Reward Expiry
- Free Delivery Reward
- Reward History
- Used Reward
- Promo Restriction Info
- Claim Reward

Reward gratis ongkir berlaku untuk semua layanan reguler, memberi potongan 15% dari total ongkir, memiliki masa berlaku, dan tidak dapat digabung dengan promo lain.

### 8.11 Promo

- Active Promo
- Food Promo
- Shop Promo
- Eligible Promo
- Promo Terms
- Promo History

Promo memiliki halaman sendiri, terpisah dari Reward.

### 8.12 Notifications

- Order Update
- Driver Assigned
- Promo
- Reward
- Payment
- System

### 8.13 AI Customer

- Ask Cak Ed
- Choose Service
- Find Product
- Build Cart
- Track Order
- FAQ
- Create Draft Order

AI boleh membantu sampai draft order dan cart. Submit final tetap dilakukan Customer.

### 8.14 Profile dan Saved Addresses

**Profile**

- Name
- WhatsApp
- Saved Addresses
- Favorite Address
- GPS Point
- Notes
- Login / OTP
- Devices
- Preferences

**Saved Addresses**

- Home
- Work
- Other
- Favorite
- Add Address
- Edit Address
- Delete Address

### 8.15 Payment dan Invoice

**Payment**

- Cash / COD
- Transfer
- QRIS
- Payment Instruction
- Payment Status
- Payment History

**Invoice**

- Draft Invoice
- Final Invoice
- Download JPG
- Share WhatsApp
- Invoice History

Draft invoice dibuat saat order dibuat. Final invoice dibuat saat order selesai. Nomor invoice berbeda dari Order ID.

### 8.16 Ratings, Support, dan Cancel Order

**Ratings**

- Rate Driver
- Rate Merchant
- Review
- Rating History

**Support Center**

- FAQ
- Order Issue
- Payment Issue
- Driver Issue
- Merchant Issue
- Contact Admin
- Create Support Request

**Cancel Order**

- Cancel Action
- Structured Cancel Reason
- Cancel Fee Warning
- Confirm Cancel
- Cancel History

Untuk alasan **lokasi tidak ditemukan**, tampilkan fee sebesar 100% ongkir sebelum Customer mengonfirmasi pembatalan.

---

## 9. Global Order Entry dan Lifecycle

### 9.1 Customer portal

```text
Customer
  ↓
Pilih layanan
  ↓
Isi order / pilih produk
  ↓
Checkout
  ↓
CREATE ORDER DI DATABASE
  ↓
Order ID
  ↓
WAITING_ADMIN
  ↓
Notifikasi / link WhatsApp Admin
  ↓
Admin review
  ↓
Offer / Assign Driver
  ↓
Driver Accept
  ↓
Driver Progress Manual
  ↓
Completed / Cancelled
```

### 9.2 WhatsApp order

```text
Customer WhatsApp
  ↓
Admin atau Driver paste teks WhatsApp
  ↓
AI parsing
  ↓
Structured Draft
  ↓
Konfirmasi manusia
  ↓
Order resmi dibuat
  ↓
Lifecycle order yang sama
```

### 9.3 Driver assignment

```text
Driver self-input
atau
Admin direct assign
atau
Admin offer / broadcast
  ↓
Driver accept / confirm
  ↓
Order aktif
```

Offer Driver memakai timeout 60 detik. Queue menggunakan hybrid FIFO + jarak + status Driver. Satu order hanya boleh dimenangkan oleh satu Driver.

### 9.4 Progress Driver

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

Exception dapat berupa Customer tidak merespons, lokasi tidak ditemukan, Merchant tutup, produk kosong, kendaraan bermasalah, atau kendala lain.

---

## 10. Access Boundary Utama

### 10.1 Ringkasan kewenangan

| Area | Owner / Super Admin | Admin Operasional | Admin Keuangan | Driver | Merchant | Customer |
|---|---|---|---|---|---|---|
| Order dan dispatch | Kontrol penuh | Kelola operasi | Lihat sesuai kebutuhan finance | Self-input / assigned order | Kelola order merchant | Buat dan lihat order sendiri |
| Ongkir | Ubah master | Override pada order | Tidak mengubah master | Menggunakan nilai order | Melihat konteks order | Melihat nilai checkout |
| Keuangan | Kontrol penuh | Nominal order, bukan detail finance penuh | Detail finance, settlement, refund | Setoran dan income sendiri | Ringkasan settlement sendiri | Payment dan invoice sendiri |
| Permission | Kelola | Tidak | Tidak | Tidak | Staff scope sendiri | Tidak |
| AI settings | Owner-only | Tidak | Tidak | Tidak | Tidak | Tidak |
| Merchant data | Kontrol lintas merchant | Operasional | Kebutuhan finance | Tidak | Merchant scope sendiri | Discovery publik |
| Customer data | Kontrol lintas customer | Kebutuhan operasi | Kebutuhan finance | Customer order yang ditangani | Customer order merchant | Data sendiri |
| Tracking | Internal penuh | Internal operasi | Sesuai kebutuhan finance | Progress sendiri | Pickup / order merchant | Status dan timeline, bukan live map |

### 10.2 Owner-only critical settings

Khusus Owner / Super Admin:

- Mengubah ongkir master.
- Mengubah master layanan.
- Mengubah hak akses / permission.
- Mengubah setting AI.

### 10.3 Admin Operasional

Boleh:

- Edit order.
- Mengganti Driver.
- Cancel order.
- Override ongkir pada order.
- Melihat nominal order.
- Menjalankan dispatch dan menangani exception.

Tidak boleh mengakses detail keuangan penuh.

### 10.4 Admin Keuangan

Boleh:

- Melihat detail order untuk kebutuhan finance.
- Mengubah status pembayaran.
- Mengoreksi setoran Driver.
- Melakukan settlement.
- Melakukan approval refund.
- Melihat data Merchant, Driver, dan Customer yang diperlukan untuk finance.

Tidak boleh mengubah master layanan, ongkir, permission, atau setting AI Owner.

### 10.5 Driver

- Hanya mengelola order self-input dan order yang ditugaskan / diterima.
- Tidak dapat mengubah master ongkir atau permission.
- Progress dilakukan manual.
- Foto pickup dan delivery bersifat opsional.
- GPS aktif saat Driver online, termasuk STAY dan ON PROGRESS.
- Satu Driver dapat memiliki banyak order aktif.

### 10.6 Merchant

- Hanya mengelola data, produk, promo, branch, staff, dan order dalam scope Merchant / outlet-nya.
- Finance hanya berupa ringkasan gross sales, fee, pending settlement, completed settlement, dan history.
- Tidak mendapat akses detail finance internal Cak Ed.
- Tidak dapat mengubah assignment Driver, permission global, ongkir master, atau setting AI.

### 10.7 Customer

- Dapat menggunakan layanan tanpa login.
- Dapat melihat dan mengelola data Customer sendiri.
- Dapat melihat order, payment, invoice, reward, rating, dan support miliknya.
- Tidak melihat live map Driver.
- Tidak melihat nomor HP Driver secara langsung.
- Submit order final tetap harus dilakukan Customer, termasuk order yang dibantu AI.

### 10.8 AI authority boundary

- AI tidak mengakses database secara langsung; AI menggunakan tool / API dan service layer Cak Ed.
- AI order parsing hanya menghasilkan draft sampai manusia mengonfirmasi.
- AI Customer dapat membantu sampai draft order; Customer melakukan submit final.
- AI Dispatch dapat offer dan reassign sesuai rule FIFO / hybrid.
- AI Operations dapat mengirim reminder, membuat incident, dan melakukan escalation; auto-close hanya untuk kasus aman dan rule-based.
- AI Finance dapat analisis, membuat draft, dan menandai transaksi matched / reconciled; AI tidak memindahkan uang.
- AI Fraud dapat melakukan flag dan temporary restriction; ban permanen tetap manusia.
- AI Driver berfungsi sebagai FAQ / SOP assistant.
- Aksi high-impact menggunakan Approval Inbox dan human approval.

---

## 11. Non-negotiable Sitemap Rules

1. Customer tracking menggunakan **status, progress card, dan timeline**, bukan live map Driver.
2. WhatsApp tidak menggantikan database order; order resmi tetap tercatat di sistem.
3. Semua order portal Customer masuk `WAITING_ADMIN` sebelum proses dispatch.
4. Driver mendukung self-input order dan order dari Admin.
5. Driver dapat memiliki lebih dari satu order aktif tanpa limit sistem.
6. Offer Driver menggunakan timeout 60 detik.
7. Ongkir utama berasal dari Master Data berdasarkan Region.
8. Reward tidak dapat digabung dengan promo lain.
9. Cancel reason harus structured; lokasi tidak ditemukan menampilkan fee 100% ongkir.
10. Invoice draft dibuat saat order dibuat; final invoice dibuat saat order selesai.
11. Merchant Finance hanya ringkasan merchant settlement.
12. Admin Operasional tidak mendapat detail finance penuh.
13. AI tidak melakukan aksi finansial nyata atau perubahan high-impact tanpa authority dan approval.
14. Semua portal menyediakan AI entry point yang sesuai tugas role.
15. Setiap perubahan sitemap setelah dokumen ini berstatus final harus melalui keputusan Owner dan versioning.

---

## 12. Final Status

```text
SITEMAP_FINAL.md
Status: APPROVED / FINAL
Version: v1.0

Role Review:
- Super Admin / Owner: COMPLETE
- Admin Operasional: COMPLETE
- Admin Keuangan: COMPLETE
- Driver: COMPLETE
- Merchant: COMPLETE
- Customer: COMPLETE
```

Dokumen ini menjadi dasar untuk `ROLE_LAYOUTS_FINAL.md`, `WIREFRAMES_FINAL.md`, `README.md`, `AGENTS.md`, `RBAC.md`, `APPROVAL_MATRIX.md`, dan dokumentasi teknis Cak Ed V2 berikutnya.

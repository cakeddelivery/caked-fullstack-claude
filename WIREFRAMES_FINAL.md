# CAK ED V2
## WIREFRAMES FINAL

**Status:** `APPROVED / FINAL`  
**Version:** `v1.0`  
**Fungsi:** Source of Truth untuk hierarki wireframe, urutan informasi, primary action, dan alur halaman kritis Cak Ed V2.  
**Sumber layout:** [`ROLE_LAYOUTS_FINAL.md`](ROLE_LAYOUTS_FINAL.md)  
**Sumber sitemap:** [`SITEMAP_FINAL.md`](SITEMAP_FINAL.md)

> Wireframe dalam dokumen ini menetapkan struktur dan prioritas informasi. Dokumen ini tidak menetapkan warna final, ukuran pixel final, atau implementasi komponen teknis.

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

## 2. Wireframe Conventions

### 2.1 Prinsip pembacaan

- Wireframe dibaca dari atas ke bawah pada mobile.
- Wireframe desktop dibaca dari kiri ke kanan: navigasi, konteks, content, action/detail.
- Setiap halaman memiliki satu primary action pada satu konteks.
- Status, alert, dan next action tidak boleh tersembunyi di bawah informasi sekunder.
- Detail drawer dipakai untuk inspeksi cepat; halaman penuh dipakai untuk pekerjaan panjang atau audit.
- Tabel admin berubah menjadi card pada mobile, kecuali tabel teknis yang memang membutuhkan perbandingan kolom.

### 2.2 Simbol

```text
┌──────────────┐  container / card
│              │
└──────────────┘

[Primary CTA]   aksi utama
[Secondary]     aksi sekunder
[•••]           more actions
→               alur berikutnya
↓               urutan vertikal
◉               status aktif
○               status belum aktif
⚠               warning / exception
✓               completed / success
```

### 2.3 Shared states

Semua halaman perlu memiliki keadaan berikut bila relevan:

- Default / loaded.
- Loading dengan skeleton untuk list/card/page content.
- Empty dengan icon / illustration, penjelasan, dan CTA.
- Error contextual dengan retry.
- Permission denied.
- Offline atau pending sync untuk Driver.
- Success dengan toast dan state update langsung.

---

## 3. Global Shell Wireframes

### 3.1 Desktop shell

```text
┌──────────────────────────────────────────────────────────────┐
│ [Logo]  Breadcrumb / Page Title       [Search] [Bell] [User] │
├─────────────────┬────────────────────────────────────────────┤
│                 │ Page Header                                 │
│ Collapsible     │ Title                 [Primary CTA]          │
│ Sidebar         │ Description / Context                       │
│                 ├────────────────────────────────────────────┤
│ Active Menu     │ Filters / Tabs / Quick Actions               │
│                 ├────────────────────────────────────────────┤
│                 │ Main Content                                 │
│                 │                                               │
│                 │                                               │
└─────────────────┴────────────────────────────────────────────┘
```

### 3.2 Mobile shell

```text
┌──────────────────────────────┐
│ [Back]  Page Title    [Bell] │
├──────────────────────────────┤
│ Context / Status / Alert      │
├──────────────────────────────┤
│ Main prioritized content     │
│                              │
│                              │
├──────────────────────────────┤
│ Home Orders AI Profile More  │
└──────────────────────────────┘
```

### 3.3 Standard page header

```text
┌────────────────────────────────────────────────────────────┐
│ Page Title                              [Primary CTA]       │
│ Short description / context                                  │
├────────────────────────────────────────────────────────────┤
│ [Search] [Filter] [Tabs] [Date] [Export] [More]             │
└────────────────────────────────────────────────────────────┘
```

Mobile variant:

```text
┌──────────────────────────────┐
│ Page Title             [•••] │
│ Short context                │
├──────────────────────────────┤
│ [Search]        [Filter]     │
└──────────────────────────────┘
```

---

## 4. Super Admin / Owner Wireframes

### 4.1 Owner dashboard

```text
┌────────────────────────────────────────────────────────────┐
│ Dashboard                         [Ask Cak Ed] [More]      │
│ Ringkasan kondisi bisnis hari ini                           │
├────────────┬────────────┬────────────┬────────────────────┤
│ Orders     │ Active     │ Revenue    │ Drivers Online      │
│ Today      │ Orders     │ Today      │                     │
├────────────┴────────────┴────────────┴────────────────────┤
│ ⚠ NEEDS ATTENTION                                         │
│ [Order stuck] [Settlement mismatch] [Merchant delayed]    │
├─────────────────────────────────┬─────────────────────────┤
│ Cross-division summary           │ Approval Inbox           │
│ Operations / Finance / Merchant  │ 4 requests              │
│ Customer / Driver                │ [Open Inbox]             │
├─────────────────────────────────┼─────────────────────────┤
│ AI Alerts                        │ Today's Tasks            │
│ [View all]                       │ [View all]               │
└─────────────────────────────────┴─────────────────────────┘
```

Priority order:

1. Needs Attention.
2. KPI.
3. Approval Inbox.
4. Cross-division summary.
5. AI alerts and tasks.

### 4.2 Owner order management

```text
┌────────────────────────────────────────────────────────────┐
│ Transactions                    [New Order] [Paste WA]     │
├────────────────────────────────────────────────────────────┤
│ [Search order] [Status] [Service] [Region] [Date] [More]   │
├────────────────────────────────────────────────────────────┤
│ ID       Service  Customer  Driver  Status   Total  Action │
│ CED-001  Food     Jun       Budi    Waiting  RpX    [View]  │
│ CED-002  Send     Ani       -       Dispatch RpX    [View]  │
│ CED-003  Bike     Sari      Deni    Active   RpX    [View]  │
└────────────────────────────────────────────────────────────┘
```

Detail drawer:

```text
┌────────────────────────────────────┐
│ CED-001                    [Open]  │
├────────────────────────────────────┤
│ WAITING_ADMIN                       │
│ Next: Review order                  │
├────────────────────────────────────┤
│ Customer / Merchant / Service       │
├────────────────────────────────────┤
│ Pickup → Destination                │
├────────────────────────────────────┤
│ Item / Payment / Total              │
├────────────────────────────────────┤
│ Timeline                            │
├────────────────────────────────────┤
│ [Assign] [Offer] [Edit] [Cancel]   │
└────────────────────────────────────┘
```

### 4.3 Owner dispatch and driver board

```text
┌────────────────────────────────────────────────────────────┐
│ Driver & Dispatch                 [Assign] [Broadcast]     │
├────────────────────────────────────────────────────────────┤
│ Orders waiting      Offers active       Expired offers     │
├───────────────────────┬────────────────┬───────────────────┤
│ ORDER QUEUE            │ DRIVER QUEUE   │ OFFER DETAIL      │
│ CED-001                │ STAY           │ CED-001           │
│ CED-002                │ Budi           │ 00:42             │
│ CED-003                │ Sari           │ [Reassign]        │
│ [Select order]         │ ON PROGRESS    │ [View order]      │
│                        │ Deni (2)       │                   │
└───────────────────────┴────────────────┴───────────────────┘
```

Offer detail wajib menampilkan timeout 60 detik, kandidat Driver, status Driver, konteks pickup, ongkir, dan history offer.

### 4.4 Owner progress and internal tracking

```text
┌────────────────────────────────────────────────────────────┐
│ Driver Progress / Tracking                                 │
├────────────────────────────────────────────────────────────┤
│ [Order] [Driver] [Status] [Region] [Last update]           │
├──────────────────────────────┬─────────────────────────────┤
│ ACTIVE PROGRESS               │ INTERNAL MAP               │
│ CED-001  Menuju Pickup        │ Driver point               │
│ CED-002  Pickup               │ Pickup point               │
│ CED-003  Menuju Customer      │ Destination point          │
├──────────────────────────────┴─────────────────────────────┤
│ Selected order timeline + GPS snapshots                     │
└────────────────────────────────────────────────────────────┘
```

Map bersifat internal. Customer tidak melihat live map ini.

### 4.5 Owner finance and approval

```text
┌────────────────────────────────────────────────────────────┐
│ Approval Inbox                                               │
├──────────────────────────────┬─────────────────────────────┤
│ REQUESTS                      │ REQUEST DETAIL              │
│ Refund CED-001                │ Refund request              │
│ Settlement Driver Budi        │ Target: CED-001             │
│ AI action: reassign           │ Impact: RpX                 │
│ Permission change             │ Reason / evidence           │
│                              │ [Approve] [Reject]            │
└──────────────────────────────┴─────────────────────────────┘
```

### 4.6 Owner AI Control Center

```text
┌────────────────────────────────────────────────────────────┐
│ Ask Cak Ed                         Hermes: Operational      │
├────────────────────────────────────────────────────────────┤
│ [Tanyakan kondisi bisnis...]                    [Send]     │
├────────────────────────────────────────────────────────────┤
│ Quick actions: [Morning Brief] [Orders] [Revenue]          │
├─────────────────────────────────┬─────────────────────────┤
│ Structured answer                │ Agent activity           │
│ 3 findings                       │ Dispatch Agent           │
│ 2 recommendations                │ Finance Agent            │
│ [View evidence]                  │ Operations Agent         │
├─────────────────────────────────┴─────────────────────────┤
│ Action preview when an action needs approval                │
└────────────────────────────────────────────────────────────┘
```

---

## 5. Admin Operasional Wireframes

### 5.1 Operations dashboard

```text
┌────────────────────────────────────────────────────────────┐
│ Operations Command Center                         [New]     │
├────────────┬────────────┬────────────┬────────────────────┤
│ New Orders │ Waiting    │ Active     │ Stuck / Alerts      │
│            │ Driver     │ Orders     │                     │
├────────────┴────────────┴────────────┴────────────────────┤
│ ⚠ NEEDS ATTENTION                                         │
│ CED-001 no driver │ CED-002 pickup delay │ Merchant issue  │
├─────────────────────────────────┬─────────────────────────┤
│ Driver Status                    │ Active Order Queue       │
│ STAY 12                          │ grouped by progress      │
│ ON PROGRESS 21                   │ [Open order]             │
│ BREAK 4                          │                         │
├─────────────────────────────────┼─────────────────────────┤
│ Incident Feed                    │ AI Operations Summary    │
└─────────────────────────────────┴─────────────────────────┘
```

### 5.2 Operations order view

```text
┌────────────────────────────────────────────────────────────┐
│ Transaksi                              [Input] [Paste WA]   │
├────────────────────────────────────────────────────────────┤
│ [Status] [Service] [Driver] [Merchant] [Region] [Search]  │
├────────────────────────────────────────────────────────────┤
│ WAITING ADMIN                                              │
│ CED-001  Food  [Review] [Offer]                            │
├────────────────────────────────────────────────────────────┤
│ WAITING DRIVER                                             │
│ CED-002  Send  [Assign] [Broadcast]                        │
├────────────────────────────────────────────────────────────┤
│ ACTIVE                                                     │
│ CED-003  Bike  [Track] [Issue]                             │
└────────────────────────────────────────────────────────────┘
```

### 5.3 Dispatch action sheet

```text
┌──────────────────────────────┐
│ Assign CED-002               │
├──────────────────────────────┤
│ Eligible drivers             │
│ ◉ Budi  STAY   FIFO #1       │
│ ○ Sari  STAY   FIFO #2       │
│ ○ Deni  PROGRESS 2 orders    │
├──────────────────────────────┤
│ [Direct Assign]              │
│ [Request Driver Accept]      │
│ [Broadcast Offer]            │
└──────────────────────────────┘
```

### 5.4 Progress and incident view

```text
┌────────────────────────────────────────────────────────────┐
│ CED-003 — Driver Progress                                  │
├────────────────────────────────────────────────────────────┤
│ Status: Menuju Customer                 [Contact] [Issue]  │
├────────────────────────────────────────────────────────────┤
│ ✓ Accepted                                                 │
│ ✓ Menuju Pickup                                            │
│ ✓ Pickup                                                   │
│ ● Menuju Customer                                          │
│ ○ Tiba di Customer                                         │
│ ○ Completed                                                │
├────────────────────────────────────────────────────────────┤
│ GPS snapshots / notes / evidence                            │
└────────────────────────────────────────────────────────────┘
```

Incident flow:

```text
Issue detected
  ↓
Select structured reason
  ↓
Add note
  ↓
Attach optional evidence
  ↓
Submit incident
  ↓
AI / Admin escalation
```

---

## 6. Admin Keuangan Wireframes

### 6.1 Finance dashboard

```text
┌────────────────────────────────────────────────────────────┐
│ Finance Overview                              [Export]      │
├────────────┬────────────┬────────────┬────────────────────┤
│ Gross Order│ Expected   │ Outstanding│ Pending Settlement  │
│            │ Cash        │            │                     │
├────────────┴────────────┴────────────┴────────────────────┤
│ RECONCILIATION                                             │
│ Matched │ Partial Match │ Missing Deposit │ Failed Transfer│
├─────────────────────────────────┬─────────────────────────┤
│ Finance Alerts                   │ Settlement Queue         │
├─────────────────────────────────┴─────────────────────────┤
│ Recent Transactions                                         │
└────────────────────────────────────────────────────────────┘
```

### 6.2 Finance transaction view

```text
┌────────────────────────────────────────────────────────────┐
│ Transactions                                               │
├────────────────────────────────────────────────────────────┤
│ [Period] [Payment status] [Driver] [Merchant] [Search]     │
├────────────────────────────────────────────────────────────┤
│ Order   Payment  Expected  Actual  Difference  Status      │
│ CED-001 COD      RpX       RpX     Rp0         Matched     │
│ CED-002 Transfer RpX       -       RpX         Missing     │
│ CED-003 QRIS     RpX       RpY     RpZ         Partial     │
└────────────────────────────────────────────────────────────┘
```

### 6.3 Driver deposit and settlement

```text
┌────────────────────────────────────────────────────────────┐
│ Driver Settlement                                           │
├────────────────────────────────────────────────────────────┤
│ [Period] [Driver] [Status] [Difference]                    │
├────────────────────────────────────────────────────────────┤
│ Driver │ Expected │ Deposited │ Difference │ Status         │
│ Budi   │ RpX      │ RpY       │ RpZ        │ Review         │
├────────────────────────────────────────────────────────────┤
│ Selected driver detail                                     │
│ Orders / commission / deductions / proof / audit           │
│ [Create Draft] [Request Review]                             │
└────────────────────────────────────────────────────────────┘
```

### 6.4 Refund and correction approval

```text
┌────────────────────────────────────────────────────────────┐
│ Refund / Correction Review                                  │
├──────────────────────────────┬─────────────────────────────┤
│ REQUEST LIST                 │ DETAIL                      │
│ Refund CED-001               │ Order / payment             │
│ Correction CED-009           │ Requested amount             │
│ Missing deposit Budi         │ Reason                        │
│                              │ Financial impact             │
│                              │ Audit history                │
│                              │ [Approve] [Reject]           │
└──────────────────────────────┴─────────────────────────────┘
```

### 6.5 AI Finance result

```text
┌────────────────────────────────────────────────────────────┐
│ Finance Assistant                                           │
├────────────────────────────────────────────────────────────┤
│ Finding: Difference Rp40.000                               │
│ Evidence: CED-82772 COD belum memiliki setoran             │
├────────────────────────────────────────────────────────────┤
│ Recommended action: Review deposit                          │
│ [Open order] [Create draft] [Dismiss]                        │
└────────────────────────────────────────────────────────────┘
```

---

## 7. Driver Wireframes

### 7.1 Driver Home

```text
┌──────────────────────────────┐
│ Halo, Budi             [Bell]│
├──────────────────────────────┤
│ ● STAY             [Change]  │
├──────────────────────────────┤
│ Setoran Hari Ini             │
│ RpX / RpY          [Detail] │
├──────────────────────────────┤
│ QUICK ACTIONS                │
│ [Input Order] [Paste WA]     │
│ [Update Status] [Problem]    │
├──────────────────────────────┤
│ ACTIVE ORDERS (2)            │
│ CED-001  Menuju Pickup       │
│ CED-002  Pickup              │
├──────────────────────────────┤
│ INCOMING OFFERS (1)          │
│ CED-003  [View]              │
├──────────────────────────────┤
│ Home Orders Progress AI More │
└──────────────────────────────┘
```

### 7.2 Incoming offer

```text
┌──────────────────────────────┐
│ Order Baru             00:42 │
├──────────────────────────────┤
│ Ed Food                      │
│ Pickup: Merchant ABC         │
│ Tujuan: Customer             │
│ Ongkir: RpX                  │
│ Payment: COD                 │
├──────────────────────────────┤
│ [Lihat Detail]               │
│ [Accept]          [Reject]   │
└──────────────────────────────┘
```

Accept / Reject adalah action yang paling dominan dan tidak boleh tersembunyi di bawah fold.

### 7.3 Active order and progress

```text
┌──────────────────────────────┐
│ CED-001              [•••]  │
│ Ed Food                      │
├──────────────────────────────┤
│ Pickup: Merchant ABC         │
│ Tujuan: Customer             │
│ Customer: Jun                │
│ Ongkir: RpX   Payment: COD  │
├──────────────────────────────┤
│ ✓ Accepted                   │
│ ● Menuju Pickup              │
│ ○ Pickup                     │
│ ○ Menuju Customer            │
│ ○ Completed                  │
├──────────────────────────────┤
│ [Tiba di Pickup]             │
│ [Hubungi Merchant]           │
└──────────────────────────────┘
```

Primary button selalu menunjukkan next progress action. Action sekunder berada di menu atau contact section.

### 7.4 Self input order

```text
┌──────────────────────────────┐
│ Input Order          1 / 6   │
├──────────────────────────────┤
│ Pilih layanan                │
│ [Food] [Bike] [Send] [Car]  │
├──────────────────────────────┤
│ [Lanjut]                     │
└──────────────────────────────┘
```

Step berikutnya:

```text
Customer → Pickup → Destination →
Region / Ongkir → Payment / Notes → Review → Submit
```

### 7.5 Paste WhatsApp order

```text
┌──────────────────────────────┐
│ Paste WhatsApp Order         │
├──────────────────────────────┤
│ [Paste chat di sini...]      │
│                              │
│ [Parse dengan AI]            │
├──────────────────────────────┤
│ DRAFT ORDER                  │
│ Service: Ed Food             │
│ Customer: Jun                │
│ Pickup: Merchant ABC         │
│ Destination: ...             │
│ Confidence: 92%              │
│ ⚠ Missing: payment method   │
├──────────────────────────────┤
│ [Edit Draft] [Confirm]       │
└──────────────────────────────┘
```

### 7.6 Incident and offline queue

```text
┌──────────────────────────────┐
│ Report Problem               │
├──────────────────────────────┤
│ [Customer tidak merespons]   │
│ [Lokasi tidak ditemukan]     │
│ [Merchant tutup]             │
│ [Produk kosong]              │
│ [Kendaraan bermasalah]       │
│ [Order bermasalah]           │
├──────────────────────────────┤
│ Catatan                      │
│ [........................]   │
│ Bukti opsional               │
│ [Tambah foto]                │
│ [Submit Incident]            │
└──────────────────────────────┘
```

Offline status:

```text
┌──────────────────────────────┐
│ Sync Status                  │
├──────────────────────────────┤
│ ● Offline                    │
│ Pending upload: 2            │
│ Unsynced actions: 1          │
│ Last sync: 10:42             │
│ [Retry Sync]                 │
└──────────────────────────────┘
```

---

## 8. Merchant Wireframes

### 8.1 Merchant Home

```text
┌──────────────────────────────┐
│ Merchant ABC          [Bell] │
├──────────────────────────────┤
│ [Branch: Main]               │
├──────────────────────────────┤
│ New Orders       8           │
│ Processing       4           │
│ Completed Today  21          │
│ Sales Today      RpX         │
├──────────────────────────────┤
│ ⚠ Product unavailable: 3     │
│ ⚠ Promo ending: 1            │
├──────────────────────────────┤
│ QUICK ACTIONS                │
│ [Add Product] [Availability] │
│ [New Orders] [Set Promo]     │
├──────────────────────────────┤
│ Home Orders Products Perf More│
└──────────────────────────────┘
```

### 8.2 Merchant order card

```text
┌──────────────────────────────┐
│ CED-001              NEW     │
│ Customer: Jun                │
├──────────────────────────────┤
│ 2x Ayam Geprek               │
│ 1x Es Teh                    │
│ Notes: tanpa sambal          │
├──────────────────────────────┤
│ Total RpX   Payment: COD     │
│ Driver: Budi                 │
├──────────────────────────────┤
│ [Process] [Report Issue]     │
└──────────────────────────────┘
```

### 8.3 Product list and edit

```text
┌────────────────────────────────────────────────────────────┐
│ Products                                     [Add Product]  │
├────────────────────────────────────────────────────────────┤
│ [Search] [Category] [Availability] [Branch]                │
├────────────────────────────────────────────────────────────┤
│ Photo  Product          Price  Availability  Action         │
│ img    Ayam Geprek      RpX    Available     [Edit]         │
│ img    Es Teh           RpX    Unavailable   [Edit]         │
└────────────────────────────────────────────────────────────┘
```

Product edit form:

```text
┌──────────────────────────────┐
│ Add / Edit Product           │
├──────────────────────────────┤
│ Photo                        │
│ Name                         │
│ Category                     │
│ Price / Promo Price          │
│ Variant / Topping / Size     │
│ Level                        │
│ Availability                 │
│ Branch                       │
├──────────────────────────────┤
│ [Cancel]         [Save]      │
└──────────────────────────────┘
```

### 8.4 Merchant performance and finance

```text
┌──────────────────────────────┐
│ Performance                  │
├──────────────────────────────┤
│ Orders                       │
│ Sales                        │
│ Best Product                 │
│ Cancel Rate                  │
│ Rating                       │
│ Promo Performance            │
├──────────────────────────────┤
│ [View Details]               │
└──────────────────────────────┘
```

Finance summary:

```text
┌──────────────────────────────┐
│ Finance Summary              │
├──────────────────────────────┤
│ Gross Sales                  │
│ Merchant Fee                │
│ Pending Settlement           │
│ Completed Settlement         │
│ Settlement History           │
└──────────────────────────────┘
```

---

## 9. Customer Wireframes

### 9.1 Customer Home

```text
┌──────────────────────────────┐
│ Halo Jun 👋           [Bell] │
│ Area aktif: Lamongan         │
├──────────────────────────────┤
│ Mau Cak Ed bantu apa?        │
├──────────────┬───────────────┤
│ 🍔 Ed Food   │ 🏍 Ed Bike    │
├──────────────┼───────────────┤
│ 📦 Ed Send   │ 🛒 Ed Shop    │
├──────────────┴───────────────┤
│ 🚗 Ed Car                    │
├──────────────────────────────┤
│ ACTIVE ORDER                 │
│ CED-001  Menuju Customer     │
│ [Lihat Tracking]             │
├──────────────────────────────┤
│ PROMO                        │
│ [horizontal promo cards]     │
├──────────────────────────────┤
│ Merchant pilihan             │
│ Produk rekomendasi           │
│ Reward highlight             │
├──────────────────────────────┤
│ Home Orders Tracking AI Profile│
└──────────────────────────────┘
```

### 9.2 Food / Shop marketplace

```text
┌──────────────────────────────┐
│ Ed Food                      │
│ [Cari makanan / merchant]    │
├──────────────────────────────┤
│ [Makanan] [Minuman] [Promo]  │
├──────────────────────────────┤
│ [Filter]                     │
├──────────────────────────────┤
│ Promo / Featured              │
├──────────────────────────────┤
│ Merchant pilihan             │
│ [merchant cards]             │
├──────────────────────────────┤
│ Produk rekomendasi           │
│ [product cards]              │
├──────────────────────────────┤
│ ┌──────────────────────────┐ │
│ │ 3 item • Rp48.000        │ │
│ │ [Lihat Keranjang]        │ │
│ └──────────────────────────┘ │
└──────────────────────────────┘
```

Filter bottom sheet:

```text
┌──────────────────────────────┐
│ Filter                       │
├──────────────────────────────┤
│ Kategori                     │
│ Merchant                     │
│ Harga                        │
│ Promo                        │
├──────────────────────────────┤
│ [Reset]          [Terapkan]  │
└──────────────────────────────┘
```

### 9.3 Product detail

```text
┌──────────────────────────────┐
│ [Photo / gallery]            │
├──────────────────────────────┤
│ Product name                 │
│ Merchant                     │
│ RpX     RpY promo            │
│ Badge promo                  │
├──────────────────────────────┤
│ Variant / Size / Level       │
│ Topping / Add-on             │
│ Catatan                      │
│ Quantity                     │
├──────────────────────────────┤
│ [Tambah ke Keranjang]        │
└──────────────────────────────┘
```

CTA Add to Cart disabled sampai pilihan wajib selesai, dengan penjelasan field yang belum dipilih.

### 9.4 Cart and checkout

Cart:

```text
┌──────────────────────────────┐
│ Keranjang                    │
├──────────────────────────────┤
│ Merchant / Pickup            │
│ Item 1              [- 1 +] │
│ Item 2              [- 2 +] │
│ Catatan                      │
├──────────────────────────────┤
│ Subtotal        RpX          │
│ Ongkir          RpY          │
│ Reward / Promo  -RpZ         │
│ Total           RpT          │
├──────────────────────────────┤
│ [Lanjut Checkout]            │
└──────────────────────────────┘
```

Checkout:

```text
┌──────────────────────────────┐
│ Checkout                     │
├──────────────────────────────┤
│ 1. Merchant / Pickup         │
│ 2. Items                     │
│ 3. Alamat / Destination      │
│ 4. Ongkir                    │
│ 5. Reward / Promo            │
│ 6. Payment Method            │
│ 7. Catatan                   │
│ 8. Estimasi proses           │
├──────────────────────────────┤
│ TOTAL RpT                    │
│ [Buat Pesanan]               │
└──────────────────────────────┘
```

Semua section terlihat sebelum submit final.

### 9.5 Service order form

```text
┌──────────────────────────────┐
│ Ed Bike                      │
├──────────────────────────────┤
│ Pickup                       │
│ Destination                  │
│ Customer data                │
│ Notes                        │
│ Region-based fare            │
│ Payment method               │
├──────────────────────────────┤
│ Review summary               │
│ [Submit Order]               │
└──────────────────────────────┘
```

Ed Send menambahkan sender, recipient, item detail, dan notes barang. Ed Car menambahkan passenger info, jumlah penumpang, dan jadwal bila diperlukan.

### 9.6 Order success

```text
┌──────────────────────────────┐
│ ✓ Pesanan berhasil dibuat    │
├──────────────────────────────┤
│ Order ID: CED-001            │
│ Status: Waiting Admin        │
│ Ringkasan order              │
│ Total                        │
├──────────────────────────────┤
│ [Lihat Tracking]             │
│ [Share WhatsApp]             │
│ [Lihat Draft Invoice]        │
└──────────────────────────────┘
```

### 9.7 Customer tracking

```text
┌──────────────────────────────┐
│ Tracking CED-001             │
├──────────────────────────────┤
│ ● Menuju Customer            │
│ Driver: Budi                 │
│ [Hubungi Driver]             │
├──────────────────────────────┤
│ ✓ Pesanan dibuat             │
│ ✓ Diproses Admin             │
│ ✓ Driver ditemukan           │
│ ✓ Driver menuju merchant     │
│ ● Pesanan sedang diantar     │
│ ○ Selesai                    │
├──────────────────────────────┤
│ Order summary                │
│ Payment                      │
│ Invoice                      │
│ [Share WhatsApp]             │
└──────────────────────────────┘
```

Tidak ada peta live Driver pada wireframe Customer.

### 9.8 Reward, promo, payment, invoice

Reward card:

```text
┌──────────────────────────────┐
│ Reward Saya                  │
├──────────────────────────────┤
│ Gratis Ongkir                │
│ Potongan 15% ongkir          │
│ Berlaku sampai: tanggal      │
│ Tidak dapat digabung promo   │
├──────────────────────────────┤
│ [Gunakan] [History]          │
└──────────────────────────────┘
```

Promo page:

```text
┌──────────────────────────────┐
│ Promo                        │
├──────────────────────────────┤
│ [Active] [Food] [Shop]       │
│ [Eligible] [History]         │
├──────────────────────────────┤
│ Promo card                   │
│ Terms and conditions         │
└──────────────────────────────┘
```

Invoice page:

```text
┌──────────────────────────────┐
│ Invoice CED-001              │
├──────────────────────────────┤
│ Draft / Final                │
│ Order ID                     │
│ Invoice number               │
│ Items / fee / total          │
├──────────────────────────────┤
│ [Download JPG] [Share WA]   │
└──────────────────────────────┘
```

### 9.9 Customer cancel flow

```text
┌──────────────────────────────┐
│ Batalkan Pesanan?            │
├──────────────────────────────┤
│ Pilih alasan                 │
│ ○ Berubah pikiran            │
│ ○ Pesanan terlalu lama       │
│ ○ Lokasi tidak ditemukan     │
│ ○ Alasan lain                │
├──────────────────────────────┤
│ ⚠ Biaya cancel: 100% ongkir  │
│ Tampil khusus lokasi tidak   │
│ ditemukan.                   │
├──────────────────────────────┤
│ [Kembali] [Konfirmasi]       │
└──────────────────────────────┘
```

### 9.10 Customer AI

```text
┌──────────────────────────────┐
│ Ask Cak Ed                   │
├──────────────────────────────┤
│ Halo, mau pesan atau cek apa?│
├──────────────────────────────┤
│ [Pilih layanan]              │
│ [Cari produk]                │
│ [Buat cart]                  │
│ [Track order]                │
├──────────────────────────────┤
│ Draft action                 │
│ 2x Ayam Geprek level 2      │
│ [Edit Cart] [Lanjut Checkout]│
└──────────────────────────────┘
```

AI tidak menekan submit final untuk Customer.

---

## 10. Shared Critical Flow Wireframes

### 10.1 Customer order sampai tracking

```text
Customer Home
  ↓ pilih service card
Service / Marketplace
  ↓ pilih item atau isi form
Cart / Review
  ↓
Checkout
  ↓ submit final
Order Success: WAITING_ADMIN
  ↓
Admin review
  ↓
Offer / Assign Driver
  ↓
Driver Accept
  ↓
Customer Tracking: timeline
  ↓
Completed
```

### 10.2 WhatsApp paste sampai order resmi

```text
Paste WhatsApp text
  ↓
AI parse
  ↓
Structured draft
  ↓ edit missing fields
  ↓ human confirm
  ↓
Order created
  ↓
Normal order lifecycle
```

Tidak ada jalur AI parse langsung menjadi order final tanpa konfirmasi manusia.

### 10.3 Dispatch offer

```text
Order waiting driver
  ↓
Eligible driver list
  ↓
Offer sent
  ↓ 60 second countdown
Accept → Assigned
Reject / timeout → next rule
  ↓
Active order
```

Satu order tidak boleh dimenangkan oleh dua Driver.

### 10.4 Driver progress

```text
Accepted
  ↓ [Menuju Pickup]
Tiba di Pickup
  ↓ [Pickup]
Menuju Customer
  ↓ [Tiba di Customer]
Completed
```

Setiap progress dapat memiliki timestamp, actor, catatan, dan GPS snapshot.

### 10.5 Finance settlement

```text
Order Completed
  ↓
Finance transaction generated
  ↓
Reconciliation
  ↓
Settlement draft
  ↓
Finance review / approval
  ↓
Completed settlement
```

AI membantu analisis dan draft; perpindahan uang tetap dilakukan manusia yang berwenang.

---

## 11. Wireframe State Matrix

| Area | Loading | Empty | Error | Success / next state |
|---|---|---|---|---|
| Order list | Skeleton rows/cards | Belum ada order + CTA input | Retry list | Order card muncul dan status update |
| Incoming offer | Offer skeleton | Tidak ada offer aktif | Retry sync | Countdown aktif |
| Driver progress | Timeline skeleton | Belum ada order aktif | Retry status | Next progress action tampil |
| Finance reconciliation | Skeleton table | Belum ada transaksi | Retry query | Matched / mismatch status |
| Merchant products | Skeleton cards | Tambahkan produk + CTA | Retry products | Product saved + availability update |
| Customer marketplace | Skeleton product cards | Produk belum tersedia | Retry marketplace | Product detail / cart |
| Customer tracking | Progress skeleton | Order belum memiliki Driver | Retry tracking | Timeline dan next status |
| AI response | Thinking state | Quick actions | Retry AI | Structured result / action preview |

---

## 12. Responsive Acceptance Checklist

- [x] Customer Home memakai compact hero dan service cards.
- [x] Food dan Shop memiliki search, kategori, filter, merchant, product, cart, checkout, dan order success.
- [x] Checkout menampilkan alamat, ongkir, reward / promo, payment, total, notes, dan estimasi sebelum submit.
- [x] Customer tracking hanya memakai status, progress card, dan timeline.
- [x] Customer tidak melihat live map Driver atau nomor HP Driver.
- [x] Driver Home menampilkan status, quick action, active orders, incoming offers, income, dan daily deposit.
- [x] Driver progress memiliki next action besar dan urutan status eksplisit.
- [x] Driver mendukung self-input, paste WhatsApp, draft review, incident, contact, dan offline queue.
- [x] Merchant Home menampilkan order, availability alert, promo alert, performance, dan quick action.
- [x] Merchant product management memiliki form product, availability, branch, variant, topping, size, level, dan promo price.
- [x] Admin Operasional memiliki dashboard exception, dispatch board, driver status, progress, tracking, dan incidents.
- [x] Admin Keuangan memiliki dashboard settlement, reconciliation, deposit, refund, correction, dan AI finance result.
- [x] Owner memiliki dashboard lintas divisi, approval inbox, audit, tracking internal, master data, dan AI control center.
- [x] Semua portal memiliki loading, empty, error, retry, success, dan permission states.
- [x] Desktop table berubah menjadi mobile card pada mayoritas halaman.
- [x] High-impact AI action memiliki preview dan approval boundary.
- [x] Wireframe tidak menambahkan akses yang bertentangan dengan sitemap.

---

## 13. Final Status

```text
WIREFRAMES_FINAL.md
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

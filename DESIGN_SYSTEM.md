# CAK ED V2
## DESIGN SYSTEM FINAL

**Status:** `APPROVED / FINAL`  
**Version:** `v1.0`  
**Fungsi:** Source of Truth untuk token visual, komponen bersama, state, responsive behavior, accessibility baseline, motion, dan aturan visual Cak Ed V2.  
**Sumber layout:** [`ROLE_LAYOUTS_FINAL.md`](ROLE_LAYOUTS_FINAL.md)  
**Sumber wireframe:** [`WIREFRAMES_FINAL.md`](WIREFRAMES_FINAL.md)  
**Sumber operasi:** [`SITEMAP_FINAL.md`](SITEMAP_FINAL.md)

> Design system ini menetapkan satu design DNA untuk semua role. Perbedaan antara Customer, Admin, Driver, dan Merchant berada pada layout, density, prioritas informasi, dan CTA; bukan pada pembuatan sistem visual yang terpisah.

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
| `DATABASE.md` | ✅ COMPLETE | Model data, relasi, lifecycle, dan audit |
| `API_CONTRACT.md` | ✅ COMPLETE | Kontrak API, command, query, event, dan error |
| `AI_AGENTS.md` | ✅ COMPLETE | Hermes agents, tools, guardrail, dan approval |
| `RBAC.md` | ✅ COMPLETE | Role, permission, dan scope akses |
| `APPROVAL_MATRIX.md` | ✅ COMPLETE | Authority, approval, dan high-impact action |
| `ACCEPTANCE_CRITERIA.md` | ✅ COMPLETE | Kriteria penerimaan dan Definition of Done per modul |

---

## 2. Design Principles

### 2.1 Role-specific UX, shared design DNA

```text
              CAK ED DESIGN SYSTEM
                       │
       ┌───────────────┼───────────────┐
       │               │               │
    Customer         Admin           Driver
       │               │               │
   colorful        professional    mobile-first
   visual          data-oriented   action-first
       │               │               │
       └───────────────┼───────────────┘
                       │
                 SAME DESIGN DNA
```

### 2.2 Visual direction

- Customer: colorful, friendly, visual, service-first.
- Admin: clean, professional, data-oriented.
- Driver: fast action, low cognitive load, large controls.
- Merchant: simple, order-first, operational.
- Finance: structured, traceable, transaction-focused.
- Owner: overview, control, approval, and insight.

### 2.3 Non-negotiable visual rules

1. Primary brand color adalah ungu.
2. Accent brand color adalah oranye.
3. Service accent boleh berbeda, tetapi tetap berasal dari palet brand Cak Ed.
4. Font utama adalah Plus Jakarta Sans.
5. Komponen memakai medium rounded corners, target umum 10–14px.
6. Card memakai subtle shadow, bukan heavy shadow.
7. Icon inactive menggunakan outline; icon active menggunakan filled.
8. Motion ringan sekitar 150–250ms.
9. Customer hero bersifat compact dan service cards menjadi entry point.
10. Promo menggunakan horizontal scroll cards, bukan carousel otomatis agresif.
11. Dark mode disiapkan melalui token sejak awal.
12. Tidak boleh ada warna, spacing, atau variasi komponen ad hoc di level halaman.

---

## 3. Token Architecture

### 3.1 Hierarchy

```text
Design Tokens
      ↓
Primitives
      ↓
Base Components
      ↓
Composite Components
      ↓
Role Components
      ↓
Page Layout
```

Contoh:

```text
Color Token
  ↓
Button
  ↓
Order Action Button
  ↓
Order Detail Drawer
  ↓
Admin Order Page
```

### 3.2 Token ownership

- Primitive token didefinisikan sekali di token layer.
- Semantic token menjelaskan tujuan penggunaan.
- Component token hanya mengatur kebutuhan komponen.
- Page tidak boleh menyimpan nilai warna, radius, spacing, atau shadow sendiri.
- Perubahan token harus diuji terhadap seluruh role.

### 3.3 Token naming

Gunakan nama berdasarkan makna, bukan warna visual atau halaman.

```text
brand.primary
brand.accent
surface.page
surface.card
text.primary
text.secondary
border.default
status.success
status.warning
status.danger
status.info
action.primary
action.destructive
```

Nilai aktual token dikelola di satu token source pada implementasi. Dokumen ini menetapkan nama, arti, dan batas penggunaannya agar halaman tidak memakai nilai visual langsung.

---

## 4. Color System

### 4.1 Brand tokens

| Token | Peran | Aturan |
|---|---|---|
| `brand.primary` | Identitas utama Cak Ed | Ungu; digunakan untuk primary action dan brand anchor |
| `brand.accent` | Highlight dan emphasis | Oranye; digunakan secukupnya untuk attention dan accent |
| `brand.primary-soft` | Background ringan brand | Turunan transparan / lembut dari primary |
| `brand.accent-soft` | Background ringan accent | Turunan transparan / lembut dari accent |
| `brand.on-primary` | Text/icon di atas primary | Wajib memenuhi contrast |
| `brand.on-accent` | Text/icon di atas accent | Wajib memenuhi contrast |

### 4.2 Surface tokens

| Token | Penggunaan |
|---|---|
| `surface.page` | Background utama halaman |
| `surface.section` | Section atau grouping besar |
| `surface.card` | Card dan panel |
| `surface.overlay` | Drawer, modal, bottom sheet |
| `surface.inverse` | Context inverse yang membutuhkan contrast tinggi |
| `surface.disabled` | Area disabled yang tetap terbaca |

Admin default memakai surface neutral / white dengan subtle border. Customer dapat memakai surface yang lebih colorful pada hero, promo, dan service cards.

### 4.3 Text and border tokens

| Token | Penggunaan |
|---|---|
| `text.primary` | Heading, value, dan konten utama |
| `text.secondary` | Description dan metadata |
| `text.tertiary` | Hint dan supporting information |
| `text.inverse` | Text pada surface inverse |
| `text.disabled` | Text yang tidak dapat berinteraksi |
| `border.default` | Divider dan border normal |
| `border.strong` | Focus, selected, atau emphasis |
| `border.disabled` | Control disabled |

### 4.4 Semantic status tokens

Status selalu ditampilkan dengan warna, icon, dan label.

| Status | Makna | Contoh |
|---|---|---|
| `status.success` | Berhasil / completed / matched | Order completed, payment matched |
| `status.warning` | Perlu perhatian | Pending, timeout mendekati batas |
| `status.danger` | Risiko / error / destructive | Cancel, mismatch, incident kritis |
| `status.info` | Informasi aktif | Waiting, instruction, system update |
| `status.neutral` | Tidak aktif / tidak diklasifikasikan | Draft, archived, empty |

### 4.5 Service accents

Ed Food, Ed Bike, Ed Send, Ed Shop, dan Ed Car boleh memiliki accent berbeda untuk membantu recognition. Semua accent:

- Berasal dari brand palette Cak Ed.
- Memiliki text/icon counterpart yang memenuhi contrast.
- Tidak mengubah semantic status.
- Tidak dipakai untuk menggantikan status success, warning, danger, info, atau neutral.

---

## 5. Typography

### 5.1 Font

Font utama seluruh portal adalah **Plus Jakarta Sans**.

Fallback font wajib bersifat sans-serif system yang stabil dan tidak mengubah hierarchy secara ekstrem.

### 5.2 Type roles

| Type role | Penggunaan | Karakter |
|---|---|---|
| `display` | Customer hero atau highlight besar | Friendly, singkat |
| `heading-xl` | Page heading utama | Tegas dan ringkas |
| `heading-lg` | Section heading | Membagi konteks |
| `heading-md` | Card heading dan drawer title | Fokus pada entity |
| `body-lg` | Informasi penting dan CTA context | Mudah dipindai |
| `body-md` | Body default | Readable |
| `body-sm` | Metadata dan supporting text | Tidak mengalahkan content |
| `label-md` | Label field, tab, button | Jelas dan action-oriented |
| `caption` | Timestamp, helper, evidence | Sekunder tetapi tetap terbaca |
| `numeric` | KPI, total, nominal, quantity | Aligned dan mudah dibandingkan |

### 5.3 Typography rules

- Satu halaman memiliki satu heading utama.
- Nominal uang memakai hierarchy numeric yang jelas.
- Label field berada di atas input.
- Hint text tidak menggantikan label.
- Text tidak boleh hanya dibedakan melalui warna.
- Customer copy lebih conversational; admin copy lebih direct dan operational.

---

## 6. Spacing, Grid, dan Shape

### 6.1 Spacing scale

Spacing menggunakan fixed scale:

```text
4  → micro gap / icon-text gap
8  → compact gap / metadata
12 → control internal spacing
16 → standard card and field gap
24 → section gap
32 → major section / page padding
```

Portal admin boleh memakai density mode compact pada table dan data view. Dashboard tetap memakai density lebih lega.

### 6.2 Radius

| Token | Target | Penggunaan |
|---|---:|---|
| `radius-control` | 10px | Input, button, chip, small control |
| `radius-card` | 12px | Card, panel, product card, order card |
| `radius-container` | 14px | Modal, drawer, large surface |
| `radius-pill` | Full | Badge, status pill, compact chip |

Radius tidak boleh berubah per halaman tanpa alasan komponen yang jelas.

### 6.3 Border and elevation

```text
elevation-none       → flat surface / table row
elevation-subtle     → card dan panel
elevation-overlay    → modal, drawer, bottom sheet
```

Shadow harus ringan. Hierarchy utama tetap dibangun dengan spacing, border, surface, dan typography.

### 6.4 Grid rules

- Dashboard dapat menggunakan full-width adaptive grid.
- Form dan detail memakai max-width yang lebih terkontrol.
- Data table memakai column priority.
- Mobile memakai single-column flow kecuali perbandingan sederhana seperti KPI cards.

---

## 7. Iconography and Illustration

### 7.1 Icons

- Default icon style: outline.
- Active navigation: filled.
- Icon harus memiliki label atau accessible name bila maknanya tidak universal.
- Jangan memakai icon berbeda untuk action yang sama antar portal.
- Destructive action memakai icon yang konsisten dengan makna destructive.

### 7.2 Illustrations

Gunakan modern semi-3D untuk:

- Customer empty state.
- Promo.
- Reward.
- Service cards bila relevan.
- Empty merchant catalog.
- Empty order history.

Admin data state lebih mengutamakan icon dan copy singkat daripada illustration besar.

### 7.3 Brand and service imagery

- Image harus memiliki crop dan ratio yang konsisten pada component yang sama.
- Product image tidak boleh mengubah tinggi card secara liar.
- Logo / merchant image memiliki fallback state.
- Foto bukti memakai preview, metadata, dan status upload.

---

## 8. Core Components

### 8.1 Button hierarchy

Hierarchy resmi:

1. Primary.
2. Secondary.
3. Tertiary / Ghost.
4. Destructive.

Rules:

- Satu primary CTA per konteks.
- Label memakai kata kerja yang spesifik.
- Loading button mempertahankan context dan mencegah duplicate submit.
- Disabled button tetap memiliki alasan yang dapat dipahami.
- Destructive button tidak memakai primary brand treatment kecuali konteksnya memang destructive.

### 8.2 Button states

```text
Default → Hover → Pressed → Focused → Loading → Disabled
```

Setiap state harus memiliki perubahan visual yang terlihat tanpa bergantung hanya pada warna.

### 8.3 Input and form

Komponen:

- Text input.
- Textarea.
- Select.
- Combobox / search.
- Date / time input.
- Radio.
- Checkbox.
- Switch.
- File upload.
- OTP input.
- Address / location input.

Rules:

- Label di atas field.
- Helper text berada dekat field.
- Error tampil inline.
- Multi-error menampilkan summary.
- Required state terlihat sebelum submit.
- Input tidak kehilangan value ketika validasi gagal.

### 8.4 Navigation

Desktop:

- Collapsible sidebar.
- Active item memakai icon filled dan semantic emphasis.
- Sidebar tidak memuat terlalu banyak submenu terbuka sekaligus.

Mobile:

- Bottom navigation berisi 4–5 item utama.
- Fungsi sekunder masuk More.
- Active item memakai icon filled.

### 8.5 Card

Card memiliki struktur opsional:

```text
Card Header
  title + metadata + action
Card Body
  primary content
Card Footer
  status + secondary information + CTA
```

Card tidak boleh memuat terlalu banyak CTA setara. Satu CTA utama harus terlihat.

### 8.6 Badge and status

Badge selalu menggunakan:

- Semantic color.
- Icon.
- Label.

Status Driver wajib tampil sebagai `STAY`, `ON PROGRESS`, atau `BREAK` dengan kombinasi badge, icon, dan label.

### 8.7 Table and responsive card

Desktop table:

- Header jelas.
- Column utama diprioritaskan.
- Filter dan search berada di atas.
- Row action konsisten.
- Detail drawer tersedia untuk inspeksi cepat.

Mobile card:

- Entity identifier dan status berada paling atas.
- Primary value berada dekat status.
- Metadata penting terlihat.
- Action utama berada di footer atau sticky action.

### 8.8 Modal, drawer, bottom sheet

| Component | Penggunaan |
|---|---|
| Modal | Confirmation dan short action |
| Drawer | Detail, inspect, quick edit |
| Bottom sheet | Mobile filter, product options, quick actions |
| Full-screen page | Form panjang, order detail, audit, progress |

### 8.9 Toast and feedback

- Toast untuk feedback singkat.
- Immediate state update setelah action berhasil.
- Error contextual berada dekat objek yang gagal.
- Retry tersedia pada error API.
- Success tidak hanya berupa toast; state halaman juga berubah.

### 8.10 Loading and empty

Loading:

- Skeleton untuk list, card, table, page content.
- Spinner untuk action singkat.

Empty:

- Icon / illustration.
- Penjelasan singkat.
- CTA yang relevan.

---

## 9. Cak Ed Composite Components

### 9.1 Order card

Wajib dapat menampilkan:

- Order ID.
- Service.
- Customer / merchant context.
- Current status.
- Next action.
- Payment status.
- Total / ongkir sesuai role.
- Timestamp.

### 9.2 Order detail drawer

```text
Order ID + Status
Customer / Merchant / Driver
Pickup → Destination
Items / Service
Payment / Total
Progress timeline
Primary next action
Secondary actions
```

### 9.3 Progress timeline

Setiap event dapat menampilkan:

- Label.
- Timestamp.
- Actor.
- Source human / AI / system.
- GPS snapshot bila tersedia.
- Note atau evidence bila tersedia.

### 9.4 Sticky action

Digunakan pada:

- Driver next progress.
- Customer Hubungi Driver selama order aktif.
- Customer sticky cart bar.
- Mobile checkout submit.

Sticky action harus:

- Tidak menutup content penting.
- Memiliki safe-area spacing pada device mobile.
- Menampilkan label action, bukan icon saja.
- Mengikuti permission dan state.

### 9.5 Marketplace components

- Service card.
- Merchant card.
- Product card.
- Category chip.
- Filter bottom sheet.
- Promo horizontal card.
- Sticky cart bar.
- Variant / topping selector.
- Price summary.

### 9.6 Finance components

- KPI money card.
- Settlement row / card.
- Reconciliation status.
- Difference indicator.
- Proof preview.
- Approval action bar.
- Finance audit timeline.

### 9.7 Merchant components

- Incoming order card.
- Availability toggle.
- Bulk availability action.
- Branch selector.
- Operating hours card.
- Promo status card.
- Settlement summary.

### 9.8 Driver components

- Driver status control.
- Incoming offer card.
- Countdown indicator.
- Active order card.
- Next progress button.
- Incident reason selector.
- Offline sync status.
- Deposit status card.

---

## 10. AI Components

### 10.1 AI entry points

AI dapat muncul sebagai:

- Menu AI.
- Floating AI shortcut.
- Contextual shortcut sesuai halaman.

AI memiliki visual accent khusus, tetapi tetap berada dalam Cak Ed brand family.

### 10.2 AI response blocks

Response AI mendukung:

- Chat message.
- Action card.
- Structured result block.
- Evidence / source block.
- Status block.
- Approval block.

### 10.3 AI action preview

```text
┌────────────────────────────────┐
│ Action Preview                 │
├────────────────────────────────┤
│ Target: Order / Driver / User  │
│ Proposed action: ...           │
│ Data changed: ...              │
│ Impact: ...                   │
│ Reason / evidence: ...         │
├────────────────────────────────┤
│ [Reject]          [Approve]    │
└────────────────────────────────┘
```

AI tidak boleh menjalankan high-impact action tanpa preview dan authority check.

### 10.4 AI state

- Idle.
- Thinking / processing.
- Result.
- Action ready.
- Awaiting approval.
- Action completed.
- Action rejected.
- Error with retry.

State AI harus menjelaskan apakah AI sedang memberi informasi, rekomendasi, draft, atau action.

---

## 11. Role Adaptation Rules

### 11.1 Customer

- Colorful service cards.
- Compact hero.
- Visual product cards.
- Sticky cart.
- Single-page checkout dengan section cards.
- Tracking status dan timeline tanpa live map.

### 11.2 Admin

- Neutral / white header.
- Collapsible sidebar.
- KPI, alert, task, dan table.
- Detail drawer.
- Breadcrumb desktop.
- Density mode untuk data-heavy screens.

### 11.3 Driver

- Mobile-first.
- Large touch targets.
- One next action.
- Status selalu terlihat.
- Active orders grouped by progress.
- Offline queue dan sync status.

### 11.4 Merchant

- Simple dashboard.
- Order-first cards.
- Quick availability.
- Product form yang terbagi section.
- Finance ringkasan, bukan internal ledger.

### 11.5 Finance

- Numeric hierarchy.
- Difference / mismatch visibility.
- Table desktop, card mobile.
- Approval and audit context.

### 11.6 Owner

- Cross-division summary.
- Needs Attention first.
- Approval Inbox.
- AI Control Center.
- Audit and master configuration.

---

## 12. Responsive System

### 12.1 Breakpoint intent

Design wajib diuji pada:

- Mobile.
- Tablet.
- Laptop.
- Wide desktop.

Token breakpoint dapat memakai nama intent seperti `mobile`, `tablet`, `laptop`, dan `wide`; halaman tidak boleh bergantung pada magic number sendiri.

### 12.2 Transformations

```text
Desktop Sidebar       → Mobile Bottom Navigation + More
Desktop Table         → Mobile Card
Detail Drawer         → Full-screen / Bottom Sheet
Dense Admin Data      → Prioritized Mobile Data
Desktop Filter Row    → Filter Button + Bottom Sheet
Product Detail Page   → Modal / Bottom Sheet for simple item
```

### 12.3 Mobile priorities

- Satu primary CTA.
- Status dan next action paling atas.
- Detail sekunder masuk expandable section.
- Sticky action tidak menutup content.
- Field panjang dibagi menjadi section.
- Horizontal scroll hanya untuk card rail atau tabel teknis yang tidak dapat disederhanakan.

---

## 13. Accessibility Baseline

### 13.1 Minimum requirement

- Keyboard navigation pada desktop.
- Visible focus state.
- Sufficient contrast.
- Semantic HTML.
- Label field yang eksplisit.
- Error message yang terhubung dengan field.
- Status tidak hanya disampaikan melalui warna.
- Icon memiliki accessible name bila icon-only.
- Touch target Driver dan Customer cukup besar.
- Reduced motion dihormati.

### 13.2 Focus order

Focus bergerak mengikuti urutan visual dan task:

```text
Page context → Primary action → Filters → Main content → Secondary action
```

Modal dan drawer mengunci focus di dalam container sampai ditutup secara valid.

### 13.3 Form accessibility

- Required field ditandai secara tekstual.
- Error summary dapat difokuskan setelah submit gagal.
- Invalid field memiliki pesan yang spesifik.
- OTP field mendukung keyboard dan paste yang aman.
- Upload menyampaikan status, progress, dan error.

---

## 14. Motion and Interaction

### 14.1 Timing

Motion default 150–250ms untuk:

- Hover / pressed feedback.
- Drawer.
- Bottom sheet.
- Toast.
- State transition.

### 14.2 Motion rules

- Motion memberi feedback, bukan dekorasi berlebihan.
- Tidak ada auto-carousel agresif untuk promo.
- Page transition menggunakan fade atau slide ringan.
- Loading tidak menahan user tanpa explanation.
- Critical state update tidak hanya dianimasikan; label dan content ikut berubah.
- Respect `prefers-reduced-motion`.

---

## 15. Dark Mode Preparation

Dark mode disiapkan melalui semantic token:

- Surface token tidak hardcoded sebagai white / black di component.
- Text token memiliki counterpart untuk light dan dark.
- Border dan elevation diuji pada kedua mode.
- Status color mempertahankan contrast pada kedua mode.
- Image dan illustration memiliki treatment yang tidak hilang pada dark surface.

Implementasi dark mode penuh dapat dilakukan kemudian tanpa mendesain ulang struktur halaman.

---

## 16. Design Governance

Coding agent wajib:

- Menggunakan design token.
- Menggunakan shared component library.
- Menggunakan semantic status token.
- Tidak membuat warna baru sembarangan.
- Tidak membuat spacing system sendiri.
- Tidak menggandakan component.
- Tidak membuat variasi button baru tanpa alasan yang terdokumentasi.
- Menjaga responsive consistency.
- Menjalankan responsive QA.
- Menggunakan component yang sudah tersedia sebelum membuat component baru.
- Mengikuti accessibility baseline.
- Menguji perubahan token terhadap semua role.

### 16.1 Component decision tree

```text
Apakah component yang dibutuhkan sudah ada?
  ├─ Ya → gunakan component tersebut.
  └─ Tidak
      ↓
Apakah kebutuhan muncul di lebih dari satu halaman?
  ├─ Ya → buat shared component.
  └─ Tidak → buat local composition dengan primitive yang ada.
```

### 16.2 Review questions

Sebelum component baru disetujui:

1. Apakah semantic token yang digunakan sudah ada?
2. Apakah state default, hover, focus, loading, disabled, error, dan success jelas?
3. Apakah komponen dapat dipakai pada mobile?
4. Apakah role lain membutuhkan pola yang sama?
5. Apakah component menambah variasi yang tidak perlu?
6. Apakah accessibility baseline terpenuhi?

---

## 17. Design QA Checklist

- [x] Satu design DNA untuk semua role.
- [x] Primary brand color ungu dan accent oranye.
- [x] Plus Jakarta Sans.
- [x] Medium rounded corners 10–14px.
- [x] Subtle shadow.
- [x] Outline / filled icon behavior.
- [x] Fixed spacing scale 4 / 8 / 12 / 16 / 24 / 32.
- [x] Adaptive grid dan responsive breakpoint intent.
- [x] Desktop table ke mobile card.
- [x] Collapsible sidebar ke bottom navigation + More.
- [x] Customer compact hero dan service cards.
- [x] Sticky cart bar.
- [x] Modal vs drawer rule.
- [x] Loading, empty, error, retry, dan success state.
- [x] Semantic status color + icon + label.
- [x] AI chat, action card, structured result, dan action preview.
- [x] Keyboard navigation, contrast, focus, dan reduced motion.
- [x] Dark mode token preparation.
- [x] Role-specific density dan CTA.

---

## 18. Final Status

```text
DESIGN_SYSTEM.md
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

# CAK ED V2
## API CONTRACT FINAL

**Status:** `APPROVED / FINAL`  
**Version:** `v1.0`  
**Fungsi:** Source of Truth untuk HTTP API, authentication, command, query, payload, error, pagination, idempotency, event, dan boundary service Cak Ed V2.  
**Base path:** `/api/v1`  
**API framework:** Fastify  
**Database owner:** PostgreSQL melalui Drizzle ORM

> API ini menjadi satu-satunya jalur business write. Client, WhatsApp adapter, dan Hermes AI tidak boleh menulis langsung ke database.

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
| `API_CONTRACT.md` | ✅ COMPLETE | Endpoint, command, query, payload, error, dan event |
| `AI_AGENTS.md` | ✅ COMPLETE | Hermes agents, tools, guardrail, dan approval |
| `RBAC.md` | ✅ COMPLETE | Role, permission, dan scope akses |
| `APPROVAL_MATRIX.md` | ✅ COMPLETE | Authority, approval, dan high-impact action |
| `ACCEPTANCE_CRITERIA.md` | ✅ COMPLETE | Kriteria penerimaan dan Definition of Done per modul |

---

## 2. API Principles

### 2.1 Ownership

- Fastify `/api/v1` memiliki business writes.
- Service layer memvalidasi state, RBAC, approval, dan business rule.
- Drizzle ORM hanya diakses melalui repository / service layer.
- UI tidak boleh mengirim SQL atau mengubah database langsung.
- WhatsApp adapter menggunakan API yang sama.
- Hermes AI menggunakan approved tools yang memanggil API / service layer.

### 2.2 Base URL and media type

Semua endpoint domain menggunakan:

```text
/api/v1/<resource>
```

Request dan response utama:

```http
Content-Type: application/json
Accept: application/json
```

File memakai multipart upload ke endpoint file atau direct signed upload flow yang tetap menghasilkan metadata di API.

### 2.3 Headers

Header umum:

```http
Authorization: Bearer <session-token>
X-Request-Id: <client-request-id>
Idempotency-Key: <unique-key-for-retryable-command>
X-Client-Version: <app-version>
```

Aturan:

- `Authorization` wajib untuk endpoint protected.
- `X-Request-Id` dibuat server bila client tidak mengirim.
- `Idempotency-Key` wajib untuk command create / submit / payment / refund yang dapat di-retry.
- Token, OTP, dan secret tidak boleh ditulis ke log.

### 2.4 Response envelope

Success single resource:

```json
{
  "data": {
    "id": "uuid",
    "type": "order",
    "attributes": {}
  },
  "meta": {
    "request_id": "req_..."
  }
}
```

Success collection:

```json
{
  "data": [],
  "meta": {
    "request_id": "req_...",
    "page": {
      "limit": 25,
      "next_cursor": "cursor-or-null",
      "has_more": true
    }
  }
}
```

Command result:

```json
{
  "data": {
    "command_id": "uuid",
    "status": "accepted",
    "resource": {}
  },
  "meta": {
    "request_id": "req_..."
  }
}
```

### 2.5 Error envelope

```json
{
  "error": {
    "code": "ORDER_INVALID_STATE",
    "message": "Order tidak dapat diproses dari status saat ini.",
    "details": {
      "current_status": "COMPLETED",
      "allowed_actions": []
    },
    "request_id": "req_..."
  }
}
```

`message` aman ditampilkan kepada user setelah localization / presentation handling. `details` tidak boleh membocorkan secret atau data role lain.

### 2.6 HTTP status mapping

| HTTP | Arti | Contoh code |
|---:|---|---|
| 200 | Query / command berhasil | `ORDER_READ`, `ORDER_UPDATED` |
| 201 | Resource dibuat | `ORDER_CREATED`, `DRAFT_CREATED` |
| 202 | Action diterima untuk proses async | `AI_ACTION_ACCEPTED`, `NOTIFICATION_QUEUED` |
| 204 | Berhasil tanpa body | `SESSION_REVOKED` |
| 400 | Payload tidak valid | `VALIDATION_ERROR` |
| 401 | Belum authenticated | `AUTH_REQUIRED` |
| 403 | Tidak memiliki authority | `FORBIDDEN` |
| 404 | Resource tidak ditemukan dalam scope | `NOT_FOUND` |
| 409 | Conflict / duplicate / state race | `IDEMPOTENCY_CONFLICT`, `ORDER_ALREADY_ASSIGNED` |
| 422 | Business rule tidak terpenuhi | `ORDER_INVALID_STATE`, `PROMO_NOT_ELIGIBLE` |
| 429 | Rate limit | `RATE_LIMITED` |
| 500 | Kesalahan internal | `INTERNAL_ERROR` |
| 502 | Provider dependency gagal | `PROVIDER_ERROR` |

---

## 3. Authentication and Session API

### 3.1 Guest identity

```http
POST /api/v1/auth/guest
```

Purpose: membuat atau menemukan Customer Guest berdasarkan nomor WhatsApp yang dinormalisasi.

Request:

```json
{
  "whatsapp_number": "+628123456789",
  "name": "Jun"
}
```

Response data:

```json
{
  "customer_id": "uuid",
  "guest": true,
  "session": {
    "access_token": "token",
    "expires_at": "timestamp"
  }
}
```

### 3.2 Request WhatsApp OTP

```http
POST /api/v1/auth/otp/request
```

Request:

```json
{
  "whatsapp_number": "+628123456789",
  "purpose": "LOGIN"
}
```

Response tidak pernah mengembalikan OTP.

### 3.3 Verify OTP

```http
POST /api/v1/auth/otp/verify
```

Request:

```json
{
  "challenge_id": "uuid",
  "otp": "123456",
  "device": {
    "name": "Android phone",
    "platform": "android"
  }
}
```

Response membuat session dan mengembalikan role context yang diizinkan.

### 3.4 Convert Guest to account

```http
POST /api/v1/auth/guest/convert
```

Rules:

- Menghubungkan historical Guest identity dengan account.
- Tidak membuat order baru.
- Tidak menggandakan reward, invoice, atau rating.
- Semua perubahan diaudit.

### 3.5 Session endpoints

```http
GET    /api/v1/auth/me
GET    /api/v1/auth/sessions
POST   /api/v1/auth/sessions/:session_id/revoke
GET    /api/v1/auth/devices
POST   /api/v1/auth/devices/:device_id/revoke
POST   /api/v1/auth/logout
```

---

## 4. Reference and Discovery API

### 4.1 Services and region

```http
GET /api/v1/services
GET /api/v1/areas
GET /api/v1/areas/:area_id
GET /api/v1/branches
GET /api/v1/branches/:branch_id
GET /api/v1/areas/:area_id/operating-hours
```

Customer hanya menerima service, area, branch, dan operating hour yang berstatus active dan berada dalam scope publik.

### 4.2 Marketplace discovery

```http
GET /api/v1/marketplace/food
GET /api/v1/marketplace/shop
GET /api/v1/merchants
GET /api/v1/merchants/:merchant_id
GET /api/v1/merchants/:merchant_id/branches
GET /api/v1/products
GET /api/v1/products/:product_id
GET /api/v1/categories
```

Query umum:

```text
area_id
branch_id
category_id
merchant_id
min_price
max_price
promo=true|false
search
sort
limit
cursor
```

V2 filter wajib: kategori, Merchant, harga, promo. Filter jarak bukan requirement awal.

### 4.3 Catalog management

Merchant / authorized Admin commands:

```http
POST   /api/v1/merchant/products
PATCH  /api/v1/merchant/products/:product_id
POST   /api/v1/merchant/products/:product_id/availability
POST   /api/v1/merchant/products/bulk-availability
POST   /api/v1/merchant/categories
PATCH  /api/v1/merchant/categories/:category_id
POST   /api/v1/merchant/promos
PATCH  /api/v1/merchant/promos/:promo_id
POST   /api/v1/merchant/operating-hours
POST   /api/v1/merchant/branches
PATCH  /api/v1/merchant/branches/:branch_id
```

Scope selalu dibatasi oleh Merchant, staff role, branch, dan permission.

---

## 5. Customer API

### 5.1 Profile and addresses

```http
GET    /api/v1/customer/profile
PATCH  /api/v1/customer/profile
GET    /api/v1/customer/addresses
POST   /api/v1/customer/addresses
PATCH  /api/v1/customer/addresses/:address_id
DELETE /api/v1/customer/addresses/:address_id
POST   /api/v1/customer/addresses/:address_id/favorite
```

Customer hanya dapat mengakses identity dan address miliknya.

### 5.2 Cart

```http
GET    /api/v1/customer/carts/:cart_id
POST   /api/v1/customer/carts
POST   /api/v1/customer/carts/:cart_id/items
PATCH  /api/v1/customer/carts/:cart_id/items/:item_id
DELETE /api/v1/customer/carts/:cart_id/items/:item_id
POST   /api/v1/customer/carts/:cart_id/quote
```

Cart quote menghitung subtotal, service context, ongkir estimate, promo / reward eligibility, dan total estimate. Final amount ditetapkan saat order dibuat melalui service layer.

### 5.3 Customer order creation

```http
POST /api/v1/customer/orders
```

Request minimum:

```json
{
  "service_code": "ED_FOOD",
  "merchant_branch_id": "uuid",
  "items": [
    {
      "product_id": "uuid",
      "quantity": 2,
      "variant_id": "uuid",
      "addon_option_ids": [],
      "notes": "tanpa sambal"
    }
  ],
  "destination": {
    "address_id": "uuid",
    "address_text": "Alamat snapshot bila diperlukan",
    "area_id": "uuid",
    "latitude": -7.0,
    "longitude": 112.0,
    "location_notes": "rumah cat hijau"
  },
  "payment_method": "CASH_COD",
  "promo_id": null,
  "reward_id": null,
  "notes": ""
}
```

Server behavior:

1. Validate Customer scope.
2. Validate service, Merchant, product, availability, area, and address.
3. Validate reward / promo conflict.
4. Calculate fees from active master rules.
5. Store price, fee, rule, address, and catalog snapshots.
6. Create order with `WAITING_ADMIN`.
7. Create draft invoice.
8. Emit order-created event.
9. Queue WhatsApp / notification action.

### 5.4 Customer order queries

```http
GET /api/v1/customer/orders
GET /api/v1/customer/orders/:order_id
GET /api/v1/customer/orders/:order_id/timeline
GET /api/v1/customer/orders/:order_id/tracking
POST /api/v1/customer/orders/:order_id/cancel
```

Customer tracking response tidak mengandung live map Driver atau nomor HP Driver.

### 5.5 Customer cancel

```json
{
  "reason_code": "LOCATION_NOT_FOUND",
  "confirmation": true
}
```

Server mengembalikan fee warning sebelum final confirmation bila alasan memicu fee:

```json
{
  "data": {
    "requires_fee_confirmation": true,
    "cancel_fee_amount": 8000,
    "cancel_fee_basis": "100% delivery fee",
    "can_confirm": true
  }
}
```

### 5.6 Customer engagement

```http
GET  /api/v1/customer/rewards
POST /api/v1/customer/rewards/:reward_id/preview
GET  /api/v1/customer/rewards/history
GET  /api/v1/customer/promos
GET  /api/v1/customer/promos/history
GET  /api/v1/customer/payments
GET  /api/v1/customer/invoices
GET  /api/v1/customer/invoices/:invoice_id
GET  /api/v1/customer/invoices/:invoice_id/download
POST /api/v1/customer/invoices/:invoice_id/share
POST /api/v1/customer/orders/:order_id/ratings
GET  /api/v1/customer/ratings
POST /api/v1/customer/support-requests
GET  /api/v1/customer/support-requests
```

---

## 6. Admin Operasional API

### 6.1 Order intake and review

```http
GET   /api/v1/ops/orders
GET   /api/v1/ops/orders/:order_id
PATCH /api/v1/ops/orders/:order_id
POST  /api/v1/ops/orders/:order_id/review
POST  /api/v1/ops/orders/:order_id/cancel
POST  /api/v1/ops/orders
```

`PATCH` hanya mengubah field yang berada dalam permission Admin Operasional dan tidak mengubah historical snapshot tanpa audit.

### 6.2 WhatsApp draft

```http
POST /api/v1/ops/whatsapp-drafts
GET  /api/v1/ops/whatsapp-drafts/:draft_id
PATCH /api/v1/ops/whatsapp-drafts/:draft_id
POST /api/v1/ops/whatsapp-drafts/:draft_id/confirm
POST /api/v1/ops/whatsapp-drafts/:draft_id/discard
```

Draft wajib memiliki source text reference, parsed fields, confidence / missing fields, actor, dan confirmation state.

### 6.3 Dispatch

```http
GET  /api/v1/ops/dispatch/queue
GET  /api/v1/ops/dispatch/orders/:order_id/candidates
POST /api/v1/ops/dispatch/orders/:order_id/direct-assign
POST /api/v1/ops/dispatch/orders/:order_id/offer
POST /api/v1/ops/dispatch/orders/:order_id/broadcast
POST /api/v1/ops/dispatch/orders/:order_id/reassign
GET  /api/v1/ops/dispatch/orders/:order_id/offers
```

Direct assign request:

```json
{
  "driver_id": "uuid",
  "confirmation_mode": "DIRECT" 
}
```

Offer request:

```json
{
  "driver_ids": ["uuid"],
  "timeout_seconds": 60,
  "mode": "OFFER"
}
```

Server tidak menerima timeout selain rule yang diizinkan oleh master / contract. Baseline default adalah 60 detik.

### 6.4 Progress and tracking

```http
GET  /api/v1/ops/orders/:order_id/progress
GET  /api/v1/ops/orders/:order_id/gps-snapshots
GET  /api/v1/ops/tracking/orders
GET  /api/v1/ops/tracking/drivers
GET  /api/v1/ops/incidents
POST /api/v1/ops/incidents/:incident_id/assign
POST /api/v1/ops/incidents/:incident_id/resolve
```

Live location dan progress snapshot dikembalikan sebagai resource berbeda.

---

## 7. Driver API

### 7.1 Driver home and status

```http
GET  /api/v1/driver/home
GET  /api/v1/driver/status
POST /api/v1/driver/status
GET  /api/v1/driver/income
GET  /api/v1/driver/deposits
POST /api/v1/driver/deposits/code
POST /api/v1/driver/deposits
POST /api/v1/driver/deposits/:deposit_id/proof
```

Status command:

```json
{ "bid_status": "ON_BID", "latitude": -7.119, "longitude": 112.415, "accuracy_m": 12 }
```

`ON_BID` wajib membawa posisi yang baru dibaca dari GPS HP. Tanpa posisi: `422 GPS_REQUIRED`; akurasi lebih buruk dari 1.500 m: `422 GPS_INACCURATE`. `OFF_BID` dan `BREAK` tidak memerlukannya. Absen Masuk (`POST /api/v1/driver/attendance`) memakai aturan posisi yang sama.

Server memvalidasi state transition dan audit actor.

### 7.2 Incoming offers

```http
GET  /api/v1/driver/offers
GET  /api/v1/driver/offers/:offer_id
POST /api/v1/driver/offers/:offer_id/accept
POST /api/v1/driver/offers/:offer_id/reject
GET  /api/v1/driver/offers/history
```

Accept harus idempotent dan atomic. Jika offer sudah expired atau order sudah dimenangkan Driver lain, return `409` atau `422` sesuai penyebab.

### 7.3 Active orders and progress

```http
GET  /api/v1/driver/orders
GET  /api/v1/driver/orders/:order_id
POST /api/v1/driver/orders/:order_id/progress
GET  /api/v1/driver/orders/:order_id/progress
POST /api/v1/driver/orders/:order_id/contact
POST /api/v1/driver/orders/:order_id/incidents
```

Progress request:

```json
{
  "progress_type": "ARRIVED_PICKUP",
  "occurred_at": "server-accepted-or-client-captured-time",
  "latitude": -7.0,
  "longitude": 112.0,
  "accuracy_m": 12,
  "note": "Merchant sudah siap"
}
```

Server menetapkan event time authoritative dan menyimpan GPS sebagai snapshot bila valid. Progress tidak diubah otomatis hanya karena GPS masuk.

Charge hujan (cara kerja lengkap di `docs/CHARGE_HUJAN.md`):

```http
POST /api/v1/driver/orders/:order_id/rain-check
POST /api/v1/driver/orders/:order_id/rain-photo-check
POST /api/v1/driver/orders/:order_id/pickup-details
GET  /api/v1/admin/orders?scope=PANEL_TODAY   (panel: hari ini + booking + belum selesai sebelumnya; counts.WAITING_ADMIN)
GET  /api/v1/admin/orders/dispatch-status     (orders.correct; { enabled, offer_seconds })
POST /api/v1/admin/orders                     (assignment_mode MANUAL|AUCTION_GACOR, entry_source PANEL|WEB;
                                               converted_by_admin_id diisi server dari absensi Admin OPS, bukan dari klien)
GET  /api/v1/admin/orders/:order_id/rain-evidence
POST /api/v1/admin/orders/:order_id/rain-set
POST /api/v1/admin/rain-lookup
```

- `rain-check` menerima `latitude`/`longitude` (opsional) dan `apply`. Jawabannya `available`, `level` (`HERE`/`NEAR`/`NONE`), `raining`, `mm_per_hour`, `nearest_km`, `observed_at`, `basis`, `region_name`, `reason` (`NO_GPS`/`NO_DATA`), `step`, `step_at`, dan `applied`. `apply: true` menyalakan charge hanya bila server sendiri menemukan hujan.
- `rain-photo-check` menerima `photo` dan menjawab `checked`, `verdict` (`HUJAN`/`TIDAK_HUJAN`/`TIDAK_JELAS`), dan `reason`. Hanya saran; tidak menyimpan apa pun.
- `pickup-details` menyimpan `rain` bersama `rain_photo` dan `rain_photo_info` (`taken_at`, `latitude`, `longitude`, `accuracy_m`).
- `rain-evidence` menjawab `rows`: hujan di posisi driver pada tiap langkah order.

Validasi Region: `ARRIVED_PICKUP`, `PICKED_UP`, `ARRIVED_CUSTOMER`, dan `COMPLETED` dicocokkan dengan region tempatnya (toleransi 500 m). Posisi yang jelas di region lain dijawab `422 REGION_MISMATCH` dengan `details` `{ target, place_index, order_regions, found, distance_m, accuracy_m }`. Aplikasi menanyakan driver, lalu mengirim langkah yang sama dengan posisi yang sama ditambah `region_choice` (nama region) dan, untuk Pilih Di Peta, `region_point` `{ latitude, longitude }` paling jauh 1,5 km dari posisi. Tanpa GPS, GPS kasar, region yang belum ada di peta, dan langkah dengan `queued: true` tidak pernah ditanya. `POST /driver/orders/:order_id/region-check` memakai isian yang sama untuk tombol Validasi Region dan menjawab hasilnya dengan `ask`. Detail order memuat `region_places` (satu entri per outlet dan tujuan, dengan `phase` dan `check`). `GET /admin/orders` memuat `region_flags` (`BERBEDA`, `DIGANTI`, keduanya, atau kosong) dan menerima `region_check=SESUAI|DIGANTI|BERBEDA|BELUM`.

### 7.4 Driver self-input order

```http
POST /api/v1/driver/orders
POST /api/v1/driver/whatsapp-drafts
GET  /api/v1/driver/whatsapp-drafts/:draft_id
PATCH /api/v1/driver/whatsapp-drafts/:draft_id
POST /api/v1/driver/whatsapp-drafts/:draft_id/confirm
GET  /api/v1/driver/whatsapp-drafts/history
```

Driver self-input order tetap masuk lifecycle yang sama dan memiliki source `DRIVER_SELF_INPUT`.

### 7.5 Driver location and sync

```http
POST /api/v1/driver/location
POST /api/v1/driver/location/off
GET  /api/v1/driver/sync/status
POST /api/v1/driver/sync/retry
POST /api/v1/driver/offline-actions/sync
```

`location/off` (`{ "reason": "DENIED|OFF|INACCURATE|TIMEOUT|UNSUPPORTED" }`) dikirim aplikasi saat GPS HP mati selama ON BID. Sejak itu driver tidak ditawari order baru dan `422 GPS_OFF` untuk menerima atau membuat order; posisi berikutnya ke `driver/location` membukanya lagi. Order yang sedang berjalan tetap bisa diselesaikan.

Riwayat absensi untuk Admin: `GET /api/v1/admin/attendance/daily?date=YYYY-MM-DD`, satu baris per driver per hari.

Live location memiliki retention dan freshness. Offline sync tidak boleh mengubah state final tanpa server validation.

---

## 8. Merchant API

### 8.1 Merchant home and orders

```http
GET  /api/v1/merchant/home
GET  /api/v1/merchant/orders
GET  /api/v1/merchant/orders/:order_id
POST /api/v1/merchant/orders/:order_id/process
POST /api/v1/merchant/orders/:order_id/ready
POST /api/v1/merchant/orders/:order_id/incidents
GET  /api/v1/merchant/incidents
```

Merchant hanya dapat mengubah status yang diizinkan dalam state machine Merchant order.

### 8.2 Products, availability, hours, branch

```http
GET   /api/v1/merchant/products
POST  /api/v1/merchant/products
GET   /api/v1/merchant/products/:product_id
PATCH /api/v1/merchant/products/:product_id
POST  /api/v1/merchant/products/:product_id/availability
POST  /api/v1/merchant/products/bulk-availability
GET   /api/v1/merchant/products/availability-history
GET   /api/v1/merchant/operating-hours
POST  /api/v1/merchant/operating-hours
POST  /api/v1/merchant/temporary-close
GET   /api/v1/merchant/branches
POST  /api/v1/merchant/branches
PATCH /api/v1/merchant/branches/:branch_id
```

### 8.3 Merchant performance and finance

```http
GET /api/v1/merchant/performance
GET /api/v1/merchant/ratings
GET /api/v1/merchant/finance/summary
GET /api/v1/merchant/finance/settlements
GET /api/v1/merchant/notifications
```

Response finance hanya berisi scope Merchant: gross sales, merchant fee, pending settlement, completed settlement, dan settlement history.

### 8.4 Merchant staff

```http
GET    /api/v1/merchant/staff
POST   /api/v1/merchant/staff/invitations
POST   /api/v1/merchant/staff/:staff_id/activate
POST   /api/v1/merchant/staff/:staff_id/revoke
PATCH  /api/v1/merchant/staff/:staff_id/role
```

---

## 9. Finance API

### 9.1 Finance dashboard and transactions

```http
GET /api/v1/finance/home
GET /api/v1/finance/transactions
GET /api/v1/finance/transactions/:transaction_id
GET /api/v1/finance/accounts
GET /api/v1/finance/cash-position
GET /api/v1/finance/mutations
```

### 9.2 Payment and deposit

```http
PATCH /api/v1/finance/orders/:order_id/payment-status
GET   /api/v1/finance/deposits
GET   /api/v1/finance/deposits/missing
GET   /api/v1/finance/deposits/late
PATCH /api/v1/finance/deposits/:deposit_id/correction
GET   /api/v1/finance/reconciliation
POST  /api/v1/finance/reconciliation/:item_id/match
POST  /api/v1/finance/reconciliation/:item_id/mark-review
```

### 9.3 Settlement

```http
GET  /api/v1/finance/driver-settlements
POST /api/v1/finance/driver-settlements/drafts
GET  /api/v1/finance/driver-settlements/:settlement_id
POST /api/v1/finance/driver-settlements/:settlement_id/submit-review
GET  /api/v1/finance/merchant-settlements
GET  /api/v1/finance/merchant-settlements/:settlement_id
```

### 9.4 Refund and correction

```http
GET  /api/v1/finance/refunds
POST /api/v1/finance/refunds/:refund_id/approve
POST /api/v1/finance/refunds/:refund_id/reject
GET  /api/v1/finance/corrections
POST /api/v1/finance/corrections
POST /api/v1/finance/corrections/:correction_id/approve
```

Admin Keuangan memiliki authority refund sesuai rule approved. Aksi uang nyata tetap mengikuti provider dan approval flow.

---

## 10. Owner, Master Data, and Governance API

### 10.1 Owner dashboard and reports

```http
GET /api/v1/owner/home
GET /api/v1/owner/reports/executive
GET /api/v1/owner/reports/operations
GET /api/v1/owner/reports/finance
GET /api/v1/owner/reports/merchant
GET /api/v1/owner/reports/driver
GET /api/v1/owner/audit
```

### 10.2 Master data

```http
GET   /api/v1/owner/master/services
POST  /api/v1/owner/master/services
PATCH /api/v1/owner/master/services/:service_id
GET   /api/v1/owner/master/setup-charges
POST  /api/v1/owner/master/setup-charges
PATCH /api/v1/owner/master/setup-charges/:charge_id
GET   /api/v1/owner/master/commission-rules
POST  /api/v1/owner/master/commission-rules
GET   /api/v1/owner/master/reward-rules
POST  /api/v1/owner/master/reward-rules
GET   /api/v1/owner/master/merchant-fees
POST  /api/v1/owner/master/merchant-fees
GET   /api/v1/owner/master/operating-hours
POST  /api/v1/owner/master/notification-rules
```

Setiap perubahan master menyimpan effective period, actor, version, dan audit.

### 10.3 User, role, permission

```http
GET   /api/v1/owner/users
POST  /api/v1/owner/users
PATCH /api/v1/owner/users/:user_id
GET   /api/v1/owner/roles
POST  /api/v1/owner/roles
PATCH /api/v1/owner/roles/:role_id
GET   /api/v1/owner/permissions
POST  /api/v1/owner/users/:user_id/roles
POST  /api/v1/owner/users/:user_id/revoke-session
```

Detail permission dan scope berada di `RBAC.md`.

---

## 11. Invoice, File, dan Notification API

### 11.1 Invoice

```http
GET  /api/v1/orders/:order_id/invoice
POST /api/v1/orders/:order_id/invoice/finalize
GET  /api/v1/invoices/:invoice_id
GET  /api/v1/invoices/:invoice_id/download
POST /api/v1/invoices/:invoice_id/share
```

`finalize` hanya berhasil ketika order memenuhi state completed dan actor memiliki authority.

### 11.2 File asset

```http
POST /api/v1/files/presign-upload
POST /api/v1/files/complete-upload
GET  /api/v1/files/:file_id
POST /api/v1/files/:file_id/signed-download
```

API menyimpan metadata dan checksum. File binary disimpan di R2.

### 11.3 Notifications

```http
GET  /api/v1/notifications
POST /api/v1/notifications/:notification_id/read
POST /api/v1/notifications/read-all
GET  /api/v1/notification-preferences
PATCH /api/v1/notification-preferences
```

External provider callback:

```http
POST /api/v1/webhooks/whatsapp/:provider
POST /api/v1/webhooks/payment/:provider
```

Webhook wajib diverifikasi signature, idempotent, dan tidak langsung mengubah state tanpa validasi event.

---

## 12. AI Tool API Boundary

Hermes menggunakan tool layer, bukan endpoint admin yang dilewati tanpa policy.

### 12.1 Read tools

```http
POST /api/v1/ai/tools/orders.search
POST /api/v1/ai/tools/orders.get
POST /api/v1/ai/tools/drivers.status
POST /api/v1/ai/tools/drivers.find-eligible
POST /api/v1/ai/tools/finance.summary
POST /api/v1/ai/tools/reports.generate
```

### 12.2 Draft / rule tools

```http
POST /api/v1/ai/tools/orders.parse-whatsapp
POST /api/v1/ai/tools/dispatch.offer
POST /api/v1/ai/tools/dispatch.reassign
POST /api/v1/ai/tools/incidents.create
POST /api/v1/ai/tools/finance.create-settlement-draft
POST /api/v1/ai/tools/finance.reconcile
POST /api/v1/ai/tools/fraud.flag
POST /api/v1/ai/tools/customer.create-order-draft
```

### 12.3 Approval-required tools

```http
POST /api/v1/ai/action-requests
GET  /api/v1/ai/action-requests/:request_id
POST /api/v1/ai/action-requests/:request_id/approve
POST /api/v1/ai/action-requests/:request_id/reject
```

Approval endpoint memvalidasi actor, role, action risk, scope, current state, dan idempotency sebelum execute.

AI action response:

```json
{
  "data": {
    "action_request_id": "uuid",
    "risk_level": "HIGH",
    "status": "PENDING_APPROVAL",
    "target": {
      "type": "order",
      "id": "uuid"
    },
    "proposed_changes": {},
    "evidence": []
  }
}
```

---

## 13. Order State Command Contract

### 13.1 Allowed transition commands

| Current state | Command | Next state | Actor |
|---|---|---|---|
| Draft | `createOrder` | `WAITING_ADMIN` | Customer / Admin / Driver |
| `WAITING_ADMIN` | `reviewOrder` | `WAITING_DRIVER` | Admin Operasional |
| `WAITING_DRIVER` | `offerOrder` | `WAITING_DRIVER` | Admin / AI rule |
| `WAITING_DRIVER` | `acceptOffer` | `ACCEPTED` / `ASSIGNED` | Driver |
| `WAITING_DRIVER` | `directAssign` | `ASSIGNED` | Admin |
| `ASSIGNED` | `startPickup` | `GOING_TO_PICKUP` | Driver |
| `GOING_TO_PICKUP` | `arrivePickup` | `ARRIVED_PICKUP` | Driver |
| `ARRIVED_PICKUP` | `confirmPickup` | `PICKED_UP` | Driver |
| `PICKED_UP` | `startDelivery` | `GOING_TO_CUSTOMER` | Driver |
| `GOING_TO_CUSTOMER` | `arriveCustomer` | `ARRIVED_CUSTOMER` | Driver |
| `ARRIVED_CUSTOMER` | `completeOrder` | `COMPLETED` | Driver / authorized Admin |
| Active state | `cancelOrder` | `CANCELLED` | Customer / Driver / Admin |

### 13.2 State command rules

- Every transition validates current state.
- Every transition creates `order_event`.
- Every transition creates audit context.
- Idempotent retry returns the existing command result.
- Invalid transition returns `ORDER_INVALID_STATE`.
- High-impact transition may require approval according to matrix.

### 13.3 Progress payload

```json
{
  "progress_type": "PICKED_UP",
  "note": "Barang sudah diterima",
  "location": {
    "latitude": -7.0,
    "longitude": 112.0,
    "accuracy_m": 10
  },
  "evidence_file_ids": []
}
```

Location menjadi progress snapshot. Live location dikirim ke endpoint location terpisah.

---

## 14. Query, Pagination, Filter, dan Sorting

### 14.1 Cursor pagination

Collection endpoint memakai cursor pagination untuk list yang dapat berubah cepat.

```text
?limit=25&cursor=<opaque-cursor>
```

Rules:

- Default limit: 25.
- Maximum limit: 100.
- Cursor opaque dan tidak boleh diinterpretasi client.
- Stable sort memakai timestamp + unique id.
- Response selalu menyertakan `has_more` dan `next_cursor`.

### 14.2 Filters

Filter harus tervalidasi per resource. Filter yang tidak dikenal menghasilkan `INVALID_FILTER`, bukan diabaikan diam-diam.

### 14.3 Sorting

Sorting yang tersedia didefinisikan per endpoint. Client tidak boleh meminta kolom arbitrary sebagai sort key.

### 14.4 Search

Search hanya mencari field yang diizinkan oleh role dan endpoint. Search Customer / address tidak boleh mengembalikan data di luar scope.

---

## 15. Idempotency, Concurrency, dan Retry

### 15.1 Idempotency

Wajib pada:

- Create order.
- Confirm WhatsApp draft.
- Accept offer.
- Payment submission.
- Refund command.
- Settlement submit.
- File complete upload.
- AI action execute.

Idempotency key terikat pada actor, endpoint, payload fingerprint, dan retention window.

### 15.2 Concurrency

- Offer acceptance menggunakan database transaction lock.
- Order status update memakai optimistic / state version check.
- Payment callback memakai event idempotency.
- Webhook provider memakai external event id sebagai deduplication key.
- Duplicate submit tidak boleh membuat order, payment, invoice, atau finance entry ganda.

### 15.3 Retry

- Client boleh retry pada timeout dengan idempotency key yang sama.
- Client tidak boleh retry command dengan idempotency key baru tanpa memastikan hasil command sebelumnya.
- Provider retry dicatat pada delivery / webhook event.
- Error permanent tidak di-retry tanpa perubahan input atau authority.

---

## 16. Security and Privacy Contract

- Bearer session divalidasi pada setiap request protected.
- RBAC dan resource scope divalidasi sebelum query maupun command.
- Owner-only settings tidak dapat dipanggil oleh Admin Operasional / Finance.
- Customer tracking tidak mengembalikan live Driver map atau nomor HP Driver.
- Merchant finance response hanya berisi scope Merchant.
- PII tidak dimasukkan ke public URL.
- File download memakai signed URL / controlled access.
- Webhook memvalidasi signature.
- Rate limit diterapkan pada OTP, login, search, upload, dan public endpoint yang berisiko abuse.
- Audit menyimpan actor, action, entity, source, request id, dan waktu.

---

## 17. Event Contract

Domain events minimum:

```text
order.created
order.reviewed
order.offer.created
order.offer.accepted
order.assigned
order.progress.updated
order.completed
order.cancelled
payment.submitted
payment.verified
invoice.draft.created
invoice.final.created
driver.deposit.submitted
settlement.draft.created
settlement.approved
incident.created
incident.escalated
notification.queued
ai.action.requested
ai.action.approved
ai.action.rejected
```

Event envelope:

```json
{
  "event_id": "uuid",
  "event_type": "order.created",
  "occurred_at": "timestamp",
  "source": "api",
  "actor": {
    "type": "customer",
    "id": "uuid"
  },
  "entity": {
    "type": "order",
    "id": "uuid"
  },
  "data": {},
  "correlation_id": "req_..."
}
```

Event consumer wajib idempotent dan tidak boleh mengambil authority yang tidak dimiliki service asal.

---

## 18. API Verification Checklist

- [x] Semua business writes berada di Fastify `/api/v1`.
- [x] Response envelope single resource, collection, command, dan error tersedia.
- [x] Auth Guest, WhatsApp OTP, session, device, dan conversion tersedia.
- [x] Customer service, marketplace, cart, checkout, order, tracking, invoice, reward, promo, rating, dan support tersedia.
- [x] Admin Operasional order intake, draft WhatsApp, dispatch, progress, tracking, dan incident tersedia.
- [x] Driver offer 60 detik, accept, active order, progress, self-input, offline sync, dan deposit tersedia.
- [x] Merchant order, product, availability, hours, branch, performance, finance summary, dan staff tersedia.
- [x] Finance payment, deposit, reconciliation, settlement, refund, correction, dan report tersedia.
- [x] Owner master, report, audit, user, role, permission, dan governance tersedia.
- [x] AI tool layer dipisahkan dari direct database access.
- [x] Order state transitions eksplisit dan tervalidasi.
- [x] Idempotency dan concurrency rules tersedia.
- [x] Cursor pagination, filter, sorting, dan search memiliki boundary.
- [x] Webhook dan event contract memiliki deduplication / audit rule.
- [x] Security boundary Customer live map, Driver phone, Merchant finance, dan Owner settings terdokumentasi.
- [x] Tidak ada endpoint yang boleh melewati RBAC / approval.

---

## 19. Final Status

```text
API_CONTRACT.md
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

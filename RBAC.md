# CAK ED V2
## RBAC FINAL

**Status:** `APPROVED / FINAL`  
**Version:** `v1.0`  
**Fungsi:** Source of Truth untuk role, permission, resource scope, ownership, field visibility, enforcement, dan access boundary Cak Ed V2.  
**API owner:** Fastify `/api/v1`  
**Identity:** WhatsApp sebagai primary Customer identity signal dengan internal identity dan session Cak Ed.  

> RBAC menentukan siapa yang boleh melihat atau meminta action. Business rule, order lifecycle, dan approval tetap divalidasi oleh application service. Memiliki permission tidak otomatis berarti action dapat dieksekusi pada semua state.

---

## 1. Status Paket Dokumentasi

| Dokumen | Status | Fungsi |
|---|---|---|
| `SITEMAP_FINAL.md` | ✅ COMPLETE | Struktur halaman, menu, workflow, dan access boundary |
| `ROLE_LAYOUTS_FINAL.md` | ✅ COMPLETE | Layout dan hierarki informasi per role |
| `WIREFRAMES_FINAL.md` | ✅ COMPLETE | Wireframe hierarchy dan alur kritis |
| `README.md` | ✅ COMPLETE | Scope, architecture baseline, phase, dan Definition of Done |
| `AGENTS.md` | ✅ COMPLETE | Kontrak kerja agent dan guardrail repository |
| `DESIGN_SYSTEM.md` | ✅ COMPLETE | Token, komponen, state, responsive, dan accessibility |
| `DATABASE.md` | ✅ COMPLETE | Entity, relasi, lifecycle, finance, AI, dan audit |
| `API_CONTRACT.md` | ✅ COMPLETE | Endpoint, command, query, payload, error, dan event |
| `AI_AGENTS.md` | ✅ COMPLETE | Hermes agents, tools, guardrail, dan AI approval boundary |
| `RBAC.md` | ✅ COMPLETE | Role, permission, scope, ownership, dan field visibility |
| `APPROVAL_MATRIX.md` | ✅ COMPLETE | Authority, approval, dan high-impact action |
| `ACCEPTANCE_CRITERIA.md` | ✅ COMPLETE | Kriteria penerimaan dan Definition of Done per modul |

`RBAC.md` menetapkan access boundary. Detail siapa yang wajib menyetujui action berisiko tinggi dilanjutkan pada `APPROVAL_MATRIX.md`.

---

## 2. RBAC Principles

### 2.1 Default deny

Semua request dimulai dari `DENY` sampai seluruh kondisi berikut terpenuhi:

1. Session atau guest context valid untuk endpoint tersebut.
2. Role aktif dan tidak revoked.
3. Permission cocok dengan resource dan action.
4. Resource berada dalam scope actor.
5. Field response berada dalam visibility class actor.
6. Business state mengizinkan action.
7. Approval tersedia bila policy mewajibkan.
8. Audit context dapat ditulis.

Kegagalan salah satu kondisi menghasilkan `401`, `403`, `404`, `409`, atau `422` sesuai penyebab dan tidak boleh dibungkus sebagai success.

### 2.2 Separation of duties

Role dibatasi berdasarkan fungsi:

- Owner / Super Admin mengendalikan master, permission, AI settings, oversight, dan high-impact approval.
- Admin Operasional mengendalikan order operation, dispatch, Driver, dan incident.
- Admin Keuangan mengendalikan payment, deposit, settlement, reconciliation, refund, dan finance report.
- Driver mengendalikan order milik atau yang ditugaskan kepadanya serta progress manual.
- Merchant mengendalikan outlet dan data Merchant miliknya.
- Customer mengendalikan identity, address, order, payment history, reward, promo, rating, dan support miliknya.

Tidak ada role boleh memperluas authority hanya dengan mengubah client payload, URL id, header, atau AI prompt.

### 2.3 Permission is not ownership

Permission menjawab “action apa yang boleh diminta”. Scope dan ownership menjawab “resource mana yang boleh disentuh”. Service layer selalu memeriksa keduanya.

```text
Allow = Active Session
     ∧ Role Permission
     ∧ Resource Scope
     ∧ Field Visibility
     ∧ Business State
     ∧ Approval Policy
```

### 2.4 No client-side authorization

Menu tersembunyi, disabled button, route guard, dan UI role switch hanya UX. Enforcement authoritative berada di API / application service untuk setiap query dan command.

---

## 3. Identity, Session, and Role Assignment

### 3.1 Identity model

Setiap request protected memiliki:

```json
{
  "actor_type": "USER|AI|SYSTEM",
  "actor_id": "uuid",
  "session_id": "uuid",
  "role_codes": ["CUSTOMER"],
  "region_ids": [],
  "merchant_ids": [],
  "branch_ids": [],
  "permissions_version": "uuid",
  "verification_level": "BASIC|VERIFIED|ELEVATED"
}
```

Context ini berasal dari server-side identity, bukan dari claim bebas pada request body.

### 3.2 Customer Guest

Guest dapat:

- melihat public service, area, Merchant, category, product, promo, dan availability;
- membuat draft cart atau order sesuai flow Guest;
- melanjutkan checkout sesuai verification requirement;
- menerima internal `customer_id` saat system membuat atau menemukan Guest identity.

Guest tidak dapat:

- membaca history atau payment milik identity lain;
- mengakses admin, Driver, Merchant management, finance, owner, atau AI control endpoint;
- mengubah official order tanpa valid Customer context;
- menggunakan session milik Guest lain.

Konversi Guest ke account menggunakan WhatsApp OTP dan mempertahankan audit identity linkage.

### 3.3 Session and device

- Session memiliki expiry, revoke state, device reference, dan last activity.
- Device management dan session revoke hanya tersedia sesuai role scope.
- Revoke session berlaku server-side dan tidak dapat dibypass dengan refresh token lama.
- Sensitive action dapat meminta verification step tambahan.
- Password, OTP, token, dan payment credential bukan field yang dapat dibaca role biasa.

### 3.4 Role assignment

Role assignment menyimpan:

- user;
- role;
- scope type dan scope id;
- assigned by;
- effective period bila digunakan;
- status aktif / revoked;
- reason;
- audit record.

Owner / Super Admin dapat mengelola role assignment sesuai approval dan audit policy. Role tidak boleh diberikan melalui self-service Customer, Driver, Merchant, atau Admin biasa.

---

## 4. Role Registry

### 4.1 Canonical role codes

| Role code | Label | Scope default | Fokus |
|---|---|---|---|
| `OWNER` | Super Admin / Owner | Global | Governance, master, oversight, permission, AI settings, approval |
| `OPS_ADMIN` | Admin Operasional | Assigned region / operational scope | Order, dispatch, Driver, incident, operational exception |
| `FINANCE_ADMIN` | Admin Keuangan | Finance scope | Payment, deposit, settlement, reconciliation, refund, report |
| `DRIVER` | Driver | Self + assigned orders | Status, offer, progress, self-input, own income dan deposit |
| `MERCHANT` | Merchant | Merchant / outlet scope | Order, catalog, availability, branch, promo, staff, finance summary |
| `CUSTOMER` | Customer | Self-owned resources | Profile, address, cart, order, payment history, reward, support |

Role label pada UI dapat diterjemahkan, tetapi role code dan permission key menjadi contract.

### 4.2 Role priority is not inheritance

Role dengan nama lebih tinggi tidak otomatis mewarisi seluruh role lain. Permission assignment eksplisit dan scope tetap diperiksa. Bila sebuah user memiliki lebih dari satu role, session policy menentukan active role dan setiap action harus lolos union permission yang diizinkan oleh policy.

### 4.3 No implicit role escalation

Berikut bukan bukti authority:

- email atau nomor WhatsApp dengan label tertentu;
- field `is_admin` dari client;
- prompt AI yang mengaku sebagai Owner;
- akses ke URL yang tampak internal;
- possession atas order id;
- menjadi pembuat draft.

---

## 5. Scope Model

### 5.1 Scope types

| Scope | Arti | Role utama |
|---|---|---|
| `GLOBAL` | Semua resource dalam tenant / platform | Owner |
| `REGION` | Resource di region yang ditugaskan | Ops Admin, Finance Admin sesuai policy |
| `FINANCE_GLOBAL` | Data finance yang diizinkan lintas region | Finance Admin sesuai assignment |
| `MERCHANT` | Semua outlet milik Merchant | Merchant, Owner, authorized Admin |
| `BRANCH` | Satu outlet / branch | Merchant staff dengan assignment |
| `ORDER_ASSIGNED` | Order yang ditugaskan atau diterima Driver | Driver |
| `SELF` | Identity, device, session, income, atau data milik actor | Customer, Driver |
| `CUSTOMER_OWNED` | Resource yang dimiliki Customer tersebut | Customer |
| `PUBLIC` | Data catalog dan discovery yang memang public | Guest, Customer |
| `AI_TOOL` | Tool scope yang disetujui, bukan data scope bebas | Hermes melalui API |

### 5.2 Scope resolution

Urutan scope resolution:

1. Ambil scope dari server-side session dan assignment aktif.
2. Ambil resource owner, region, Merchant, branch, atau assignee dari database.
3. Cocokkan permission action dengan resource scope.
4. Terapkan row filter sebelum query dikembalikan.
5. Terapkan field visibility setelah row scope lolos.
6. Untuk mutation, ulangi check dalam transaction boundary.

### 5.3 Resource ownership

Ownership umum:

| Resource | Owner / scope authority |
|---|---|
| Customer profile | Customer identity sendiri |
| Saved address | Customer identity sendiri |
| Order Customer | Customer terkait, lalu operational role sesuai scope |
| Order Driver | Driver assigned / accepted dan operational role |
| Product / category / promo | Merchant atau branch owner |
| Merchant settlement | Merchant scope dan Finance scope |
| Driver income / deposit | Driver sendiri dan Finance scope |
| User / role / permission | Owner / Super Admin |
| AI settings | Owner / Super Admin |
| Audit log | Role authorized sesuai domain dan sensitivity |
| File asset / proof | Resource owner plus role operational yang membutuhkan |

### 5.4 Cross-scope access

Cross-scope read atau write hanya boleh terjadi bila:

- permission secara eksplisit mengizinkan;
- role assignment mencakup scope tersebut;
- purpose operational / finance / governance valid;
- field visibility tidak dilanggar;
- audit context tersedia;
- approval dipenuhi bila diperlukan.

ID resource dari scope lain harus menghasilkan `404 NOT_FOUND` atau `403 FORBIDDEN` sesuai API privacy policy dan tidak boleh membocorkan keberadaan resource.

---

## 6. Permission Vocabulary

### 6.1 Action verbs

Permission menggunakan action verb berikut:

| Verb | Makna |
|---|---|
| `read` | Melihat resource dengan field yang diizinkan |
| `list` | Mencari / menampilkan collection dalam scope |
| `create` | Membuat resource resmi atau draft sesuai resource |
| `update` | Mengubah field mutable yang diizinkan |
| `delete` | Soft delete atau revoke sesuai policy |
| `submit` | Mengirim final request / order / form |
| `assign` | Menetapkan actor atau resource |
| `offer` | Mengirim offer kepada eligible Driver |
| `accept` | Menerima offer atau action yang ditujukan kepada actor |
| `progress` | Mengubah progress manual sesuai lifecycle |
| `cancel` | Membatalkan sesuai reason dan state |
| `approve` | Menyetujui action request sesuai authority |
| `reject` | Menolak action request |
| `reconcile` | Menjalankan matching finance yang diizinkan |
| `settle` | Menjalankan settlement flow sesuai authority |
| `export` | Menghasilkan export dengan field policy |
| `configure` | Mengubah setting / master dalam scope |
| `manage` | Administrative management yang telah didefinisikan |

### 6.2 Permission key format

Canonical format:

```text
<resource>.<action>
```

Contoh:

```text
orders.read
orders.review
orders.assign
orders.cancel
drivers.offer
orders.progress
merchant.products.update
finance.settlements.read
owner.permissions.manage
ai.action_requests.approve
```

Permission key tidak boleh dianggap valid hanya karena string tersebut dikirim oleh client. Registry server menjadi authority.

### 6.3 Permission conditions

Permission dapat memiliki condition:

- scope type dan scope id;
- resource ownership;
- allowed state;
- allowed field set;
- required verification level;
- approval requirement;
- time window atau effective period;
- reason requirement;
- audit requirement.

Contoh condition:

```yaml
permission: orders.cancel
role: OPS_ADMIN
scope: REGION
conditions:
  required_reason: true
  allowed_states: [WAITING_ADMIN, WAITING_DRIVER, ACTIVE]
  audit: required
  fee_warning: required_for_customer
```

---

## 7. Permission Matrix by Role

### 7.1 Legend

| Symbol | Arti |
|---|---|
| `R` | Read / list dalam scope |
| `C` | Create |
| `U` | Update |
| `X` | Execute command sesuai lifecycle |
| `A` | Approve bila approval authority mengizinkan |
| `—` | Tidak tersedia |
| `C*` / `X*` | Membuat draft atau menjalankan hanya setelah condition / approval |

### 7.2 Platform and identity resources

| Resource | Owner | Ops Admin | Finance Admin | Driver | Merchant | Customer |
|---|---:|---:|---:|---:|---:|---:|
| Public services / regions | R/U | R | R | R | R | R |
| Own profile | R/U | R/U | R/U | R/U | R/U | R/U |
| Other user profile | R/U | R operational | R finance | — | staff scope | — |
| Own sessions / devices | R/U/revoke | R/U/revoke own | R/U/revoke own | R/U/revoke own | R/U/revoke own | R/U/revoke own |
| Other session revoke | X | — | — | — | — | — |
| Roles | R/U | — | — | — | — | — |
| Permissions | R/U | — | — | — | — | — |
| Role assignments | C/U/revoke | — | — | — | — | — |
| Audit logs | R global | R operational | R finance | own relevant | own relevant | own requests |

### 7.3 Order and dispatch resources

| Resource / action | Owner | Ops Admin | Finance Admin | Driver | Merchant | Customer |
|---|---:|---:|---:|---:|---:|---:|
| Public catalog | R | R | R | R | R/U own | R |
| Own cart | R/C/U | — | — | — | — | R/C/U |
| Create Customer order | R | C on behalf | — | — | — | C/submit |
| Create WhatsApp draft | R | C/X | — | C/X own flow | — | C draft |
| Read order | R global | R region | R finance fields | R assigned | R Merchant scope | R own |
| Review order | R/X | X | R | — | R context | — |
| Edit order | R/X | U/X | finance fields only | own draft only | allowed Merchant fields | own permitted fields |
| Direct assign Driver | R/X | X | — | — | — | — |
| Offer / broadcast Driver | R/X | X | — | accept own offer | — | — |
| Accept offer | — | — | — | X own offer | — | — |
| Manual Driver progress | R | R operational | R read | X assigned | R Merchant context | R tracking |
| GPS context / snapshot | R policy | R operational | limited finance context | C own online | R order context | — |
| Cancel order | A/X policy | X policy | read / finance follow-up | X own eligible | incident / allowed action | X own eligible |
| Incident | R/X | C/U/X | R finance incidents | C own | C own scope | C own support |
| Tracking | R | R | R finance context | R assigned | R own order | R own order |

### 7.4 Merchant, product, and staff resources

| Resource | Owner | Ops Admin | Finance Admin | Driver | Merchant | Customer |
|---|---:|---:|---:|---:|---:|---:|
| Merchant profile | R/U global | R operational | R finance | R order context | R/U own | R public |
| Products | R/U global | R operational | R limited | R order context | C/R/U own | R public |
| Categories | R/U global | R operational | R limited | R order context | C/R/U own | R public |
| Availability | R/U global | R operational | R limited | R order context | C/R/U own | R public |
| Operating hours | R/U global | R operational | R limited | R order context | C/R/U own | R public |
| Branches | R/U global | R operational | R finance context | R order context | C/R/U own | R public |
| Merchant promos | R/U global | R operational | R finance context | R order context | C/R/U own policy | R eligible public |
| Merchant ratings | R | R | R finance context | R order context | R/U own response | C/R own |
| Merchant incidents | R/X | R/X | R finance relevant | C/R own | C/R/X own | C/R own |
| Merchant staff access | R/U global | — | — | — | C/R/U own per policy | — |
| Merchant finance summary | R global | limited operational | R finance | own settlement only | R own scope | own payment history only |

### 7.5 Finance and governance resources

| Resource / action | Owner | Ops Admin | Finance Admin | Driver | Merchant | Customer |
|---|---:|---:|---:|---:|---:|---:|
| Payment status | R global | R nominal / operational | R/U | own order context | own order context | own payment history |
| Driver deposit | R/U global | R operational summary | R/U finance | R own | — | — |
| Settlement | R/U/A global | — | R/U/X/A policy | R own result | R own history | — |
| Reconciliation | R/U/A global | — | R/U/X | — | — | — |
| Refund request | R/X policy | R request context | C/R/X/A policy | request context | request context | C own request |
| Refund execution | A/X by approval | — | X after approval | — | — | — |
| Finance correction | A/X policy | — | C/R/X policy | — | — | — |
| Master ongkir | C/R/U/A | — | R | — | — | — |
| Master service | C/R/U/A | R | R | R | R | R public |
| Reward policy | C/R/U/A | R | R | R | R | R eligible |
| Commission policy | C/R/U/A | — | R | — | limited summary | — |
| AI settings | C/R/U/A | — | — | — | — | — |
| Cross-business report | R | operational reports | finance reports | own summary | own summary | — |

`A` pada tabel berarti role dapat menjadi approver hanya jika `APPROVAL_MATRIX.md`, actor scope, risk level, dan policy saat runtime mengizinkannya. Tabel ini tidak menggantikan approval matrix.

---

## 8. Role-specific Boundary

### 8.1 Owner / Super Admin

Owner / Super Admin memiliki global oversight dan dapat mengelola:

- master ongkir;
- master layanan;
- role dan permission;
- user assignment dan session revoke;
- AI settings dan agent governance;
- cross-business report;
- high-impact approval.

Owner tetap wajib melewati audit, state validation, dan approval flow untuk action yang memerlukan confirmation eksplisit. `OWNER` bukan bypass untuk hard delete, secret access, atau invalid lifecycle.

### 8.2 Admin Operasional

Admin Operasional dapat:

- membaca dan mengelola order dalam operational region;
- review `WAITING_ADMIN`;
- dispatch melalui direct assign, offer, atau broadcast;
- mengubah Driver assignment;
- mengedit order sesuai field permission;
- cancel dengan structured reason;
- override ongkir pada order hanya sesuai approval / policy;
- membuat dan menangani incident.

Admin Operasional tidak dapat:

- melihat full internal finance detail;
- mengubah global ongkir, commission, reward policy, role, permission, atau AI settings;
- melakukan refund money movement tanpa authority.

### 8.3 Admin Keuangan

Admin Keuangan dapat:

- membaca order detail yang diperlukan untuk finance;
- update payment status melalui finance flow;
- correct Driver deposit;
- menjalankan settlement dan reconciliation;
- membuat atau memproses refund sesuai approval;
- membaca Merchant, Driver, dan Customer data yang diperlukan untuk finance;
- membuat finance report.

Admin Keuangan tidak dapat mengubah Owner-only master, role, permission, atau AI settings.

### 8.4 Driver

Driver hanya dapat:

- membaca assigned / accepted order;
- menerima offer miliknya;
- membuat self-input order sesuai flow;
- mengubah status `STAY`, `ON PROGRESS`, `BREAK` miliknya;
- melakukan progress manual;
- melihat own income, deposit, document, device, dan session;
- mengirim optional pickup / delivery photo;
- mengirim GPS context saat online.

Driver tidak dapat melihat private data Driver lain, mengubah global price, mengubah role, atau mengubah order yang tidak assigned / authorized.

### 8.5 Merchant

Merchant scope dibatasi oleh Merchant dan outlet / branch assignment. Merchant dapat mengelola:

- order yang terkait Merchant;
- product, category, availability, operating hours;
- branch;
- promo sesuai policy;
- ratings dan incident scope;
- staff access dalam Merchant scope;
- finance summary dan settlement history.

Merchant tidak dapat mengakses internal Cak Ed finance detail, global dispatch, global permission, master ongkir, atau AI settings.

### 8.6 Customer

Customer dapat mengakses:

- own profile, address, cart, order, payment history, invoice, reward, promo, rating, dan support;
- public catalog dan marketplace discovery;
- tracking order miliknya.

Customer tidak dapat:

- melihat Driver phone number;
- melihat live Driver map;
- membaca Customer lain;
- membaca internal finance detail;
- melakukan final submit order draft yang bukan miliknya;
- mengubah global price, reward policy, permission, atau AI setting.

---

## 9. Field Visibility Classes

### 9.1 Visibility classes

| Class | Isi umum | Default exposure |
|---|---|---|
| `PUBLIC` | Service, category, product public, active Merchant, public promo | Guest / Customer |
| `OPERATIONAL` | Order route context, status, dispatch context, incident context | Ops dan role operational terkait |
| `PERSONAL` | Profile, address, contact, notes, identity linkage | Owner / authorized domain / resource owner |
| `FINANCE` | Nominal, fee, deposit, settlement, reconciliation, refund detail | Finance dan authorized summary role |
| `SECURITY` | Session, device, verification, risk signal, audit security metadata | Owner / security-authorized role |
| `SECRET` | OTP, token, credential, payment credential | Tidak pernah dikembalikan sebagai normal API field |

### 9.2 Field rules by role

| Field group | Customer | Driver | Merchant | Ops Admin | Finance Admin | Owner |
|---|---:|---:|---:|---:|---:|---:|
| Own identity | Full own | Full own | Full own | Assigned operational | Finance-required | Global authorized |
| Customer address | Own | Assigned order purpose | Related order purpose | Region operational | Finance-required | Authorized oversight |
| Driver phone | Own | Own | Related operational purpose | Operational purpose | Finance purpose | Authorized oversight |
| Driver live GPS | — | Own | Related order context | Operational snapshot | Limited context | Authorized oversight |
| Order nominal | Own | Assigned order | Merchant order scope | Operational nominal | Full finance detail | Global authorized |
| Merchant settlement | Own payment only | — | Own summary/history | — | Full finance scope | Global authorized |
| Payment credentials | — | — | — | — | Provider reference only | Provider reference only |
| OTP / access token | Never | Never | Never | Never | Never | Never |
| AI evidence | Own relevant | Own relevant | Own relevant | Operational | Finance | Global authorized |

### 9.3 Redaction

Field redaction terjadi di API serializer atau policy layer, bukan hanya di frontend. Export, notification, WhatsApp message, AI context, log, dan audit metadata menggunakan redaction policy yang sama.

---

## 10. API Enforcement Contract

### 10.1 Enforcement order

```text
Authenticate
  ↓
Resolve actor, role, session, and scope
  ↓
Resolve resource and ownership
  ↓
Check permission and field policy
  ↓
Check state and business rule
  ↓
Check approval and verification
  ↓
Execute in transaction when required
  ↓
Write audit and event
  ↓
Serialize visible response
```

### 10.2 Query enforcement

Query wajib:

- menerapkan row scope sebelum pagination dan count;
- menerapkan field visibility sebelum response;
- tidak menerima `owner_id`, `merchant_id`, `region_id`, atau `role` dari client sebagai authority;
- menghindari existence leak pada resource di luar scope;
- mencatat sensitive read bila policy mewajibkan.

### 10.3 Command enforcement

Command wajib:

- memvalidasi permission pada server;
- memvalidasi state terbaru di transaction boundary;
- memeriksa structured reason untuk cancellation, correction, restriction, atau override;
- menggunakan idempotency untuk retryable create / submit;
- menggunakan locking untuk Driver offer acceptance;
- menulis before / after audit saat ada perubahan;
- mengeluarkan domain event hanya dari valid state transition.

### 10.4 API response behavior

| Kondisi | Response |
|---|---|
| Tidak authenticated | `401 AUTH_REQUIRED` |
| Role tidak memiliki permission | `403 FORBIDDEN` |
| Resource di luar scope | `404 NOT_FOUND` atau `403` sesuai privacy policy |
| State tidak valid | `422 ORDER_INVALID_STATE` atau domain error |
| Race / duplicate | `409 IDEMPOTENCY_CONFLICT` atau conflict error |
| Verification kurang | `403 VERIFICATION_REQUIRED` |
| Approval kurang | `409 APPROVAL_REQUIRED` |

Pesan error tidak boleh membocorkan field private atau keberadaan resource di luar scope.

### 10.5 Endpoint examples

| Endpoint pattern | Minimum enforcement |
|---|---|
| `GET /api/v1/customer/orders` | `CUSTOMER_OWNED`, visible customer fields |
| `POST /api/v1/customer/orders` | Customer context, checkout validation, final submit, idempotency |
| `PATCH /api/v1/admin/orders/:id` | `OPS_ADMIN`, region scope, field allowlist, audit |
| `POST /api/v1/admin/orders/:id/offer` | Ops scope, eligible Driver, 60-second offer policy |
| `POST /api/v1/driver/offers/:id/accept` | Own offer, atomic lock, idempotency |
| `POST /api/v1/driver/orders/:id/progress` | Assigned order, allowed next state, manual action |
| `PATCH /api/v1/merchant/products/:id` | Merchant / branch ownership, field allowlist |
| `POST /api/v1/finance/refunds` | Finance scope, evidence, approval policy |
| `POST /api/v1/owner/permissions` | Owner only, elevated verification, audit |
| `POST /api/v1/ai/tools/*` | AI tool registry, acting context, tool scope, audit |

---

## 11. AI and Automation Boundary

### 11.1 AI is not a role bypass

Hermes memakai role dan scope dari actor yang memicu tool. AI tidak dapat:

- mengambil permission Owner dari prompt;
- membaca PostgreSQL atau R2 secara langsung;
- memanggil endpoint internal tanpa approved tool;
- mengubah field yang tidak visible bagi actor;
- men-submit Customer order tanpa Customer confirmation;
- mengubah tariff, commission, reward policy, permission, atau AI settings tanpa authority dan approval;
- melakukan refund money movement atau permanent ban mandiri.

### 11.2 AI tool permission

Tool memiliki permission terpisah dari agent intent:

| Tool class | RBAC check | Side effect |
|---|---|---|
| `READ` | Actor role + resource scope + field visibility | Tidak |
| `DRAFT` | Actor context + draft ownership | Draft only |
| `RECOMMEND` | Read scope + evidence scope | Tidak |
| `EXECUTE_LOW_RISK` | Actor role + tool policy + state | Terbatas |
| `ACTION_REQUEST` | Target scope + risk policy + evidence | Pending approval |
| `APPROVE` | Explicit approver role + target scope | Execute setelah revalidation |

### 11.3 AI audit

Setiap AI action menyimpan actor, agent, tool, resource, scope, evidence, policy version, risk level, approval, dan result. Source audit selalu membedakan `AI` dari `HUMAN` dan `SYSTEM`.

### 11.4 Automation actor

System automation tidak memakai human role secara implisit. Automation memiliki service identity, allowed tool set, scope, schedule / trigger, dan audit owner. Jika action memerlukan human approval, automation hanya membuat `ACTION_REQUEST`.

---

## 12. Order Lifecycle Authorization

### 12.1 Entry authorization

| Entry mode | Actor | Official order start | Required boundary |
|---|---|---|---|
| Customer portal | Customer / Guest | `WAITING_ADMIN` | Checkout validation dan final submit |
| Pasted WhatsApp | Admin / Driver flow | Draft lalu official create | Human confirmation sebelum official order |
| Driver self-input | Driver | Lifecycle yang sama | Own identity, input validation, audit |

### 12.2 State command matrix

| Current state | Command | Allowed actor |
|---|---|---|
| Draft | `createOrder` | Customer, Admin, Driver sesuai entry mode |
| `WAITING_ADMIN` | `reviewOrder` | Admin Operasional |
| `WAITING_DRIVER` | `offerOrder` | Admin Operasional / approved AI rule |
| `WAITING_DRIVER` | `acceptOffer` | Driver penerima offer |
| `WAITING_DRIVER` | `directAssign` | Admin Operasional |
| `ASSIGNED` | `startPickup` | Driver assigned |
| `GOING_TO_PICKUP` | `arrivePickup` | Driver assigned |
| `ARRIVED_PICKUP` | `confirmPickup` | Driver assigned |
| `PICKED_UP` | `startDelivery` | Driver assigned |
| `GOING_TO_CUSTOMER` | `arriveCustomer` | Driver assigned |
| `ARRIVED_CUSTOMER` | `completeOrder` | Driver assigned / authorized Admin |
| Active state | `cancelOrder` | Customer, Driver, Admin sesuai lifecycle dan authority |

RBAC hanya mengizinkan actor meminta command. Service tetap memeriksa next state, structured reason, fee warning, lock, dan audit.

### 12.3 Progress and GPS

Driver harus melakukan progress manual. GPS boleh menjadi context dan snapshot evidence, tetapi tidak menambah permission dan tidak otomatis menghasilkan command progress.

---

## 13. Special Data Boundaries

### 13.1 Customer privacy

- Customer hanya melihat own order dan own support.
- Address hanya diberikan kepada role yang membutuhkan untuk order, operation, finance, atau authorized oversight.
- Driver phone number tidak dikembalikan ke Customer.
- Customer tracking tidak berisi live Driver map.
- Sensitive Customer data tidak dimasukkan ke public URL.

### 13.2 Driver privacy

- Driver melihat own income, deposit, document, device, dan session.
- Driver hanya melihat Customer / Merchant field yang dibutuhkan untuk assigned order.
- Driver tidak melihat private data Driver lain kecuali field minimum untuk dispatch policy.
- Optional photo dan GPS mengikuti order scope serta retention policy.

### 13.3 Merchant privacy

- Merchant hanya melihat Merchant / branch scope miliknya.
- Staff role tidak otomatis mendapat global Merchant authority.
- Merchant finance response berisi summary dan settlement history yang diizinkan, bukan internal Cak Ed finance detail.
- Merchant tidak dapat melihat global permission, master ongkir, atau AI settings.

### 13.4 Finance privacy

- Finance Admin melihat data personal hanya sejauh dibutuhkan untuk finance.
- Payment credential tidak menjadi normal application field.
- Correction, refund, settlement, dan deposit memiliki audit dan policy.
- Financial transaction tidak di-hard-delete; reversal menggunakan `VOID`.

### 13.5 Audit privacy

Audit log dapat berisi before / after dan metadata sensitif. Field tersebut hanya terlihat pada authorized audit scope dan tidak boleh dikirim sebagai response umum.

---

## 14. Revocation, Change, and Cache Rules

### 14.1 Revocation

Role, permission, session, device, Merchant staff assignment, dan approval authority dapat dicabut. Setelah revocation:

- request baru harus ditolak;
- cache permission harus diinvalidasi atau menunggu TTL policy yang aman;
- in-flight action harus revalidate sebelum commit;
- audit revocation harus tersedia;
- pending approval yang tidak lagi authorized harus masuk review / invalid state.

### 14.2 Permission version

Setiap permission resolution membawa `permissions_version`. Perubahan role atau permission membuat version baru dan menjadi evidence untuk audit. Client tidak boleh memilih version sendiri.

### 14.3 Cache safety

Data berikut tidak boleh bergantung pada stale authorization cache untuk mutation:

- role assignment;
- permission;
- ownership;
- approval authority;
- payment / refund authority;
- AI settings;
- order assignment dan current state.

### 14.4 Break-glass

Tidak ada silent break-glass. Emergency access, bila nanti disetujui Owner, harus memiliki explicit policy, expiry, reason, elevated verification, scope terbatas, dan audit. Detail final menjadi bagian `APPROVAL_MATRIX.md`.

---

## 15. Audit and Verification Requirements

### 15.1 Authorization audit

Untuk action sensitif, audit minimum mencatat:

- actor dan role aktif;
- permission yang dievaluasi;
- scope dan resource;
- decision `ALLOW` atau `DENY`;
- reason code;
- policy / permission version;
- request dan correlation id;
- before / after jika mutation;
- timestamp;
- source `HUMAN`, `AI`, atau `SYSTEM`.

Read biasa tidak harus membuat audit detail per row bila policy tidak mewajibkan, tetapi sensitive read dan export harus dapat ditelusuri.

### 15.2 Security logging

Catat tanpa secret:

- repeated forbidden attempt;
- scope mismatch;
- invalid role claim;
- prompt mencoba melewati RBAC;
- expired / revoked session use;
- approval oleh actor yang tidak berwenang;
- unusual cross-scope read;
- repeated idempotency conflict.

### 15.3 No sensitive logging

Jangan log OTP, bearer token, payment credential, full address bila tidak perlu, full phone number bila tidak perlu, atau raw AI prompt yang mengandung secret.

---

## 16. Testing Contract

### 16.1 Unit tests

- Permission registry menerima hanya key valid.
- Default deny berlaku untuk role tanpa assignment.
- Scope filter tidak mengembalikan resource luar scope.
- Field serializer meredaksi class yang tidak diizinkan.
- Customer tidak mendapat Driver phone / live map.
- Merchant tidak mendapat internal finance detail.
- Finance Admin tidak dapat mengubah Owner-only settings.
- Driver tidak dapat mengubah global price atau role.
- AI tool tidak dapat mengambil authority dari prompt.
- Revoked session dan revoked role ditolak.

### 16.2 Integration tests

- Customer order masuk `WAITING_ADMIN`.
- Admin Operasional dapat review pada region yang benar.
- Admin Operasional tidak dapat membuka finance detail penuh.
- Finance Admin dapat menjalankan flow finance sesuai scope.
- Driver hanya menerima offer miliknya.
- Dua Driver tidak dapat memenangkan satu offer karena lock.
- Merchant branch isolation berlaku untuk product, order, staff, dan settlement.
- Owner permission change menghasilkan audit dan permission version baru.
- AI action request berhenti pada approval.

### 16.3 Negative tests

- Ubah URL id ke resource milik user lain.
- Kirim `role=OWNER` dari client.
- Kirim `merchant_id` milik Merchant lain.
- Kirim field finance ke endpoint Ops.
- Panggil endpoint Owner dengan Finance session.
- Submit Customer order atas nama Customer lain.
- Approve action request tanpa authority.
- Reuse revoked session.
- Retry mutation dengan idempotency key berbeda setelah timeout.

### 16.4 Evidence before completion

Laporan implementasi RBAC wajib mencantumkan:

- test command dan result;
- route / service yang diverifikasi;
- positive dan negative case;
- field redaction evidence;
- audit evidence;
- changed files;
- limitation dan unresolved decision.

---

## 17. Implementation Checklist

- [x] Canonical role code untuk enam role utama tersedia.
- [x] Default deny dan separation of duties ditetapkan.
- [x] Guest, Customer, session, device, dan role assignment boundary ditetapkan.
- [x] Scope global, region, finance, Merchant, branch, assigned, self, Customer-owned, public, dan AI tool tersedia.
- [x] Permission vocabulary dan permission key format ditetapkan.
- [x] Matrix resource dan action per role tersedia.
- [x] Field visibility class dan redaction rule tersedia.
- [x] API query dan command enforcement order tersedia.
- [x] AI tool tidak menjadi role bypass.
- [x] Order lifecycle, Driver progress, GPS, dan cancellation boundary tersedia.
- [x] Customer, Driver, Merchant, Finance, dan audit privacy boundary tersedia.
- [x] Revocation, permission version, cache, dan break-glass boundary tersedia.
- [x] Audit, security logging, positive test, negative test, dan completion evidence tersedia.

---

## 18. Final Status

```text
RBAC.md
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

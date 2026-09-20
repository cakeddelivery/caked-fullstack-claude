# CAK ED V2
## APPROVAL MATRIX FINAL

**Status:** `APPROVED / FINAL`  
**Version:** `v1.0`  
**Fungsi:** Source of Truth untuk authority, risk level, approval requirement, segregation of duties, high-impact action, escalation, dan execution gate Cak Ed V2.  
**API owner:** Fastify `/api/v1`  
**Approval record:** `ai_action_requests`, `ai_action_approvals`, `audit_logs`, dan domain audit terkait.  

> Matriks ini menetapkan siapa yang dapat meminta, meninjau, menyetujui, dan mengeksekusi action. Nilai nominal threshold yang belum disetujui Owner tidak dibuat-buat di sini; sampai policy nominal tersedia, action mengikuti risk class yang lebih tinggi dan approval yang lebih ketat.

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
| `AI_AGENTS.md` | ✅ COMPLETE | Hermes agents, tools, guardrail, dan AI boundary |
| `RBAC.md` | ✅ COMPLETE | Role, permission, scope, ownership, dan field visibility |
| `APPROVAL_MATRIX.md` | ✅ COMPLETE | Authority, approval, risk, SoD, dan escalation |
| `ACCEPTANCE_CRITERIA.md` | ✅ COMPLETE | Kriteria penerimaan dan Definition of Done per modul |

`RBAC.md` menjawab “siapa boleh meminta action”. Dokumen ini menjawab “siapa wajib menyetujui sebelum action dapat dieksekusi”.

---

## 2. Approval Principles

### 2.1 No authority without scope

Approver harus memiliki:

1. Role aktif.
2. Permission `approve` untuk action tersebut.
3. Scope yang mencakup target resource.
4. Verification level yang sesuai.
5. Tidak berada dalam conflict-of-interest atau self-approval restriction.
6. Access yang belum dicabut atau expired.

Role yang lebih tinggi tidak otomatis membatalkan scope, state, evidence, atau audit requirement.

### 2.2 No self-approval

Default rule:

- requester tidak boleh menyetujui request yang sama;
- agent yang membuat proposal tidak boleh menjadi human approver;
- actor yang mengubah data tidak boleh menyetujui perubahan dirinya bila action termasuk high-impact;
- system automation hanya boleh membuat request atau execute policy-approved low-risk action;
- jika separation tidak mungkin karena staffing, action masuk escalation dan membutuhkan explicit Owner decision.

### 2.3 Approval is not execution

Approval hanya mengubah authority state menjadi boleh dieksekusi. Service tetap melakukan revalidation sebelum commit. Jika current state, ownership, evidence, policy, atau idempotency berubah, approval menjadi invalid dan action tidak dieksekusi.

### 2.4 Human approval for high impact

AI boleh membuat recommendation atau `ACTION_REQUEST`, tetapi tidak boleh menjadi final approver untuk:

- money movement;
- refund execution;
- tariff, commission, atau reward policy;
- permission, role, atau AI settings;
- permanent ban;
- irreversible deletion;
- perubahan order yang berdampak material pada Customer atau Merchant.

---

## 3. Risk Classification

### 3.1 Risk levels

| Level | Makna | Contoh | Default gate |
|---|---|---|---|
| `LOW` | Tidak mengubah official state atau dampaknya mudah dipulihkan | FAQ, search, catalog read, draft, reminder | Permission dan policy check |
| `MEDIUM` | Side effect terbatas atau state operational yang sudah memiliki rule | Create incident, dispatch offer, reconciliation match | Role + state + audit; approval sesuai domain |
| `HIGH` | Mengubah order, fee, restriction, finance record, atau operational authority | Cancel, reassignment override, fee override, correction, temporary restriction | Human approver atau policy gate terdaftar |
| `CRITICAL` | Mengubah uang, policy global, permission, AI authority, atau akses permanen | Refund money movement, tariff, commission, reward policy, role, AI settings, permanent ban | Explicit authorized Owner / authority + revalidation |

### 3.2 Risk scoring inputs

Risk evaluator mempertimbangkan:

- data atau uang yang berubah;
- reversibility;
- jumlah actor / resource terdampak;
- access boundary yang berubah;
- external provider side effect;
- privacy atau security impact;
- apakah action mengubah policy global;
- freshness dan reliability evidence;
- apakah requester adalah AI atau human;
- apakah action berada di state race.

Jika input risk tidak lengkap, gunakan risk level lebih tinggi dan minta review.

### 3.3 Numeric thresholds

Tidak ada nominal threshold baru yang ditetapkan oleh dokumen ini. Implementasi tidak boleh menebak nilai Rupiah, persentase, atau limit approval. Saat Owner menyetujui threshold numeric, threshold harus memiliki:

- effective date;
- currency / unit;
- scope;
- role approver;
- escalation rule;
- audit version;
- test cases.

Sebelum itu, finance action mengikuti risk level, evidence, dan authority matrix paling ketat.

---

## 4. Authority Registry

### 4.1 Authority roles

| Role | Dapat request | Dapat approve | Dapat execute | Boundary utama |
|---|---:|---:|---:|---|
| `OWNER` | Ya | Ya untuk high / critical sesuai scope | Ya melalui service | Global governance dan high-impact approval |
| `OPS_ADMIN` | Ya operational | Ya operational bila policy mengizinkan | Ya operational | Assigned region / order operation |
| `FINANCE_ADMIN` | Ya finance | Ya finance bila policy mengizinkan | Ya finance setelah gate | Finance scope dan provider flow |
| `DRIVER` | Own request | Tidak | Own progress / accepted action | Own atau assigned order |
| `MERCHANT` | Own Merchant request | Tidak global | Own Merchant action | Merchant / branch scope |
| `CUSTOMER` | Own order / support request | Tidak administrative | Own submit / cancel sesuai lifecycle | Customer-owned resource |
| `AI` | Draft / action request | Tidak sebagai human approver | Low-risk policy action | Approved tool dan delegated scope |
| `SYSTEM` | Trigger policy workflow | Tidak | Technical continuation only | Explicit service identity |

### 4.2 Approver eligibility

Approver eligibility harus dinilai saat approval, bukan hanya saat request dibuat. Check minimum:

```text
eligible = active_role
        ∧ permission.approve(action)
        ∧ scope_contains(target)
        ∧ verification_sufficient
        ∧ not_requester
        ∧ not_conflict
        ∧ policy_version_current
```

### 4.3 Owner / Super Admin

Owner / Super Admin menjadi authority utama untuk:

- master ongkir;
- master layanan;
- role dan permission;
- AI settings;
- cross-business governance;
- high-impact approval;
- exception yang tidak dapat diselesaikan oleh domain admin.

Owner tetap menggunakan action request, audit, dan current-state revalidation. Owner tidak mendapat bypass untuk invalid state atau secret data.

### 4.4 Admin Operasional

Admin Operasional menjadi domain authority untuk:

- review order;
- dispatch dan reassignment sesuai rule;
- operational cancellation;
- Driver change;
- order edit dalam allowlist;
- incident dan escalation;
- ongkir override pada order sesuai approval policy.

Admin Operasional tidak menjadi approver untuk full internal finance detail, global master, permission, role, atau AI settings.

### 4.5 Admin Keuangan

Admin Keuangan menjadi domain authority untuk:

- payment status;
- Driver deposit;
- settlement;
- reconciliation;
- refund review dan approval sesuai policy;
- finance correction;
- finance report.

Admin Keuangan tidak dapat mengubah Owner-only master, permission, role, atau AI settings.

---

## 5. Segregation of Duties

### 5.1 Role separation matrix

| Action | Requester | Primary approver | Executor | Self-approval |
|---|---|---|---|---|
| Customer order submit | Customer | Tidak diperlukan bila flow valid | Customer API service | N/A |
| WhatsApp draft conversion | Admin / Driver / AI | Human confirmation | API service | Requester boleh confirm draft miliknya sesuai flow |
| Order cancellation | Customer / Driver / Ops | Ops / policy authority | API service | High-impact self-approval restricted |
| Driver reassignment override | Ops / AI | Ops authority atau Owner bila escalation | API service | Tidak |
| Ongkir override | Ops | Policy approver | API service | Tidak untuk high-risk override |
| Settlement draft | Finance / AI | Tidak pada draft | Finance service | N/A |
| Settlement posting | Finance | Finance approver / Owner escalation | Finance service | Tidak |
| Refund request | Customer / Ops / Finance | Finance authority | Finance provider service | Tidak |
| Refund money movement | Finance / AI request | Finance / Owner authority | Provider adapter | Tidak |
| Finance correction | Finance | Finance approver / Owner escalation | Finance service | Tidak |
| Role assignment | Owner admin | Owner / designated authority | Identity service | Tidak |
| Permission change | Owner admin | Owner | Authorization service | Tidak |
| AI settings change | Owner admin | Owner | AI configuration service | Tidak |
| Permanent ban | Fraud / Ops / AI request | Owner / designated authority | Identity / restriction service | Tidak |

### 5.2 Conflict-of-interest conditions

Conflict harus ditandai bila approver:

- menjadi requester;
- menjadi beneficiary langsung dari uang atau fee;
- memiliki resource yang diubah;
- mengubah evidence yang dipakai untuk approval;
- memiliki role assignment yang sedang diaudit;
- menerima recommendation AI yang dibuat dari data pribadi approver untuk kepentingan dirinya.

Conflict menyebabkan `APPROVAL_CONFLICT` dan wajib dialihkan.

### 5.3 One-person operation

Jika staffing hanya memungkinkan satu human actor:

1. Action tetap dibuat sebagai request.
2. Self-approval tidak otomatis diaktifkan.
3. Action ditahan atau dieskalasikan ke Owner.
4. Alasan dan operational impact dicatat.
5. Owner menentukan exception dengan expiry dan audit.

---

## 6. Approval Matrix by Domain

### 6.1 Legend

| Symbol | Arti |
|---|---|
| `—` | Tidak berwenang |
| `R` | Read / review |
| `Q` | Request / propose |
| `A` | Approve |
| `E` | Execute setelah gate |
| `Q/A*` | Request atau approve hanya jika explicit policy mengizinkan dan SoD terpenuhi |

### 6.2 Order and dispatch

| Action | Customer | Driver | Merchant | Ops Admin | Finance Admin | Owner | AI |
|---|---:|---:|---:|---:|---:|---:|---:|
| Submit own order | E | — | — | E on behalf | — | E | Q only |
| Confirm WhatsApp draft | Q/E own flow | Q/E own flow | — | Q/E | — | Q/E | — |
| Review `WAITING_ADMIN` | — | — | R own context | E | R finance context | R/E | Q |
| Direct assign Driver | — | — | — | E | — | E | Q |
| Offer / broadcast Driver | — | — | — | E | — | E | Q/E rule |
| Accept own offer | — | E | — | — | — | — | — |
| Reassign Driver | — | — | — | Q/E policy | — | A/E escalation | Q |
| Cancel own eligible order | Q/E | Q/E | Q context | Q/E policy | R | A/E escalation | Q |
| Cancel other order | — | — | Q incident | Q/E policy | R | A/E | Q |
| Override ongkir | — | — | — | Q | R | A/E | Q |
| Complete order | — | E assigned | R own context | E authorized exception | R | E authorized exception | Q only |
| Create incident | Q support | Q own | Q own | E | Q finance incident | E | Q/E low-risk |

### 6.3 Finance

| Action | Customer | Driver | Merchant | Ops Admin | Finance Admin | Owner | AI |
|---|---:|---:|---:|---:|---:|---:|---:|
| View own payment history | R | R own context | R own context | R operational | R | R | Q through tool |
| Update payment status | Q own issue | Q own issue | Q own order context | Q operational | E | A/E policy | Q |
| Correct Driver deposit | — | Q own dispute | — | Q context | E | A/E escalation | Q |
| Create settlement draft | — | — | Q own summary | — | Q/E | A/E oversight | Q |
| Reconciliation match | — | — | — | — | E policy | A/E escalation | Q/E rule |
| Post settlement | — | — | Q own history | — | Q/E policy | A/E escalation | Q only |
| Request refund | Q own | Q own related | Q own related | Q context | Q | Q | Q |
| Approve refund | — | — | — | — | A policy | A escalation | — |
| Execute refund money movement | — | — | — | — | E after approval | E authorized | — |
| Finance correction | — | — | — | — | Q | A/E escalation | Q |
| Finance report | — | — | R summary | R operational | E | E | Q/E read |

### 6.4 Master, governance, and access

| Action | Ops Admin | Finance Admin | Driver | Merchant | Customer | Owner | AI |
|---|---:|---:|---:|---:|---:|---:|---:|
| Change master ongkir | — | — | — | — | — | A/E | Q |
| Change master service | R | R | — | — | — | A/E | Q |
| Change reward policy | R | R | — | — | — | A/E | Q |
| Change commission policy | — | R | — | — | — | A/E | Q |
| Assign role | — | — | — | — | — | A/E | Q only |
| Change permission | — | — | — | — | — | A/E | Q only |
| Change AI settings | — | — | — | — | — | A/E | Q only |
| Revoke session other user | — | — | — | — | — | A/E | Q only |
| Permanent ban | Q | Q incident | Q own issue | Q own staff issue | Q own support | A/E | Q only |
| Temporary restriction | Q | Q finance risk | Q own issue | Q own staff issue | Q own support | A/E | Q/E approved rule |

### 6.5 AI action requests

| AI action class | AI | Requester role | Required approver | Execute |
|---|---:|---|---|---|
| Read tool | E tool | Actor context | None beyond RBAC | Tool service |
| Draft order / cart | E draft | Customer / Admin / Driver | Human confirmation for official order | API service |
| Reminder / FAQ | E low-risk | Relevant role | Policy | Notification service |
| Incident / escalation | Q/E policy | AI / Ops / relevant actor | Policy or Ops review | Incident service |
| Dispatch proposal | Q | AI / Ops | Ops authority when required | Dispatch service |
| Settlement draft | Q | AI / Finance | Finance review | Finance service |
| Reconciliation match | Q/E rule | AI / Finance | Policy-defined finance check | Finance service |
| Fraud flag | Q/E rule | AI / Ops | Review for restriction | Fraud service |
| Temporary restriction | Q | AI / Fraud / Ops | Owner or designated authority | Restriction service |
| Refund / money movement | Q only | AI / Finance / Customer | Finance / Owner authority | Provider adapter |
| Tariff / commission / reward policy | Q only | AI / Owner | Owner | Master service |
| Role / permission / AI settings | Q only | AI / Owner | Owner | Governance service |
| Permanent ban | Q only | AI / Fraud / Ops | Owner / designated authority | Restriction service |

---

## 7. Action-Specific Rules

### 7.1 Customer order

Customer final submit tidak membutuhkan administrative approval bila:

- checkout summary lengkap;
- service, Merchant, product, address, payment, reward / promo, note, estimate, dan total tervalidasi;
- Customer context sah;
- idempotency valid;
- order masuk `WAITING_ADMIN`;
- audit dibuat.

Jika order dibuat dari draft WhatsApp atau AI cart, human / Customer confirmation tetap wajib sesuai entry mode. AI tidak boleh mengubah draft menjadi official order tanpa confirmation.

### 7.2 Cancellation

Cancellation memerlukan:

- actor yang eligible pada current state;
- structured cancellation reason;
- fee calculation bila berlaku;
- fee warning sebelum Customer confirmation;
- audit dan event;
- approval bila cancel berada di luar authority actor atau memiliki high impact.

Reason `Lokasi tidak ditemukan` mengenakan 100% order ongkir. AI tidak boleh menghapus atau menyamarkan fee warning.

### 7.3 Driver assignment

- Admin dapat direct assign sesuai operational scope.
- Admin dapat request Driver confirmation.
- Admin dapat offer atau broadcast ke eligible Driver.
- Offer timeout adalah 60 detik.
- Hybrid FIFO + distance + Driver status tetap menjadi dispatch rule.
- Accept harus atomic dan idempotent.
- Dua Driver tidak boleh memenangkan order yang sama.
- Tidak ada system maximum untuk active order per Driver.

Assignment override atau reassignment setelah progress berjalan dapat naik menjadi `HIGH` dan memerlukan review sesuai policy.

### 7.4 Ongkir, commission, reward, and master

Perubahan global master selalu `CRITICAL` dan memerlukan Owner authority. Perubahan ongkir pada satu order oleh Admin Operasional tetap diaudit dan dapat memerlukan approval berdasarkan impact, evidence, dan policy.

AI hanya boleh membuat proposal. Tidak ada AI direct mutation terhadap tariff, commission, reward policy, atau master data.

### 7.5 Settlement and reconciliation

Settlement memiliki tahap terpisah:

```text
Draft
  ↓
Review evidence
  ↓
Match / reconcile
  ↓
Approve posting
  ↓
Post settlement
  ↓
Audit and report
```

Reconciliation match tidak otomatis berarti money movement. Settlement draft tidak otomatis berarti posted settlement. Bila evidence mismatch, request berhenti pada review.

### 7.6 Refund and correction

- Customer, Driver, Merchant, Ops, atau AI dapat membuat request sesuai context.
- Finance review evidence dan original payment state.
- Refund money movement harus melalui provider adapter.
- Finance Admin dapat approve sesuai approved rule; escalation ke Owner berlaku bila risk, conflict, atau policy membutuhkan.
- Correction tidak boleh menghapus transaksi; reversal financial memakai `VOID` dengan audit.
- Requester tidak boleh self-approve.

### 7.7 Role, permission, and AI settings

Perubahan role, permission, atau AI setting adalah `CRITICAL`:

- requester harus Owner / authorized governance actor;
- approver harus Owner atau authority yang explicitly disetujui;
- effective version harus disimpan;
- existing sessions dan pending action harus direvalidasi;
- audit before / after wajib;
- AI tidak boleh mengeksekusi tanpa human approval.

---

## 8. Approval Request Lifecycle

### 8.1 States

```text
PROPOSED
  ↓ schema + risk + authority validation
PENDING_APPROVAL
  ├── APPROVED → REVALIDATING → EXECUTING → EXECUTED
  ├── REJECTED
  ├── EXPIRED
  ├── CANCELLED
  └── INVALIDATED
```

### 8.2 Request payload minimum

```json
{
  "action_request_id": "uuid",
  "action_key": "finance.refund.execute",
  "risk_level": "HIGH",
  "requester": {
    "actor_type": "USER|AI|SYSTEM",
    "actor_id": "uuid",
    "role": "FINANCE_ADMIN"
  },
  "target": {
    "type": "refund",
    "id": "uuid"
  },
  "scope": {
    "type": "FINANCE_GLOBAL",
    "id": "uuid"
  },
  "proposed_changes": {},
  "current_state_snapshot": {},
  "evidence_refs": [],
  "required_approver_role": "FINANCE_ADMIN",
  "policy_version": "v1.0",
  "idempotency_key": "...",
  "correlation_id": "uuid",
  "expires_at": "2026-09-19T01:00:00Z"
}
```

### 8.3 Approval decision payload

```json
{
  "decision": "APPROVE|REJECT",
  "reason": "structured reason",
  "evidence_refs": [],
  "verification_level": "ELEVATED",
  "idempotency_key": "..."
}
```

Reject harus memiliki reason. Approve harus memiliki evidence atau reference yang memenuhi policy action.

### 8.4 Revalidation before execute

Sebelum execute service memeriksa ulang:

1. Request masih `PENDING_APPROVAL`.
2. Approver masih memiliki role, permission, scope, dan verification.
3. Approver bukan requester atau conflict actor.
4. Target masih ada dan ownership tidak berubah.
5. Current state cocok dengan approved snapshot atau policy mengizinkan delta.
6. Requested changes belum executed.
7. Evidence belum expired atau revoked.
8. Idempotency key belum digunakan untuk hasil berbeda.
9. Audit, event, dan provider adapter tersedia.

Kegagalan revalidation mengubah request menjadi `INVALIDATED` atau error domain yang sesuai, bukan silent retry.

---

## 9. Escalation and Exception

### 9.1 Escalation triggers

Escalation wajib bila:

- risk level tidak dapat ditentukan;
- policy version berbeda antara request dan current config;
- evidence kurang atau bertentangan;
- requester dan approver conflict;
- target state berubah;
- scope tidak jelas;
- action berpotensi money movement;
- action mengubah global policy;
- security signal atau prompt injection terdeteksi;
- provider gagal setelah state internal berubah;
- approval threshold numeric belum tersedia untuk impact tersebut.

### 9.2 Escalation payload

```json
{
  "escalation_type": "POLICY_CONFLICT|MISSING_EVIDENCE|RISK_REVIEW|STATE_CONFLICT|SECURITY_REVIEW|PROVIDER_FAILURE",
  "priority": "LOW|MEDIUM|HIGH|CRITICAL",
  "target": { "type": "order", "id": "uuid" },
  "blocked_action": "...",
  "summary": "...",
  "evidence_refs": [],
  "required_role": "OWNER",
  "recommended_next_step": "...",
  "correlation_id": "uuid"
}
```

### 9.3 Emergency access

Emergency access tidak aktif secara implisit. Jika nanti Owner menyetujui emergency policy, setiap emergency action wajib memiliki:

- actor dan elevated verification;
- reason wajib;
- scope dan target terbatas;
- expiry;
- post-action review;
- audit dan notification;
- prohibition terhadap secret export;
- no reuse sebagai normal permission.

### 9.4 Provider failure

Jika provider external gagal:

- jangan mengklaim money movement sukses;
- simpan provider correlation reference;
- tandai state internal sebagai pending / failed sesuai API contract;
- hindari duplicate retry dengan idempotency;
- buat escalation jika ada kemungkinan partial execution;
- lakukan reconciliation sebelum compensation.

---

## 10. Audit and Notification Contract

### 10.1 Approval audit minimum

Record minimal:

- `action_request_id`;
- action key dan risk level;
- target dan scope;
- requester actor, role, dan source;
- approver actor, role, dan source;
- decision dan reason;
- before / after;
- evidence refs;
- policy version;
- permission version;
- idempotency key;
- correlation id;
- execution result / error;
- occurred at.

### 10.2 Notifications

Notification untuk approval / rejection / escalation dapat menggunakan in-app, WhatsApp, atau push / PWA sesuai channel policy. Notification tidak boleh membawa secret atau full sensitive data.

Minimal notification:

- request id atau safe reference;
- target summary yang sudah redacted;
- action dan risk level;
- status;
- required next action;
- expiry atau escalation indicator.

### 10.3 Domain events

Event hanya emit setelah state transition valid. Event approval minimum membedakan:

- `ACTION_REQUEST_CREATED`;
- `ACTION_REQUEST_APPROVED`;
- `ACTION_REQUEST_REJECTED`;
- `ACTION_REQUEST_INVALIDATED`;
- `ACTION_EXECUTION_STARTED`;
- `ACTION_EXECUTED`;
- `ACTION_EXECUTION_FAILED`;
- `ACTION_ESCALATED`.

Event memiliki `event_id`, aggregate, actor, source, correlation id, payload version, dan redacted payload.

---

## 11. API and Service Enforcement

### 11.1 Official endpoints

```http
POST /api/v1/ai/action-requests
GET  /api/v1/ai/action-requests/:request_id
POST /api/v1/ai/action-requests/:request_id/approve
POST /api/v1/ai/action-requests/:request_id/reject
```

Domain-specific endpoints menggunakan approval service yang sama untuk refund, finance correction, master update, role / permission change, AI setting, dan restriction.

### 11.2 Enforcement order

```text
Authenticate
  ↓
Resolve role + scope + permission version
  ↓
Resolve target + ownership
  ↓
Classify risk
  ↓
Validate state + evidence + idempotency
  ↓
Validate requester / approver separation
  ↓
Create action request or execute policy-approved action
  ↓
Revalidate before commit
  ↓
Write audit + event
  ↓
Notify authorized actor
```

### 11.3 Error mapping

| Kondisi | Error |
|---|---|
| Actor belum authenticated | `401 AUTH_REQUIRED` |
| Permission / scope tidak cukup | `403 FORBIDDEN` |
| Verification kurang | `403 VERIFICATION_REQUIRED` |
| Requester menjadi approver | `409 APPROVAL_CONFLICT` |
| Approval belum ada | `409 APPROVAL_REQUIRED` |
| Request expired atau sudah dipakai | `409 ACTION_REQUEST_CONFLICT` |
| State berubah | `409 STATE_CONFLICT` |
| Evidence tidak cukup | `422 EVIDENCE_REQUIRED` |
| Policy bertentangan | `422 POLICY_CONFLICT` |
| Provider partial / unavailable | `502 PROVIDER_FAILURE` atau domain error |

Error response tidak boleh membocorkan secret atau resource di luar scope.

---

## 12. Testing and Verification Contract

### 12.1 Matrix tests

Wajib ada test untuk:

- setiap role yang boleh request, approve, dan execute;
- self-approval ditolak;
- conflict-of-interest ditolak;
- scope mismatch ditolak;
- revoked role / session ditolak;
- current state berubah sebelum execute;
- evidence expired atau revoked;
- duplicate approve dan duplicate execute;
- numeric threshold tidak di-infer dari nominal tanpa policy;
- high-impact action AI berhenti di `PENDING_APPROVAL`;
- Customer submit flow tetap berbeda dari AI draft;
- finance provider failure tidak diklaim sukses.

### 12.2 Domain tests

- Cancellation reason `Lokasi tidak ditemukan` menghitung 100% ongkir dan menampilkan warning sebelum confirmation.
- Offer Driver timeout 60 detik.
- Driver accept atomic dengan transaction locking.
- Admin Operational tidak mendapat full internal finance detail.
- Finance Admin tidak dapat mengubah Owner-only settings.
- Merchant hanya dapat menyetujui atau mengubah resource Merchant bila policy memang mengizinkan.
- Customer tidak melihat Driver phone atau live map.
- Refund dan correction memiliki approval serta `VOID` / audit flow.
- Role, permission, master, dan AI settings memerlukan Owner authority.

### 12.3 Evidence before completion

Laporan implementasi approval wajib mencantumkan:

- test command dan result;
- action matrix yang dijalankan;
- positive dan negative authorization case;
- audit / event evidence;
- notification evidence bila berlaku;
- changed files;
- known limitations;
- policy decision yang masih membutuhkan Owner.

---

## 13. Implementation Checklist

- [x] Authority role dan approval eligibility ditetapkan.
- [x] Default deny, no self-approval, dan separation of duties ditetapkan.
- [x] Risk level `LOW`, `MEDIUM`, `HIGH`, dan `CRITICAL` ditetapkan.
- [x] Numeric threshold tidak diinvent tanpa Owner decision.
- [x] Order, dispatch, cancellation, ongkir, dan Driver approval matrix tersedia.
- [x] Settlement, reconciliation, refund, dan correction matrix tersedia.
- [x] Master, role, permission, AI settings, dan restriction matrix tersedia.
- [x] AI action request dan human approval boundary tersedia.
- [x] Revalidation, idempotency, evidence, state conflict, dan provider failure tersedia.
- [x] Escalation dan emergency access boundary tersedia.
- [x] Audit, notification, event, testing, dan completion evidence tersedia.

---

## 14. Final Status

```text
APPROVAL_MATRIX.md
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

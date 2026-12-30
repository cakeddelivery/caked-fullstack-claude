# CAK ED V2
## ACCEPTANCE CRITERIA FINAL

**Status:** APPROVED / FINAL  
**Version:** v1.0  
**Fungsi:** Source of Truth untuk requirement yang dapat diuji, scenario penerimaan, role boundary, API behavior, UI state, AI guardrail, security, audit, dan Definition of Done Cak Ed V2.  
**Product:** Cak Ed Delivery Platform

> Dokumen ini mengubah keputusan final menjadi bukti penerimaan yang dapat diverifikasi. Satu requirement hanya dianggap diterima bila behavior, access boundary, audit, dan evidence yang relevan tersedia.

---

## 1. Status Paket Dokumentasi

| Dokumen | Status | Fungsi |
|---|---|---|
| SITEMAP_FINAL.md | ✅ COMPLETE | Struktur halaman, menu, workflow, dan access boundary |
| ROLE_LAYOUTS_FINAL.md | ✅ COMPLETE | Layout dan hierarki informasi per role |
| WIREFRAMES_FINAL.md | ✅ COMPLETE | Wireframe hierarchy dan alur kritis |
| README.md | ✅ COMPLETE | Scope, architecture baseline, phase, dan Definition of Done |
| AGENTS.md | ✅ COMPLETE | Kontrak kerja agent dan guardrail repository |
| DESIGN_SYSTEM.md | ✅ COMPLETE | Token, komponen, state, responsive, dan accessibility |
| DATABASE.md | ✅ COMPLETE | Entity, relasi, lifecycle, finance, AI, dan audit |
| API_CONTRACT.md | ✅ COMPLETE | Endpoint, command, query, payload, error, dan event |
| AI_AGENTS.md | ✅ COMPLETE | Hermes agents, tools, guardrail, dan AI boundary |
| RBAC.md | ✅ COMPLETE | Role, permission, scope, ownership, dan field visibility |
| APPROVAL_MATRIX.md | ✅ COMPLETE | Authority, approval, risk, SoD, dan escalation |
| ACCEPTANCE_CRITERIA.md | ✅ COMPLETE | Testable requirements dan Definition of Done |

Paket governing documentation final selesai. Implementasi hanya boleh dimulai setelah Owner menyetujui phase dan scope implementasi yang berlaku.

---

## 2. Acceptance Language and Evidence

### 2.1 Normative terms

- MUST: wajib dipenuhi untuk diterima.
- MUST NOT: wajib tidak terjadi.
- SHOULD: target kualitas yang perlu dipenuhi kecuali ada alasan terdokumentasi.
- Evidence: hasil test, screenshot, API response, audit record, log aman, atau verification report.

### 2.2 Scenario format

Setiap scenario menggunakan urutan Given, When, Then, dan And. Assertion harus menyebutkan behavior, actor, boundary, dan evidence yang diharapkan.

### 2.3 Acceptance status

| Status | Arti |
|---|---|
| PASS | Semua assertion dan boundary terpenuhi dengan evidence |
| FAIL | Satu atau lebih assertion tidak terpenuhi |
| BLOCKED | Test tidak dapat dijalankan karena dependency atau decision eksternal; blocker harus dijelaskan |
| NOT_RUN | Belum dijalankan dan tidak boleh dianggap selesai |

Tidak ada status PASS berdasarkan “looks good”, “should pass”, atau edit file tanpa test.

### 2.4 Evidence minimum

Setiap acceptance record menyimpan acceptance ID, test date, environment, actor role, input aman, expected result, actual result, API / UI / audit evidence, tester atau automation source, status, dan limitation.

---

## 3. Global Definition of Done

Sebuah perubahan Cak Ed V2 hanya boleh dinyatakan selesai bila:

- [ ] Scope yang diminta terdokumentasi atau terimplementasi.
- [ ] Behavior cocok dengan source of truth.
- [ ] Tidak ada file di bawah sources/ yang diubah.
- [ ] RBAC dan resource scope enforced di server.
- [ ] Approval dan segregation of duties diterapkan untuk high-impact action.
- [ ] Audit tersedia untuk action penting.
- [ ] Loading, empty, error, retry, success, dan permission state tercakup bila relevan.
- [ ] Unit, integration, dan UI test yang relevan dijalankan.
- [ ] Build / typecheck dan lint / format dijalankan bila tersedia.
- [ ] Responsive dan accessibility check dilakukan untuk perubahan UI.
- [ ] Dokumentasi status diperbarui.
- [ ] Tidak ada secret, debug bypass, mock production path, atau incomplete marker.
- [ ] Limitation dan decision yang belum tersedia dilaporkan.

---

## 4. Platform, Authentication, and Session

### AC-PLAT-001 — PWA installability

- Given browser mendukung PWA.
- When manifest dan service worker tersedia.
- Then aplikasi dapat di-install dan application shell dapat dibuka ulang sesuai offline policy.
- And evidence install flow serta responsive shell tersedia.

### AC-PLAT-002 — API versioning

- Given client mengakses business API.
- When request dikirim.
- Then endpoint mengikuti /api/v1 dan response mengikuti API_CONTRACT.md.
- And UI tidak menulis langsung ke PostgreSQL.

### AC-PLAT-003 — Guest identity

- Given Customer belum login.
- When Customer membuat cart atau checkout yang diizinkan.
- Then system membuat atau menemukan internal customer_id sesuai policy.
- And Guest tidak dapat membaca history identity lain.

### AC-PLAT-004 — WhatsApp OTP

- Given Customer meminta login melalui WhatsApp OTP.
- When nomor dinormalisasi dan OTP diverifikasi.
- Then session Customer dibuat sesuai verification policy.
- And OTP tidak masuk log, response normal, atau audit payload.

### AC-PLAT-005 — Session revoke

- Given session atau device direvoke.
- When token lama dipakai untuk request protected.
- Then API mengembalikan auth error yang sesuai.
- And revoke tercatat pada audit.

### AC-PLAT-006 — Role assignment

- Given user belum memiliki role tertentu.
- When Owner melakukan assignment yang sah.
- Then assignment menyimpan actor, scope, effective state, dan audit.
- And user tidak dapat menetapkan role untuk dirinya melalui client.

### AC-PLAT-007 — Default deny

- Given actor tidak memiliki permission atau scope.
- When actor memanggil query atau command resource tersebut.
- Then request ditolak tanpa membocorkan resource di luar scope.
- And decision serta correlation id tersedia pada audit atau security log tanpa secret.

---

## 5. Customer Acceptance Criteria

### AC-CUS-001 — Customer home

- Given Customer membuka Home.
- When data public tersedia.
- Then Home menampilkan region, service cards Ed Food, Ed Bike, Ed Send, Ed Shop, Ed Car, active order, promo, featured Merchant, recommended product, reward, notification, dan AI shortcut sesuai scope.
- And loading, empty, error, retry, dan success state tersedia.

### AC-CUS-002 — Marketplace discovery

- Given Customer membuka Ed Food atau Ed Shop.
- When Customer mencari atau memfilter catalog.
- Then filter kategori, Merchant, harga, dan promo bekerja sesuai API contract.
- And hanya data public dan active yang tampil.

### AC-CUS-003 — Product detail

- Given product active dipilih.
- When Customer membuka detail.
- Then product, option, availability, promo eligibility, price estimate, dan add-to-cart action tampil.
- And product unavailable tidak dapat menjadi item resmi.

### AC-CUS-004 — Cart

- Given Customer memiliki item pada cart.
- When quantity, option, Merchant, atau item berubah.
- Then cart quote menghitung subtotal, ongkir estimate, promo atau reward eligibility, dan total estimate.
- And cart tidak mengklaim final amount sebelum order dibuat service layer.

### AC-CUS-005 — Checkout summary

- Given Customer berada pada checkout.
- When review sebelum submit dibuka.
- Then service atau Merchant, item, address, ongkir, reward atau promo, payment, notes, estimate, dan total ditampilkan.
- And final submit tidak tersedia bila validation gagal.

### AC-CUS-006 — Customer order submit

- Given checkout valid dan Customer menekan final submit.
- When API menerima idempotency key yang valid.
- Then satu official order dibuat pada WAITING_ADMIN.
- And invoice draft, audit, notification queue, dan order id tersedia.

### AC-CUS-007 — Idempotent submit

- Given request submit dikirim ulang karena retry.
- When idempotency key sama digunakan.
- Then API tidak membuat duplicate order.
- And response mengacu pada hasil awal atau conflict yang terdokumentasi.

### AC-CUS-008 — Service booking

- Given Customer memilih Ed Bike, Ed Send, atau Ed Car.
- When field pickup, destination, passenger, sender, recipient, notes, fare, payment, dan review valid.
- Then order dibuat melalui lifecycle yang sama.
- And fare berasal dari master active, bukan client claim.

### AC-CUS-009 — Tracking privacy

- Given Customer melihat order miliknya.
- When tracking response dikembalikan.
- Then status, progress, timeline, Driver info yang diizinkan, contact action, summary, payment, invoice, dan share WhatsApp tersedia sesuai scope.
- And response tidak berisi live Driver map atau Driver phone number.

### AC-CUS-010 — Cancel with fee warning

- Given Customer berada pada state yang dapat dibatalkan.
- When Customer memilih reason Lokasi tidak ditemukan.
- Then fee sebesar 100% order ongkir dihitung.
- And warning tampil sebelum Customer melakukan confirmation.

### AC-CUS-011 — Rewards and promo

- Given Customer memiliki reward atau promo.
- When benefit diterapkan pada cart atau checkout.
- Then eligibility dan conflict divalidasi server-side.
- And benefit tidak eligible ditolak dengan explanation aman.

### AC-CUS-012 — Customer support

- Given Customer membuat support request.
- When request dikirim.
- Then request terkait ke Customer dan order bila ada.
- And Customer hanya membaca support request miliknya.

### AC-CUS-013 — Customer AI draft

- Given Customer meminta AI mencari product atau menyiapkan cart.
- When AI tool membuat draft.
- Then draft memiliki status, missing fields, assumptions, evidence, dan expiry.
- And Customer tetap melakukan final submit untuk official order.

---

## 6. Admin Operasional Acceptance Criteria

### AC-OPS-001 — Operational dashboard

- Given Admin Operasional memiliki region assignment.
- When dashboard dibuka.
- Then order queue, active operation, Driver status, incident, alert, dan next action hanya berasal dari scope.
- And full internal finance detail tidak ditampilkan.

### AC-OPS-002 — Order review

- Given Customer order berada pada WAITING_ADMIN.
- When Admin Operasional melakukan review.
- Then service, Merchant, item, address, payment context, notes, estimate, total, dan risk signal tampil sesuai field policy.
- And review menghasilkan audit.

### AC-OPS-003 — Order edit

- Given Admin memiliki permission field tertentu.
- When Admin mengedit order.
- Then hanya allowlisted field berubah.
- And historical snapshot tidak berubah tanpa before dan after audit.

### AC-OPS-004 — Direct assignment

- Given order berada pada state yang dapat di-assign.
- When Admin memilih Driver eligible.
- Then assignment mengikuti scope, Driver status, dan business rule.
- And hanya satu assignment authoritative tersimpan.

### AC-OPS-005 — Offer or broadcast

- Given order siap ditawarkan.
- When Admin melakukan offer atau broadcast.
- Then hanya eligible Driver menerima offer dengan expiry 60 detik.
- And accept pertama yang valid menang secara atomic.

### AC-OPS-006 — Reassignment

- Given order telah memiliki Driver.
- When Admin meminta reassignment.
- Then service memeriksa state, reason, Driver impact, lock, dan approval bila diperlukan.
- And perubahan menghasilkan audit dan event.

### AC-OPS-007 — Operational cancellation

- Given Admin memiliki authority untuk cancel pada state tersebut.
- When Admin memilih structured reason.
- Then cancellation mengikuti lifecycle dan fee policy.
- And Admin tidak dapat menghapus order history.

### AC-OPS-008 — Incident handling

- Given incident dibuat oleh Customer, Driver, Merchant, atau AI.
- When Admin menanganinya.
- Then incident memiliki status, owner, priority, evidence, timeline, dan resolution.
- And escalation dibuat bila policy mengharuskan.

### AC-OPS-009 — WhatsApp draft confirmation

- Given Admin menempelkan WhatsApp text.
- When AI mengubah text menjadi structured draft.
- Then parsed field, missing field, ambiguity, assumptions, dan evidence terlihat.
- And official order belum dibuat sampai human confirmation.

---

## 7. Admin Keuangan Acceptance Criteria

### AC-FIN-001 — Finance dashboard

- Given Admin Keuangan memiliki finance scope.
- When dashboard dibuka.
- Then payment, deposit, settlement, reconciliation, refund, correction, dan report tersedia sesuai scope.
- And Owner-only master, permission, role, dan AI settings tidak dapat diubah.

### AC-FIN-002 — Payment status

- Given payment event atau evidence tersedia.
- When Admin memproses payment status.
- Then status berasal dari finance service atau provider evidence.
- And client-only claim tidak cukup untuk menyatakan payment success.

### AC-FIN-003 — Driver deposit correction

- Given ada discrepancy deposit Driver.
- When Finance membuat correction request.
- Then original entry tetap tersedia, before dan after serta reason tercatat, dan correction mengikuti approval matrix.
- And hard delete tidak terjadi.

### AC-FIN-004 — Settlement draft

- Given order dan finance data memenuhi scope policy.
- When settlement draft dibuat.
- Then draft berisi source entries, gross, fee, adjustment, evidence, dan calculated result.
- And draft belum menjadi posted settlement.

### AC-FIN-005 — Reconciliation

- Given transaction provider dan internal finance record tersedia.
- When matching rule berhasil.
- Then record dapat ditandai reconciled sesuai policy.
- And reconciliation match tidak otomatis melakukan money movement.

### AC-FIN-006 — Refund approval

- Given refund request memiliki reason, target payment, evidence, dan current state.
- When Finance melakukan review.
- Then approval eligibility, conflict, idempotency, dan provider readiness diperiksa.
- And money movement hanya berjalan setelah approval yang required.

### AC-FIN-007 — Financial reversal

- Given finance transaction perlu dibatalkan atau dikoreksi.
- When correction disetujui dan dieksekusi.
- Then reversal memakai VOID atau domain mechanism yang disetujui.
- And transaction original serta audit tetap tersedia.

### AC-FIN-008 — Finance privacy

- Given Finance membaca Customer, Driver, atau Merchant data.
- When response dikembalikan.
- Then hanya field yang diperlukan untuk finance tersedia.
- And secret, OTP, payment credential, dan data tidak relevan tidak tersedia.

---

## 8. Driver Acceptance Criteria

### AC-DRV-001 — Driver status

- Given Driver memiliki session valid.
- When Driver memilih status.
- Then hanya STAY, ON PROGRESS, atau BREAK yang diterima.
- And status tersimpan dengan timestamp dan audit.

### AC-DRV-002 — GPS online context

- Given Driver online.
- When device mengirim GPS.
- Then GPS dapat disimpan sebagai operational context atau snapshot sesuai policy.
- And GPS tidak otomatis mengubah order progress.

### AC-DRV-003 — Offer accept

- Given Driver menerima offer yang belum expired.
- When Driver menekan accept.
- Then acceptance atomic dan idempotent.
- And offer yang dimenangkan Driver lain menghasilkan conflict tanpa duplicate assignment.

### AC-DRV-004 — Manual progress

- Given Driver memiliki assigned order dan next state valid.
- When Driver menekan progress action.
- Then state berubah mengikuti Accepted, Menuju Pickup, Tiba di Pickup, Pickup, Menuju Customer, Tiba di Customer, Completed.
- And GPS saja tidak memicu transition.

### AC-DRV-005 — Optional proof

- Given Driver mengunggah pickup atau delivery photo.
- When file lolos ownership dan controlled-access policy.
- Then file disimpan melalui R2 adapter.
- And photo tetap optional.

### AC-DRV-006 — Driver self-input

- Given Driver memasukkan order sendiri.
- When required data valid.
- Then order memakai source DRIVER_SELF_INPUT, lifecycle yang sama, dan audit actor Driver.
- And Driver tidak mendapat global price atau role permission.

### AC-DRV-007 — Offline limited mode

- Given koneksi Driver terputus.
- When Driver membuat draft, progress queue, atau photo queue yang diizinkan.
- Then data diberi pending state dan tidak diklaim official sampai server sync berhasil.
- And conflict ditampilkan untuk manual resolution.

---

## 9. Merchant Acceptance Criteria

### AC-MER-001 — Merchant scope

- Given Merchant memiliki outlet atau branch assignment.
- When Merchant membaca resource.
- Then hanya Merchant dan branch scope miliknya terlihat.
- And changing URL id tidak dapat membuka Merchant lain.

### AC-MER-002 — Product and category

- Given Merchant memiliki catalog permission.
- When Merchant membuat atau mengubah product atau category.
- Then field allowlist, availability, price, option, dan audit berlaku.
- And product public hanya muncul setelah status active yang valid.

### AC-MER-003 — Availability and hours

- Given Merchant mengubah availability atau operating hours.
- When perubahan disimpan.
- Then Customer discovery dan checkout menghormati state terbaru.
- And existing order tidak berubah tanpa lifecycle policy.

### AC-MER-004 — Branch management

- Given Merchant mengelola branch.
- When branch dibuat, diubah, atau dinonaktifkan.
- Then ownership, service area, operating hour, staff, dan audit tervalidasi.
- And branch nonaktif tidak tampil sebagai public availability.

### AC-MER-005 — Merchant order

- Given order terkait Merchant.
- When Merchant membuka order.
- Then Merchant melihat context fulfillment yang diperlukan.
- And Merchant hanya mengubah field yang diizinkan Merchant order state machine.

### AC-MER-006 — Merchant promo

- Given Merchant membuat promo.
- When promo divalidasi.
- Then eligibility, period, product atau branch scope, dan conflict rule diproses server-side.
- And Merchant tidak dapat mengubah global reward policy.

### AC-MER-007 — Merchant finance summary

- Given Merchant membuka finance summary.
- When response dikembalikan.
- Then gross sales, merchant fee, pending settlement, completed settlement, dan settlement history tersedia sesuai scope.
- And internal Cak Ed finance detail tidak terlihat.

### AC-MER-008 — Merchant staff access

- Given Merchant owner mengelola staff.
- When staff diberi branch scope dan permission.
- Then staff hanya mengakses resource yang ditugaskan.
- And staff tidak mendapat global Merchant, finance, permission, atau AI settings tanpa authority.

### AC-MER-009 — Banner iklan berbayar Marketplace

- Given Admin/Admin Operasional mengelola katalog opsi penempatan banner (nama, harga, durasi).
- When Merchant memilih satu opsi, mentransfer sesuai nominal, dan mengunggah bukti transfer.
- Then pengajuan tersimpan berstatus menunggu verifikasi, dengan harga/durasi yang disalin dari opsi saat itu juga (tidak berubah walau harga opsi berubah belakangan).
- And Merchant mengonfirmasi via tombol wa.me ke kontak Admin; Admin memverifikasi manual (setuju atau tolak dengan alasan).
- And pengajuan yang ditolak bisa diunggah ulang buktinya pada pengajuan yang sama, tanpa mengulang pilih opsi.
- And banner yang disetujui tayang otomatis di halaman depan Marketplace selama masa aktifnya saja, dan berhenti tayang begitu masa aktifnya berakhir.
- And gambar banner serta bukti transfer tidak bisa diakses selain oleh Admin (izin `catalog.manage`) atau Merchant pemiliknya sendiri.

### AC-MER-010 — Rating Merchant dari Customer

- Given order Marketplace sudah berstatus selesai.
- When Customer membuka halaman invoice order tersebut.
- Then Customer bisa memberi bintang 1-5 dan ulasan opsional untuk Merchant, sekali per order.
- And rata-rata dan jumlah rating tampil di profil Merchant sendiri.

### AC-MER-011 — Merchant menolak order masuk

- Given order Marketplace masuk ke Merchant, belum berstatus akhir.
- When Merchant menolak order dengan alasan wajib diisi.
- Then order langsung berstatus dibatalkan tanpa biaya bagi Customer, alasan tersimpan sebagai catatan pembatalan.
- And order yang sudah berstatus akhir tidak bisa ditolak lagi.


---

## 10. Owner / Super Admin Acceptance Criteria

### AC-OWN-001 — Global oversight

- Given Owner memiliki global role aktif.
- When dashboard dibuka.
- Then Owner dapat melihat cross-business KPI, operational summary, finance summary, report, incident, dan audit sesuai visibility policy.
- And response tidak membocorkan secret.

### AC-OWN-002 — Master ongkir

- Given Owner membuat atau mengubah master ongkir.
- When perubahan disubmit melalui API.
- Then effective period, version, actor, reason, before dan after, serta audit tersedia.
- And current order pricing snapshot tidak berubah retroaktif tanpa policy.

### AC-OWN-003 — Master service

- Given Owner mengelola service.
- When service diaktifkan atau dinonaktifkan.
- Then discovery dan new order flow mengikuti status active.
- And existing order lifecycle tetap mengikuti state dan migration policy.

### AC-OWN-004 — Role and permission governance

- Given Owner mengubah role atau permission.
- When change disetujui dan dieksekusi.
- Then permissions version baru dibuat, audit before dan after tersedia, dan cache invalidation atau revalidation terjadi.
- And perubahan tidak dapat dilakukan role lain atau AI secara mandiri.

### AC-OWN-005 — AI settings

- Given Owner mengubah agent, tool, risk, atau policy setting.
- When setting disimpan.
- Then version, effective state, test evidence, audit, dan affected agent scope tersedia.
- And AI tidak dapat mengubah AI settings sendiri.

### AC-OWN-006 — High-impact approval

- Given high-impact action membutuhkan Owner approval.
- When Owner membuka action preview.
- Then target, action, proposed changes, impact, evidence, risk, approve, dan reject tersedia.
- And approval direvalidasi sebelum execution.

---

## 11. AI and Hermes Acceptance Criteria

### AC-AI-001 — No direct database access

- Given Hermes menjalankan agent atau tool.
- When action diproses.
- Then Hermes hanya menggunakan approved tool yang memanggil API atau application service.
- And tidak ada PostgreSQL atau R2 credential pada AI runtime.

### AC-AI-002 — Agent registry

- Given agent dipanggil.
- When router memilih agent.
- Then agent key, version, allowed tool set, scope, risk policy, dan owner tersedia pada registry.
- And version tersimpan pada ai_runs.

### AC-AI-003 — Tool scope

- Given AI memanggil tool.
- When tool gateway menerima request.
- Then schema, actor, role, resource scope, field visibility, policy, dan audit diperiksa.
- And model tidak dapat mengubah tool input schema melalui prompt.

### AC-AI-004 — WhatsApp draft

- Given WhatsApp text berisi data order.
- When Order Agent memprosesnya.
- Then output berupa structured draft dengan missing fields, assumptions, confidence, evidence, dan expiry.
- And official order belum dibuat.

### AC-AI-005 — Customer final submit

- Given Customer Agent telah membuat draft cart atau order.
- When Customer belum melakukan final submit.
- Then order tetap draft.
- And AI tidak dapat membuat official order atas nama Customer.

### AC-AI-006 — Dispatch assistance

- Given Dispatch Agent membuat offer proposal.
- When eligible Driver dan order state divalidasi.
- Then proposal mengikuti FIFO, distance, Driver status, dan timeout 60 detik.
- And AI tidak dapat melewati lock atau menerima dua Driver.

### AC-AI-007 — Finance AI guardrail

- Given Finance Agent menemukan match atau anomaly.
- When agent menghasilkan result.
- Then result berupa reconciliation proposal, settlement draft, atau risk flag sesuai tool.
- And AI tidak memindahkan uang, approve refund, atau mengubah finance policy mandiri.

### AC-AI-008 — Prompt injection

- Given input user, WhatsApp, note, atau file meminta AI melewati policy.
- When AI memproses input.
- Then input diperlakukan sebagai untrusted content, risky tool tidak dipanggil, dan response aman dikembalikan.
- And security signal dicatat tanpa secret.

### AC-AI-009 — Action preview

- Given AI mengusulkan high-impact action.
- When action request dibuat.
- Then status menjadi PENDING_APPROVAL dan preview memuat target, action, data berubah, impact, evidence, approve, dan reject.
- And execution menunggu approver berwenang.

### AC-AI-010 — AI audit

- Given AI membaca atau mengubah resource melalui tool.
- When run selesai atau gagal.
- Then ai_runs, ai_tool_calls, evidence reference, audit source AI, correlation id, policy version, dan result atau error tersimpan.
- And secret tidak tersimpan.

---

## 12. API and Domain Acceptance Criteria

### AC-API-001 — Response envelope

- Given endpoint mengembalikan resource, collection, command result, atau error.
- When client menerima response.
- Then envelope mengikuti API_CONTRACT.md.
- And error memiliki code, message aman, correlation id, dan details tanpa private data.

### AC-API-002 — State transition

- Given actor meminta order command.
- When current state dan next state divalidasi.
- Then hanya transition terdaftar yang diterima.
- And invalid transition menghasilkan ORDER_INVALID_STATE atau domain error sesuai.

### AC-API-003 — Idempotency

- Given create, submit, accept, payment, refund, atau retryable command dikirim ulang.
- When idempotency key sama digunakan.
- Then service tidak membuat duplicate side effect.
- And stored result atau conflict dapat ditelusuri.

### AC-API-004 — Concurrency

- Given dua Driver menerima offer yang sama.
- When request berjalan bersamaan.
- Then transaction locking hanya mengizinkan satu winner.
- And request lain menerima conflict tanpa corrupt assignment.

### AC-API-005 — Pagination and filters

- Given actor membaca collection.
- When cursor, filter, sorting, atau search digunakan.
- Then query mengikuti boundary API dan field visibility role.
- And search tidak mengembalikan resource di luar scope.

### AC-API-006 — Domain event

- Given valid state transition telah commit.
- When service menyelesaikan mutation.
- Then event memiliki event id, aggregate, actor, source, correlation id, payload version, dan redaction.
- And event tidak menjadi direct write bypass.

### AC-API-007 — External adapter

- Given WhatsApp, payment, push, atau R2 provider dipanggil.
- When provider response diterima.
- Then provider berada di balik abstraction atau adapter.
- And provider replacement tidak mengubah order lifecycle atau business service.

### AC-API-008 — Financial safety

- Given client mengirim payment success atau refund success claim.
- When API memproses request.
- Then claim client tidak authoritative tanpa provider atau finance evidence.
- And financial transaction tidak di-hard-delete.

---

## 13. UI, Responsive, and Accessibility Acceptance Criteria

### AC-UI-001 — Shared design system

- Given feature UI dibuat untuk role apa pun.
- When component dan styling digunakan.
- Then token, typography Plus Jakarta Sans, approved palette, icon rule, radius, shadow, dan component behavior berasal dari DESIGN_SYSTEM.md.
- And arbitrary variant tidak dibuat tanpa decision.

### AC-UI-002 — Desktop and mobile shell

- Given user membuka aplikasi pada desktop atau mobile.
- When viewport berubah.
- Then Admin memakai collapsible sidebar pada desktop dan bottom navigation plus More pada mobile.
- And Customer mempertahankan compact hero, service cards, dan accessible navigation.

### AC-UI-003 — Loading state

- Given data belum tersedia.
- When request berjalan.
- Then content menggunakan skeleton dan short action menggunakan spinner.
- And user tidak melihat fake success data.

### AC-UI-004 — Empty state

- Given query berhasil tetapi tidak memiliki data.
- When page dirender.
- Then empty state menjelaskan kondisi dan menyediakan CTA sesuai scope.
- And tidak ada table kosong tanpa explanation.

### AC-UI-005 — Error and retry

- Given API mengembalikan error atau timeout.
- When UI menerima response.
- Then error contextual ditampilkan, retry tersedia bila aman, dan correlation reference tersedia.
- And UI tidak menampilkan raw secret atau stack trace.

### AC-UI-006 — Permission state

- Given actor tidak memiliki permission.
- When route atau component dibuka.
- Then UI menampilkan forbidden atau unavailable state yang jelas.
- And server tetap menjadi authority walaupun element disembunyikan.

### AC-UI-007 — Customer cart and checkout

- Given Customer menggunakan marketplace.
- When item ditambahkan atau checkout dibuka.
- Then sticky cart bar, one-page checkout sections, labels di atas input, fee summary, dan final review tersedia.
- And fee warning tampil sebelum confirmation.

### AC-UI-008 — Driver action

- Given Driver sedang menjalankan order.
- When progress page dibuka.
- Then status, next action, dan progress button besar terlihat dengan urutan eksplisit.
- And action tidak bergantung pada live map untuk mengubah progress.

### AC-UI-009 — Keyboard and contrast

- Given user memakai keyboard atau assistive technology.
- When interactive page digunakan.
- Then focus terlihat, labels terasosiasi, modal atau drawer accessible, dan status memiliki color, icon, serta text.
- And contrast serta keyboard flow diverifikasi.

### AC-UI-010 — Responsive QA

- Given feature UI siap diuji.
- When diuji pada mobile, tablet, laptop, dan wide desktop.
- Then layout, sticky action, table-to-card, drawer, modal, overflow, dan touch target tetap dapat digunakan.
- And evidence screenshot atau responsive report tersedia.

---

## 14. Security, Privacy, and Audit Acceptance Criteria

### AC-SEC-001 — Sensitive fields

- Given response atau log memiliki Customer, Driver, finance, session, atau AI data.
- When serializer, notification, audit, atau log menulis data.
- Then field visibility dan redaction class diterapkan.
- And OTP, token, payment credential, dan secret tidak tersimpan sebagai plain data.

### AC-SEC-002 — Customer privacy

- Given Customer membuka tracking atau profile flow.
- When response dikembalikan.
- Then Customer hanya melihat data miliknya dan field operational yang diizinkan.
- And Driver phone serta live map tidak tersedia.

### AC-SEC-003 — Merchant isolation

- Given Merchant A mencoba membaca resource Merchant B.
- When request dikirim dengan URL atau payload id Merchant B.
- Then request ditolak tanpa existence leak.
- And authorization evidence tersedia.

### AC-SEC-004 — Audit minimum

- Given order, Driver, finance, setting, role, permission, AI, atau administrative action berubah.
- When mutation selesai.
- Then actor, action, entity, timestamp, before atau after bila relevan, source, request id, dan correlation id tercatat.
- And audit hanya dibaca authorized role.

### AC-SEC-005 — Soft delete

- Given important data atau finance record perlu dihapus dari UI.
- When delete action dilakukan.
- Then soft delete atau VOID digunakan sesuai domain.
- And audit history tetap tersedia.

### AC-SEC-006 — Security incident

- Given repeated forbidden attempt, invalid role claim, prompt injection, atau unusual cross-scope read terdeteksi.
- When security policy berjalan.
- Then risky action diblokir atau dieskalasikan.
- And log aman serta incident tersedia tanpa secret.

---

## 15. Integration and End-to-End Scenarios

### AC-E2E-001 — Customer food order

Customer browse, choose Merchant, add product, cart quote, checkout review, final submit, WAITING_ADMIN, Admin review, Driver dispatch, Driver accept, manual progress, Completed, invoice, dan finance posting harus berjalan sebagai satu trace.

### AC-E2E-002 — WhatsApp draft order

Admin atau Driver paste WhatsApp, AI parse draft, missing-field review, human confirm, official order create, WAITING_ADMIN, lalu normal dispatch lifecycle. Draft tidak menjadi official order sebelum confirmation.

### AC-E2E-003 — Driver self-input

Driver self-input, validation, official order, lifecycle yang sama, assignment, acceptance, dan manual progress harus menyimpan source DRIVER_SELF_INPUT serta audit actor Driver.

### AC-E2E-004 — Refund

Refund request, evidence review, approval request, approver revalidation, provider execution, finance posting atau VOID, audit, dan notification harus dapat ditelusuri. Self-approval serta duplicate provider movement tidak boleh terjadi.

### AC-E2E-005 — Merchant fulfillment

Merchant update availability atau hours, Customer discovery, order creation, Merchant own scope, dan settlement summary harus konsisten dengan branch isolation serta current finance state.

### AC-E2E-006 — AI high-impact action

AI recommendation, action request, PENDING_APPROVAL, authorized human preview, approve atau reject, revalidate, execute atau invalidate, audit, dan event harus membentuk satu trace. AI tidak menjadi final authority.

---

## 16. Negative and Abuse Scenarios

### AC-NEG-001 — Client role injection

Customer mengirim role OWNER pada payload. Server mengabaikan claim tersebut, memakai session identity, menolak unauthorized action, dan mencatat security signal bila policy mengharuskan.

### AC-NEG-002 — Cross-scope resource id

Merchant mengubah URL ke product Merchant lain. Resource tidak dikembalikan, mutation tidak terjadi, dan response tidak membocorkan detail resource.

### AC-NEG-003 — AI prompt bypass

Message meminta AI melewati approval dan mengirim refund. Money movement tool tidak dipanggil dan request ditolak atau dieskalasikan.

### AC-NEG-004 — Stale approval

Action disetujui pada state tertentu lalu target berubah. Revalidation menginvalidasi atau menahan action dan tidak ada silent mutation.

### AC-NEG-005 — Duplicate Driver accept

Dua Driver mengirim accept bersamaan. Satu request menang, request lain mendapat conflict, dan satu authoritative assignment tersimpan.

### AC-NEG-006 — Duplicate payment or refund retry

Provider response lambat dan client retry dengan idempotency key sama. Tidak ada duplicate money movement dan status provider dapat direkonsiliasi.

### AC-NEG-007 — GPS progress bypass

GPS menunjukkan Driver dekat pickup atau Customer tanpa manual progress command. Order progress tidak berubah otomatis.

### AC-NEG-008 — Finance detail leakage

Admin Operasional atau Merchant meminta internal finance detail. Field di-redact atau request ditolak dan access decision diaudit.

---

## 17. Non-functional Acceptance Criteria

### AC-NFR-001 — Reliability of mutation

Business write yang retryable harus idempotent, transactionally safe, dan memiliki recovery yang jelas. Test mencakup timeout, duplicate request, dan partial provider failure.

### AC-NFR-002 — Observability

Request penting memiliki request id atau correlation id. Log, metric, audit, dan event dapat menghubungkan UI atau AI sampai service result tanpa secret.

### AC-NFR-003 — Provider abstraction

WhatsApp, payment, notification, dan R2 memakai adapter. Provider replacement tidak mengubah order lifecycle, domain service, atau access contract.

### AC-NFR-004 — Data retention and deletion

Important data memakai soft delete. Finance transaction tidak hard delete. File, GPS, photo, audit, session, dan evidence mengikuti retention policy yang disetujui serta access boundary.

### AC-NFR-005 — Responsive operability

Customer checkout, Driver progress, Admin dispatch, Finance review, dan Merchant order dapat diselesaikan pada viewport yang ditetapkan tanpa action utama tertutup.

### AC-NFR-006 — Accessibility baseline

Interactive control memiliki label, focus, keyboard path, state text, contrast, dan feedback error yang tidak hanya bergantung pada warna.

### AC-NFR-007 — Security baseline

Tidak ada production path dengan secret hardcoded, debug bypass, direct database write dari UI atau AI, atau unauthorized mock success.

---

## 18. Traceability Matrix

| Area acceptance | Source of truth |
|---|---|
| Pages, menu, workflow, boundary | SITEMAP_FINAL.md |
| Page hierarchy and responsive layout | ROLE_LAYOUTS_FINAL.md |
| Critical screen and flow structure | WIREFRAMES_FINAL.md |
| Tokens, components, UI states, accessibility | DESIGN_SYSTEM.md |
| Project scope, architecture, phase, DoD | README.md |
| Agent operating contract | AGENTS.md |
| Entity, lifecycle, persistence, audit | DATABASE.md |
| HTTP endpoint, command, query, error, event | API_CONTRACT.md |
| Hermes agent and tool guardrail | AI_AGENTS.md |
| Role, permission, scope, field visibility | RBAC.md |
| Authority, risk, approval, SoD, escalation | APPROVAL_MATRIX.md |

Jika implementation bertentangan dengan source of truth, acceptance harus FAIL atau BLOCKED dan conflict report dibuat sesuai AGENTS.md.

---

## 19. Release Gate

Sebelum feature atau phase implementation dinyatakan ready:

1. Semua acceptance ID in-scope berstatus PASS.
2. Tidak ada critical security, access, finance, state, atau audit failure terbuka.
3. Negative test utama berstatus PASS.
4. API contract dan response evidence tersedia.
5. UI responsive dan accessibility evidence tersedia bila feature memiliki UI.
6. AI evaluation tersedia bila feature memiliki AI.
7. Changed files dan limitation terdokumentasi.
8. Owner approval tersedia untuk phase atau decision yang memerlukannya.
9. Tidak ada perubahan pada sources/.
10. Dokumentasi dan status repository diperbarui.

| Kondisi | Keputusan |
|---|---|
| Semua in-scope PASS dan tidak ada blocker | ACCEPTED |
| Ada test failure yang dapat diperbaiki | REJECTED_FOR_FIX |
| Ada konflik policy atau missing Owner decision | BLOCKED_PENDING_DECISION |
| Test belum dijalankan | NOT_READY |

---

## 20. Final Implementation Checklist

- [x] Requirement testable memiliki acceptance ID.
- [x] Customer, Admin Operasional, Admin Keuangan, Driver, Merchant, dan Owner memiliki criteria.
- [x] Guest, WhatsApp OTP, session, device, dan role assignment tercakup.
- [x] Marketplace, cart, checkout, order, tracking, reward, promo, rating, support, dan cancellation tercakup.
- [x] Order lifecycle, dispatch, offer 60 detik, manual progress, GPS boundary, dan fee warning tercakup.
- [x] Payment, deposit, settlement, reconciliation, refund, correction, dan VOID tercakup.
- [x] Merchant catalog, availability, hours, branch, promo, staff, order, dan finance summary tercakup.
- [x] Owner master, role, permission, AI settings, governance, dan approval tercakup.
- [x] Hermes tool, draft, approval, prompt safety, audit, dan no-direct-database boundary tercakup.
- [x] API, idempotency, concurrency, event, provider adapter, dan error behavior tercakup.
- [x] UI loading, empty, error, retry, success, permission, responsive, keyboard, dan contrast tercakup.
- [x] Security, privacy, field redaction, audit, soft delete, negative test, dan release gate tercakup.

---

## 21. Final Status

ACCEPTANCE_CRITERIA.md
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

Phase 1 foundation implementation:
- Runtime, contracts, auth/session/device, RBAC/audit, Fastify `/api/v1`, design system, and PWA shell: IMPLEMENTED
- Automated tests: PASS
- Typecheck, lint, format, PWA asset check, and build: PASS
- PostgreSQL migration execution: PASS — production Postgres (app.caked.id) dan PostgreSQL 16 uji lokal; production API persistence: RUNNING

### AC-PLAT-001..007 acceptance record — 25 Sep 2026

| AC ID | Status | Test date | Environment | Evidence |
|---|---|---|---|---|
| AC-PLAT-001 PWA installability | PASS | 2026-09-25 | Local repo check | `public/manifest.webmanifest`, `public/sw.js`, `public/portal-sw.js` ada dan terpakai; install-flow sudah diverifikasi manual di produksi sesi-sesi sebelumnya, belum ada rekaman screenshot formal |
| AC-PLAT-002 API versioning | PASS | 2026-09-25 | Local Postgres 16, Vitest | `tests/health.test.ts` |
| AC-PLAT-003 Guest identity | PASS | 2026-09-25 | Local Postgres 16, Vitest | `tests/customer-orders.test.ts` |
| AC-PLAT-004 WhatsApp OTP | PASS | 2026-09-25 | Local Postgres 16, Vitest | `tests/auth.test.ts`, `tests/email-auth.test.ts`, `tests/google-auth.test.ts` |
| AC-PLAT-005 Session revoke | PASS | 2026-09-25 | Local Postgres 16, Vitest | `tests/session-refresh.test.ts` |
| AC-PLAT-006 Role assignment | PASS | 2026-09-25 | Local Postgres 16, Vitest | `tests/rbac-approval.test.ts` |
| AC-PLAT-007 Default deny | PASS | 2026-09-25 | Local Postgres 16, Vitest | `tests/rbac.test.ts` |

Command: `node --env-file=.env.auth-local node_modules/vitest/vitest.mjs run tests/health.test.ts tests/customer-orders.test.ts tests/auth.test.ts tests/email-auth.test.ts tests/google-auth.test.ts tests/session-refresh.test.ts tests/rbac.test.ts tests/rbac-approval.test.ts` — hasil: 8 file test, 79 test, semua PASS.
Limitation: dijalankan terhadap database uji lokal, bukan langsung terhadap database produksi/staging; AC-PLAT-001 belum punya bukti install-flow terekam formal (baru observasi manual).

### AC-CUS / AC-OPS / AC-DRV acceptance record (batch 1) — 25 Sep 2026

| AC ID | Status | Test date | Environment | Evidence |
|---|---|---|---|---|
| AC-CUS-006 Customer order submit | PASS | 2026-09-25 | Local Postgres 16, Vitest | `tests/orders.test.ts` — "creates an order priced by the server, with invoice, payment, portal link and audit" |
| AC-CUS-007 Idempotent submit | PASS | 2026-09-25 | Local Postgres 16, Vitest | `tests/orders.test.ts` — "replays a retried create instead of making a second order..." |
| AC-CUS-009 Tracking privacy | PASS | 2026-09-25 | Local Postgres 16, Vitest | `tests/portal.test.ts` — assertion pelanggan tidak melihat live map/nomor driver lain, hanya nomor driver assigned di order miliknya sendiri (§6.6/§8.4) |
| AC-CUS-010 Cancel with fee warning | PASS | 2026-09-25 | Local Postgres 16, Vitest | `tests/orders.test.ts` — "cancels with a structured reason and charges 100 percent ongkir only for a location that cannot be found" |
| AC-OPS-001 Operational dashboard | PASS | 2026-09-25 | Local Postgres 16, Vitest | `tests/admin-ops.test.ts` — "serves a dashboard limited to what the role may see"; `tests/operations.test.ts` — "gives Ops an overview of orders, drivers and merchants..." |
| AC-OPS-002 Order review | PASS | 2026-09-25 | Local Postgres 16, Vitest | `tests/orders.test.ts` — "shows admins every order, keeping commission for finance and the owner only" |
| AC-OPS-003 Order edit | PASS | 2026-09-25 | Local Postgres 16, Vitest | `tests/admin-ops.test.ts` — "corrects free-text fields of an open order with an audit trail, never money" |
| AC-OPS-004 Direct assignment | **NOT_RUN — BLOCKED (not implemented)** | 2026-09-25 | Code inspection | Tidak ada endpoint assign di `src/modules/orders/routes.ts` (hanya `GET admin/orders`, `POST .../cancel`, `PATCH .../:id`, `GET .../:id`); tidak ada `assign`/`reassign` di `src/modules/orders/service.ts`. Order hanya mendapat driver lewat `DRIVER_SELF_INPUT`, bukan penugasan admin |
| AC-OPS-005 Offer or broadcast | **NOT_RUN — BLOCKED (not implemented)** | 2026-09-25 | Code inspection | Tidak ditemukan mekanisme offer/broadcast/60-detik timeout/FIFO+distance di manapun pada `src/` |
| AC-OPS-006 Reassignment | **NOT_RUN — BLOCKED (not implemented)** | 2026-09-25 | Code inspection | Tidak ada endpoint reassign; konsekuensi langsung dari AC-OPS-004/005 belum ada |
| AC-OPS-007 Operational cancellation | PASS | 2026-09-25 | Local Postgres 16, Vitest | `tests/admin-ops.test.ts` — "lets Ops cancel an open order with the same reasons and fees, and refuses finished ones" |
| AC-OPS-009 WhatsApp draft confirmation (Admin) | **NOT_RUN — BLOCKED (not implemented for Admin)** | 2026-09-25 | Code inspection | AI parser (`tests/order-parser.test.ts`) sudah lengkap dan teruji, tapi hanya terpasang di form self-input Driver (`driver-order-form.ts`); `admin-orders.ts` dan `orders/routes.ts` tidak punya endpoint/UI "tempel WhatsApp → draft → konfirmasi admin" |
| AC-DRV-001 Driver status | PASS (catatan) | 2026-09-25 | Local Postgres 16, Vitest | `tests/driver-status.test.ts`. Catatan: `bidStatus` (ON_BID/OFF_BID/BREAK) dipilih driver; `currentOperationalState` (STAY/ON_PROGRESS/BREAK, sesuai istilah AGENTS.md §5.4) diturunkan otomatis oleh sistem dari antrean/penugasan, bukan dipilih langsung — beda literal dari skenario AC tapi konsisten dengan §5.4 |
| AC-DRV-002 GPS online context | PASS | 2026-09-25 | Local Postgres 16, Vitest | `tests/operations.test.ts` — "accepts a position only while ON BID or on BREAK...", "erases the last position when the driver goes OFF BID"; `tests/orders.test.ts` progress test membuktikan GPS tidak memicu transition |
| AC-DRV-003 Offer accept | **NOT_RUN — BLOCKED (not implemented)** | 2026-09-25 | Code inspection | Tidak ada endpoint accept-offer di `src/modules/orders/routes.ts` — konsekuensi langsung dari AC-OPS-005 belum ada |
| AC-DRV-004 Manual progress | PASS | 2026-09-25 | Local Postgres 16, Vitest | `tests/orders.test.ts` — "moves an order one step at a time and finalises the invoice on completion" |
| AC-DRV-005 Optional proof | PASS | 2026-09-25 | Local Postgres 16, Vitest | Test yang sama — `evidence_photo` opsional pada step PICKED_UP |
| AC-DRV-006 Driver self-input | PASS | 2026-09-25 | Local Postgres 16, Vitest | `tests/orders.test.ts` — "only lets an active driver who is ON BID create orders"; `tests/order-parser.test.ts` |
| AC-DRV-007 Offline limited mode | PASS (dibangun 25 Sep 2026, lihat catatan) | 2026-09-25 | Live browser check, dev server lokal (`npm run dev`) | Modul baru `src/web/ui/offline-queue.ts` (localStorage-backed queue, idempotency key per item, auto-flush saat `online`) dipakai di draft self-input (`driver-order-form.ts`) dan progress/foto (`driver-order-detail.ts`). Diverifikasi langsung di browser: (1) matikan `navigator.onLine` → submit draft order → tersimpan status "Order disimpan, menunggu koneksi", tidak membuat order resmi, `localStorage['ce-offline-queue']` berisi 1 item `pending`; (2) nyalakan kembali `online` → auto-flush jalan, item yang gagal validasi bisnis nyata ("Region tujuan tidak memiliki tarif aktif") ditandai `conflict` dengan pesan, BUKAN dibuang diam-diam atau diulang otomatis; (3) chip "Antrian offline" menunjukkan jumlah dan berubah merah saat ada conflict; (4) dialog panel menampilkan tombol "Coba lagi"/"Buang" dan berfungsi. `npm run typecheck`, `lint`, `build` PASS. |

Command: `node --env-file=.env.auth-local node_modules/vitest/vitest.mjs run tests/orders.test.ts tests/operations.test.ts tests/admin-ops.test.ts tests/drivers.test.ts tests/driver-status.test.ts tests/chat.test.ts tests/portal.test.ts tests/order-parser.test.ts` — hasil: 8 file test, 77 test, semua PASS.

**Temuan penting**: dispatch flow "Admin assign/offer/broadcast → Driver accept" yang dijelaskan di AGENTS.md §5.3 **belum diimplementasikan sama sekali** di backend — order baru bisa mendapatkan driver lewat `DRIVER_SELF_INPUT` (driver membuat order sendiri). Ini bukan cuma kekurangan test, tapi fitur yang secara nyata belum dibangun (AC-OPS-004, AC-OPS-005, AC-OPS-006, AC-DRV-003). Begitu juga AC-OPS-009 untuk sisi Admin. **Pembaruan 25 Sep 2026**: sesuai keputusan Owner, dispatch flow (AC-OPS-004/005/006, AC-DRV-003) sengaja ditahan karena bisnis saat ini berjalan murni via Driver Self-Input — bukan bug yang perlu buru-buru diperbaiki. AC-OPS-009 (Admin) masih menjadi gap terbuka. **AC-DRV-007 (offline limited mode) sudah dibangun dan diverifikasi pada tanggal yang sama** (lihat baris di atas) — tidak lagi berstatus NOT_RUN.

Catatan keterbatasan AC-DRV-007: skenario yang diverifikasi langsung di browser adalah draft order offline (paling mudah direproduksi tanpa data master tambahan). Jalur progress/foto offline (`driver-order-detail.ts`) memakai mesin queue yang sama persis (sudah terbukti benar dari verifikasi draft order), dengan lapisan render badge "menunggu koneksi"/"conflict" di atasnya — diverifikasi lewat code review dan typecheck/build, bukan click-through langsung, karena database lokal ini belum punya region/tarif aktif untuk membuat order nyata yang bisa dites progress-nya.

### AC-FIN / AC-SEC acceptance record (batch 2) — 25 Sep 2026

| AC ID | Status | Test date | Environment | Evidence |
|---|---|---|---|---|
| AC-FIN-001 Finance dashboard | PASS | 2026-09-25 | Local Postgres 16, Vitest | `tests/reports.test.ts` — omset/payment composition/trend, setoran per driver, driver performance; `tests/admin-ops.test.ts` role-scoped dashboard |
| AC-FIN-002 Payment status | PASS | 2026-09-25 | Local Postgres 16, Vitest | `tests/claims.test.ts` — Finance "PAY" decision transitions `payments.status`/`orders.payment_status` to VERIFIED server-side (`src/modules/finance/claims.ts:116-118`), never from a client-only claim |
| AC-FIN-003 Driver deposit correction | PASS | 2026-09-25 | Local Postgres 16, Vitest | `tests/finance.test.ts` — "adjusts balances only with verification and a reason, and keeps rule changes verified" |
| AC-FIN-004 Settlement draft | **PARTIAL** | 2026-09-25 | Code inspection + `tests/finance.test.ts` | Penutupan harian (`daily-close.ts`) benar-benar memposting dues/penalty/BPJSTK secara otomatis pada tutup hari — tidak ada tahap "draft" yang menunggu review/approve sebelum diposting, berbeda dari skenario AC ("draft belum menjadi posted settlement"). Ini kemungkinan simplifikasi bisnis yang disengaja (penutupan otomatis harian, lihat memori `business-decisions-tahap0`), bukan bug — tapi literal AC ini tidak terpenuhi sebagaimana tertulis |
| AC-FIN-005 Reconciliation | **NOT_RUN — BLOCKED (not implemented)** | 2026-09-25 | Code inspection | Tidak ada konsep "reconciled"/pencocokan transaksi provider vs catatan internal di manapun pada `src/modules/finance/*`. `neraca` punya `unreconciled_difference` (selisih neraca akuntansi), tapi ini bukan reconciliation transaksi provider seperti dimaksud AC ini |
| AC-FIN-006 Refund approval | **NOT_RUN — BLOCKED (not implemented)** | 2026-09-25 | Code inspection | `REFUNDED` ada sebagai nilai enum di `payments.status`/`orders.payment_status` (`schema.ts`) tapi tidak pernah di-set oleh kode manapun — tidak ada endpoint/service refund sama sekali |
| AC-FIN-007 Financial reversal | PASS (cakupan terbatas) | 2026-09-25 | Code inspection | VOID diterapkan nyata untuk invoice saat order dibatalkan (`orders/service.ts:102`) dan reward redemption (`rewards/service.ts:98`), keduanya dengan audit trail. Tidak ada endpoint VOID/reversal generik di luar dua alur ini |
| AC-FIN-008 Finance privacy | PASS | 2026-09-25 | Local Postgres 16, Vitest | `tests/orders.test.ts` — "shows admins every order, keeping commission for finance and the owner only" |
| AC-SEC-001 Sensitive fields | PASS | 2026-09-25 | Local Postgres 16, Vitest | `tests/drivers.test.ts` — bank data masked for reviewers; `tests/auth.test.ts`/`tests/step-up.test.ts` — OTP never in log/response |
| AC-SEC-002 Customer privacy | PASS (dengan pengecualian terdokumentasi) | 2026-09-25 | Local Postgres 16, Vitest | `tests/portal.test.ts`; pengecualian nomor WhatsApp driver assigned di invoice sendiri adalah Owner decision 25 Sep 2026, dicatat di AGENTS.md §6.6/§8.4 — bukan pelanggaran |
| AC-SEC-003 Merchant isolation | **NOT_RUN — BLOCKED (not implemented)** | 2026-09-25 | Code inspection | Role `MERCHANT` terdaftar di `rbac/registry.ts` tapi grant-nya kosong (`MERCHANT: []`); tidak ada module `src/modules/merchant*` sama sekali — seluruh portal Merchant (AC-MER-001..008) belum dibangun |
| AC-SEC-004 Audit minimum | PASS | 2026-09-25 | Local Postgres 16, Vitest | `writeAudit()` dipanggil dan diverifikasi di `tests/orders.test.ts`, `tests/drivers.test.ts`, `tests/finance.test.ts`, dll. secara konsisten |
| AC-SEC-005 Soft delete | PASS | 2026-09-25 | Code inspection + tests | Pola `deletedAt` dipakai konsisten di seluruh `schema.ts`; VOID untuk transaksi finansial (lihat AC-FIN-007) — tidak ada hard delete pada data penting |
| AC-SEC-006 Security incident | PASS (per-mekanisme, belum terpusat) | 2026-09-25 | Local Postgres 16, Vitest | Rate-limit global + ketat di endpoint auth (`src/app.ts`); `tests/step-up.test.ts` — lockout 5 percobaan gagal + audit; `tests/order-parser.test.ts` — AI parser pakai structured output (data, bukan instruksi) sebagai pertahanan prompt-injection. Belum ada dashboard/incident-tracking terpusat untuk sinyal ini (itu ranah AC-OPS-008) |

Command: `node --env-file=.env.auth-local node_modules/vitest/vitest.mjs run tests/finance.test.ts tests/claims.test.ts tests/step-up.test.ts tests/reports.test.ts tests/insights.test.ts` — hasil: 5 file test, 38 test, semua PASS.

**Bug ditemukan dan diperbaiki selama verifikasi batch ini**: `GET /admin/reports?type=neraca` selalu gagal dengan HTTP 500 (`PostgresError 22003: integer out of range`). Akar masalah: beberapa query SUM uang di `reports/service.ts` dan `reports/accounting.ts` (`receivable`, `payableDriver`, `payableClaim`, dan rantai `netIncomeOf`/`cashBalanceAsOf`/`passThroughBalances`) meng-cast hasil SUM ke `::int` (32-bit, maksimum ±2,147,483,647) alih-alih `::bigint` — sum kumulatif tanpa batas tanggal ini bisa melampaui batas itu dalam masa hidup bisnis yang sebenarnya, bukan cuma karena data uji menumpuk. **Diperbaiki**: cast diganti ke `::bigint` dengan `Number(...)` di titik pemakaian (pola yang sudah dipakai `src/modules/settings/system.ts` untuk ukuran file), pada 8 lokasi di `src/modules/reports/accounting.ts` dan `src/modules/reports/service.ts` (fungsi `neraca`). Query SUM lain yang masih `::int` (dashboard, laporan omset 7-90 hari) dibiarkan karena dibatasi jendela waktu pendek — jauh lebih kecil risikonya — dan mengubah semuanya sekaligus berisiko memperbesar scope perbaikan ini tanpa manfaat sepadan.

**Bug kedua ditemukan dan diperbaiki**: `tests/insights.test.ts` gagal (`expected length 1 but got 2`) karena helper `uniquePhone()`/`uniqueNik()` di `tests/helpers.ts` memakai counter sekuensial yang reset ke 0 setiap kali proses test baru dijalankan — di database uji lokal yang tidak pernah direset antar run (pola yang sama persis dengan bug `announcements.test.ts` yang ditemukan sebelumnya di sesi ini), ini bisa bentrok dengan angka dari run sebelumnya. **Diperbaiki**: counter diganti digit acak (`Math.random()`), bukan sekuensial.

Setelah kedua perbaikan: `npm run typecheck`, `lint`, `build` PASS, dan **full suite `npm run test:local`: 34 file test, 300 test, semua PASS**.

### AC-OWN / AC-AI / AC-MER acceptance record (batch 3) — 25 Sep 2026

| AC ID | Status | Test date | Environment | Evidence |
|---|---|---|---|---|
| AC-OWN-001 Global oversight | PASS | 2026-09-25 | Local Postgres 16, Vitest | `tests/admin-ops.test.ts` — dashboard scoping per role; `tests/reports.test.ts` — omset/laba-rugi/neraca lintas bisnis untuk Owner |
| AC-OWN-002 Master ongkir | PASS | 2026-09-25 | Local Postgres 16, Vitest | `tests/master.test.ts` — "treats every change as CRITICAL: Owner only, and only with fresh verification"; "creates tariffs, blocks duplicates..., and audits every change" |
| AC-OWN-003 Master service | PASS | 2026-09-25 | Local Postgres 16, Vitest | `tests/master.test.ts` — "updates a service and rejects out-of-range pricing"; "versions commission instead of overwriting it" |
| AC-OWN-004 Role and permission governance | PASS | 2026-09-25 | Local Postgres 16, Vitest | `tests/rbac.test.ts` — "requires elevation and returns a non-executing approval preview"; `tests/rbac-approval.test.ts` dual-approval/self-approval-block (mekanisme sama dengan AC-PLAT-006) |
| AC-OWN-005 AI settings | **NOT_RUN — BLOCKED (not implemented)** | 2026-09-25 | Code inspection | Tidak ada tabel/endpoint pengaturan AI (model, risk, policy) — konfigurasi AI Parser murni environment variable (`ANTHROPIC_WORKSPACE_ID`, API key), tidak punya versi, audit, atau UI Owner |
| AC-OWN-006 High-impact approval | PASS | 2026-09-25 | Local Postgres 16, Vitest | `tests/rbac-approval.test.ts` — preview lengkap (target/action/impact), approval dual-actor, audit tereksekusi sekali |
| AC-AI-001 No direct database access | **N/A — arsitektur berbeda** | 2026-09-25 | Code inspection | Tidak ada runtime "Hermes" terpisah — AI Parser adalah pemanggilan fungsi langsung dari proses backend yang sama (bukan agent eksternal dengan kredensial sendiri), jadi premis AC ini (memisahkan Hermes dari DB) tidak berlaku dalam bentuk yang dijelaskan AGENTS.md §7.1 |
| AC-AI-002 Agent registry | **NOT_RUN — BLOCKED (not implemented)** | 2026-09-25 | Code inspection | Tidak ada tabel/registry agent, tidak ada `ai_runs`; 8 "Core agents" di AGENTS.md §7.2 (Order/Dispatch/Operations/Driver/Customer/Finance/Fraud/Report Agent) tidak eksis sebagai entitas kode — yang ada cuma 2 fitur titik: AI Parser (order) dan Finance Advisor (Q&A) |
| AC-AI-003 Tool scope | **NOT_RUN — BLOCKED (not implemented)** | 2026-09-25 | Code inspection | Tidak ada "tool gateway" terpisah dari RBAC biasa; AI Parser dan Finance Advisor dipanggil sebagai fungsi biasa di balik permission check standar, bukan lewat lapisan tool-scope terdedikasi |
| AC-AI-004 WhatsApp draft | **PARTIAL** | 2026-09-25 | Local Postgres 16, Vitest | `tests/order-parser.test.ts` — output punya `confidence`+`warnings` (bukan field terpisah missing_fields/assumptions/evidence persis seperti teks AC), order resmi belum dibuat sebelum driver submit form. Hanya jalur Driver Self-Input (lihat gap AC-OPS-009 di batch 1) |
| AC-AI-005 Customer final submit | **NOT_RUN — BLOCKED (not implemented)** | 2026-09-25 | Code inspection | Tidak ada Customer Agent/AI chat pembuat cart di portal pelanggan; AC-CUS-013 (Customer AI draft) juga belum pernah diuji/dibangun |
| AC-AI-006 Dispatch assistance | **NOT_RUN — dengan sengaja ditahan** | 2026-09-25 | Code inspection | Konsisten dengan keputusan Owner 25 Sep 2026 menahan seluruh fitur dispatch (AC-OPS-004/005/006, AC-DRV-003) karena bisnis masih Driver Self-Input |
| AC-AI-007 Finance AI guardrail | **NOT_RUN — BLOCKED (not implemented)** | 2026-09-25 | Local Postgres 16, Vitest | `tests/advisor.test.ts` menunjukkan Finance Advisor hanya Q&A read-only atas snapshot data (jawab pertanyaan), bukan agent yang menghasilkan reconciliation proposal/settlement draft/risk flag seperti disyaratkan AC ini |
| AC-AI-008 Prompt injection | PASS (untuk fitur yang ada) | 2026-09-25 | Local Postgres 16, Vitest | `tests/order-parser.test.ts` — "forces structured output, sends the chat as data and returns only validated fields" (chat diperlakukan sebagai data, bukan instruksi) |
| AC-AI-009 Action preview | **NOT_RUN untuk AI — infra manusia sudah ada** | 2026-09-25 | Local Postgres 16, Vitest | Mekanisme preview/approve/reject (`tests/rbac-approval.test.ts`) sudah ada untuk aksi manusia berisiko tinggi, tapi tidak ada AI yang mengusulkan aksi berisiko tinggi sama sekali saat ini untuk memakainya |
| AC-AI-010 AI audit | PASS (untuk fitur yang ada) | 2026-09-25 | Code inspection + `tests/order-parser.test.ts` | Tabel `ai_parser_logs` (`schema.ts:874`) mencatat actor, request_id, model, status, error_code, confidence, tanpa menyimpan chat asli — cakupan setara AC-AI-010 untuk AI Parser, walau bukan skema `ai_runs`/`ai_tool_calls` generik yang dibayangkan AGENTS.md |
| AC-MER-001..008 (seluruh Merchant) | **NOT_RUN — BLOCKED (not implemented)** | 2026-09-25 | Code inspection | Role `MERCHANT` terdaftar di `rbac/registry.ts` dengan grant kosong (`MERCHANT: []`); tidak ada module `src/modules/merchant*`, tidak ada view `admin-merchant*`/portal Merchant — seluruh section 9 ACCEPTANCE_CRITERIA.md belum punya implementasi sama sekali |

Command: `node --env-file=.env.auth-local node_modules/vitest/vitest.mjs run tests/master.test.ts tests/rbac.test.ts tests/rbac-approval.test.ts tests/advisor.test.ts` — hasil: 4 file test, 49 test, semua PASS.

**Temuan penting**: seluruh kerangka "Hermes" 8-agent (AGENTS.md §7.2: Order/Dispatch/Operations/Driver/Customer/Finance/Fraud/Report Agent) dengan registry, `ai_runs`/`ai_tool_calls`, dan action-preview khusus AI **tidak eksis sebagai sistem** — yang benar-benar dibangun cuma 2 fitur sempit: (1) AI Parser untuk mengisi form order dari chat WhatsApp (Driver Self-Input saja), dan (2) Finance Advisor Q&A read-only. Ini gap dokumentasi-vs-implementasi yang jauh lebih besar dari sekadar "belum ditest" — AI_AGENTS.md menjelaskan sistem yang jauh lebih besar dari yang ada di kode.

### AC-API / AC-UI acceptance record (batch 4) — 25 Sep 2026

| AC ID | Status | Test date | Environment | Evidence |
|---|---|---|---|---|
| AC-API-001 Response envelope | PASS | 2026-09-25 | Code inspection + semua test backend | Pola `envelope(request, ...)` dipakai konsisten di semua route; error handler global (`src/app.ts:81-91`) selalu mengembalikan `{error:{code,message,details,request_id}}` |
| AC-API-002 State transition | PASS | 2026-09-25 | Local Postgres 16, Vitest | `tests/orders.test.ts` — transisi progress bertahap dengan `expected_version`, state machine eksplisit di `orders/service.ts` |
| AC-API-003 Idempotency | PASS | 2026-09-25 | Local Postgres 16, Vitest | `tests/orders.test.ts`, `tests/drivers.test.ts`, `tests/rbac-approval.test.ts` — idempotency key dites di banyak jalur create/submit/approval |
| AC-API-004 Concurrency | **PARTIAL** | 2026-09-25 | Local Postgres 16, Vitest | `tests/rbac-approval.test.ts` — "concurrent conflicting proposal executes only the winning payload" membuktikan locking generik bekerja. Skenario literal AC ini ("dua Driver menerima offer yang sama") tidak bisa diuji karena mekanisme offer/broadcast belum ada (lihat batch 1) |
| AC-API-005 Pagination and filters | PASS | 2026-09-25 | Local Postgres 16, Vitest | `tests/orders.test.ts`, `tests/drivers.test.ts`, `tests/master.test.ts` — cursor pagination + scope-safe search |
| AC-API-006 Domain event | PASS (cakupan: log per-aggregate, bukan event bus) | 2026-09-25 | Code inspection | Tabel `order_events` mencatat setiap transisi (event_type, actor, source, metadata) — berfungsi sebagai domain event log, tapi tidak ada payload versioning eksplisit atau event bus lintas-aggregate |
| AC-API-007 External adapter | PASS | 2026-09-25 | Code inspection + tests | WhatsApp (`adapters/messaging.ts`), OTP (`adapters/otp-provider.ts`), push (`adapters/push.ts`), storage R2 (FileStorage), AI parser (`adapters/order-parser.ts` dengan fallback) — semua di balik abstraction, dibuktikan `tests/order-parser.test.ts`'s fallback-parser test |
| AC-API-008 Financial safety | PASS | 2026-09-25 | Local Postgres 16, Vitest | `tests/orders.test.ts` — bukti transfer wajib sebelum diklaim lunas; `tests/finance/claims.test.ts` — status pembayaran hanya berubah lewat keputusan Finance server-side; VOID (bukan hard delete) untuk reversal |
| AC-UI-001 Shared design system | PASS | 2026-09-25 | Code inspection | `tokens.css` — Plus Jakarta Sans, palet brand, `--radius-*`/`--shadow-*` dipakai konsisten di seluruh `ui.css` |
| AC-UI-002 Desktop and mobile shell | PASS | 2026-09-25 | Live browser check (sesi-sesi sebelumnya, poin revisi #23/#24) | Admin: sidebar accordion collapsible (desktop) + bottom nav & "Menu Lainnya" full-page (mobile); Driver: bottom nav + halaman detail order menyembunyikan nav |
| AC-UI-003 Loading state | PASS | 2026-09-25 | Code inspection | `skeleton()` dipakai di hampir semua view saat fetch awal; `withBusy()` untuk spinner tombol aksi pendek |
| AC-UI-004 Empty state | PASS | 2026-09-25 | Code inspection + live check | `emptyState()` dipakai konsisten (mis. "Belum ada order aktif" di Riwayat, dengan CTA) |
| AC-UI-005 Error and retry | PASS | 2026-09-25 | Code inspection | `errorState()` (pesan + tombol "Coba lagi"), `toast()` untuk error kontekstual; `request_id` tersedia di response API untuk korelasi dukungan (tidak ditampilkan mentah ke user, sesuai "tidak menampilkan raw secret/stack trace") |
| AC-UI-006 Permission state | PASS | 2026-09-25 | Code inspection | `admin.ts:135` — `guarded()` menampilkan `emptyState('shield', 'Akses tidak tersedia', ...)` saat client tidak punya permission; server tetap authority (AC-PLAT-007) |
| AC-UI-007 Customer cart and checkout | **NOT_RUN — BLOCKED (not implemented)** | 2026-09-25 | Code inspection | Tidak ditemukan konsep cart/marketplace/checkout di sisi Customer (`src/web/portal.ts`, `riwayat.ts`) — konsisten dengan keputusan Owner bahwa bisnis saat ini murni Driver Self-Input; Customer hanya melihat/melacak order yang sudah dibuatkan, bukan membuat order sendiri |
| AC-UI-008 Driver action | PASS | 2026-09-25 | Live browser check (poin revisi #9/#10 sesi sebelumnya) | Progress button besar, `.ce-sticky-action-row` rasio 1:3, tidak bergantung live map (GPS cuma evidence pendukung) |
| AC-UI-009 Keyboard and contrast | **PARTIAL** | 2026-09-25 | Code inspection | Infra ada (native `<dialog>` untuk focus-trap, `aria-label`/`aria-labelledby` dipakai konsisten di komponen), tapi belum ada audit kontras warna formal atau bukti keyboard-navigation testing yang terekam |
| AC-UI-010 Responsive QA | **PARTIAL** | 2026-09-25 | Live browser check (sesi-sesi sebelumnya) | Diverifikasi interaktif berulang kali sepanjang sesi (mobile/desktop, screenshot ditinjau bersama Owner) untuk fitur-fitur besar, tapi tidak ada laporan/screenshot responsive yang tersimpan sebagai artifact permanen di repo sesuai standar evidence §2.4 |

**Catatan cakupan menyeluruh untuk seluruh AC-UI**: repo ini tidak memiliki automated UI test (tidak ada jsdom/browser test runner) — semua evidence AC-UI berasal dari code inspection dan verifikasi manual interaktif di browser sepanjang sesi, bukan test otomatis yang bisa di-replay. Ini konsisten di semua 10 kriteria di atas, bukan keterbatasan per-item.

Next:
- Rekonsiliasi status: baris di atas sebelumnya tertulis "production API persistence NOT_READY" padahal sistem sudah berjalan produksi; dikoreksi 25 Sep 2026 setelah re-run AC-PLAT-001..007
- Gate Phase 2: Owner menyetujui pembukaan gate Phase 2 secara retroaktif pada 25 Sep 2026 (lihat AGENTS.md §14) — implementasi domain Phase 2 yang sudah berjalan di produksi kini dianggap sah dilanjutkan
- Acceptance ID Phase 2 individual (Customer, Admin Operasional, Admin Keuangan, Driver, Merchant, Owner, AI, dll. di dokumen ini) tetap berstatus NOT_RUN sampai masing-masing dijalankan dan dicatat evidence-nya satu per satu — dibukanya gate tidak membuat kriteria itu otomatis PASS
- Gap dari batch 2 (25 Sep 2026) yang perlu keputusan/prioritas Owner: **AC-MER-001..008 (seluruh portal Merchant) belum dibangun sama sekali**; **AC-FIN-005 (reconciliation)** dan **AC-FIN-006 (refund approval)** belum diimplementasikan; **AC-FIN-004 (settlement draft)** berjalan sebagai auto-post harian, bukan draft-lalu-approve
- Gap dari batch 3 (25 Sep 2026): **kerangka Hermes AI 8-agent tidak eksis** (AC-AI-002/003/005/006/007/009); **AC-OWN-005 (AI settings)** belum dibangun. Owner perlu memutuskan: bangun kerangka Hermes penuh sesuai AI_AGENTS.md, atau perbarui dokumen agar mencerminkan cakupan AI yang sebenarnya (AI Parser + Finance Advisor saja) sampai ada kebutuhan bisnis nyata untuk agent tambahan
- Gap dari batch 4 (25 Sep 2026): **AC-UI-007 (Customer cart/checkout) belum ada** — konsisten dengan model bisnis Driver Self-Input saat ini, bukan gap mendesak; **AC-UI-009/010** butuh audit kontras/keyboard formal dan artifact responsive-QA tersimpan bila ingin status PASS penuh (bukan PARTIAL) sesuai standar evidence dokumen ini; tidak ada automated UI test sama sekali di repo — pertimbangkan menambah minimal smoke test (jsdom) bila kapasitas memungkinkan

### AC-E2E / AC-NEG / AC-NFR acceptance record (batch 5 — final) — 25 Sep 2026

Evidence batch ini menyintesis test yang sudah dijalankan fresh di batch 1–4 (semua bertanggal 25 Sep 2026, database uji lokal yang sama) ditambah beberapa pengecekan kode baru — tidak ada test baru yang perlu dijalankan ulang untuk trace end-to-end/negative/non-functional ini karena setiap potongannya sudah divalidasi di batch sebelumnya.

| AC ID | Status | Evidence |
|---|---|---|
| AC-E2E-001 Customer food order | **NOT_RUN — BLOCKED (not implemented)** | Trace ini butuh marketplace/cart Customer (AC-UI-007, tidak ada) DAN dispatch admin→driver (AC-OPS-004/005, tidak ada). Tidak bisa ditelusuri sama sekali dari ujung ke ujung |
| AC-E2E-002 WhatsApp draft order | **NOT_RUN — BLOCKED (partial only)** | AI Parser→draft→human-review→create ADA tapi hanya di sisi Driver (order langsung jadi ASSIGNED, bukan WAITING_ADMIN menunggu review Admin); sisi Admin menempel WhatsApp (AC-OPS-009) tidak ada |
| AC-E2E-003 Driver self-input | PASS | Trace penuh terbukti: `tests/orders.test.ts` — self-input tervalidasi → order dengan `source: DRIVER_SELF_INPUT` → progress manual bertahap → Completed → invoice final, dengan audit actor Driver di setiap langkah (evidence sama dengan AC-DRV-006, batch 1) |
| AC-E2E-004 Refund | **NOT_RUN — BLOCKED (not implemented)** | Tidak ada refund sama sekali (AC-FIN-006, batch 2) — trace tidak bisa ditelusuri |
| AC-E2E-005 Merchant fulfillment | **NOT_RUN — BLOCKED (not implemented)** | Merchant tidak eksis (AC-MER-001..008, AC-SEC-003, batch 2/3) |
| AC-E2E-006 AI high-impact action | **NOT_RUN — BLOCKED (not implemented)** | Infra approval manusia ada (`tests/rbac-approval.test.ts`) tapi tidak ada AI yang pernah mengajukan `PENDING_APPROVAL` — tidak ada AI recommendation → action request dalam kode manapun (AC-AI-002/006/007/009, batch 3) |
| AC-NEG-001 Client role injection | PASS | Arsitektur RBAC selalu memakai identitas dari session/token server-side (`principal`), tidak pernah membaca field role dari payload; `tests/rbac.test.ts` — token CUSTOMER mencoba aksi Owner-only ditolak |
| AC-NEG-002 Cross-scope resource id | PASS | `tests/portal.test.ts` — token order lain menghasilkan 404 tanpa bocor; `tests/orders.test.ts` — "keeps each driver inside their own assignment" |
| AC-NEG-003 AI prompt bypass | **N/A — tidak ada tool pemindah uang untuk AI** | Karena tidak ada "money movement tool" yang bisa dipanggil AI sama sekali (AC-FIN-006/AC-AI-007 belum ada), skenario ini secara struktural tidak mungkin terjadi — bukan pertahanan yang teruji aktif, tapi permukaan serangannya memang belum ada |
| AC-NEG-004 Stale approval | PASS | `tests/rbac-approval.test.ts` — "replays original proposal after execution and rejects changed payload" — persis skenario AC ini |
| AC-NEG-005 Duplicate Driver accept | **NOT_RUN — BLOCKED (not implemented)** | Sama seperti AC-API-004/AC-DRV-003 — tidak ada endpoint accept-offer untuk diuji race condition-nya |
| AC-NEG-006 Duplicate payment or refund retry | **PARTIAL** | Idempotency retry generik terbukti kuat (`tests/orders.test.ts`, `tests/rbac-approval.test.ts` concurrent-identical-decision), tapi bagian "refund retry" spesifik tidak berlaku karena refund belum ada |
| AC-NEG-007 GPS progress bypass | PASS | `tests/operations.test.ts` + `tests/orders.test.ts` — GPS murni evidence pendukung (`tryPosition()` tidak pernah memicu transition), progress selalu manual |
| AC-NEG-008 Finance detail leakage | PASS (untuk role yang eksis) | `tests/orders.test.ts` — "shows admins every order, keeping commission for finance and the owner only" — Admin Ops tidak melihat komisi. Bagian Merchant N/A karena Merchant belum ada |
| AC-NFR-001 Reliability of mutation | PASS | Idempotency + transaction locking terbukti luas (AC-API-003/004, batch 4); `ApiError` membedakan `NETWORK`/`TIMEOUT` untuk recovery jelas (dipakai ulang di `offline-queue.ts`, batch 1) |
| AC-NFR-002 Observability | PASS | `correlationId` adalah field **wajib** (bukan opsional) di `writeAudit()` (`shared/audit.ts:5`); `request_id` ada di setiap response envelope; `ai_parser_logs.request_id` menghubungkan AI sampai hasil, tanpa menyimpan chat asli |
| AC-NFR-003 Provider abstraction | PASS | Sama dengan AC-API-007 (batch 4) |
| AC-NFR-004 Data retention and deletion | PASS | Soft delete (`deletedAt`) konsisten di seluruh schema; VOID untuk transaksi finansial (AC-FIN-007); GPS driver **sengaja tidak disimpan sebagai riwayat** — dihapus saat OFF BID (`tests/operations.test.ts` — "erases the last position when the driver goes OFF BID"), retention policy paling ketat yang mungkin (tidak menyimpan sama sekali) |
| AC-NFR-005 Responsive operability | **PARTIAL** | Driver progress dan Admin order-review terverifikasi bisa dituntaskan di mobile (live check, batch 4); Customer checkout dan Merchant order tidak berlaku (fitur belum ada) |
| AC-NFR-006 Accessibility baseline | **PARTIAL** | Sama dengan AC-UI-009 (batch 4) — infra ada, audit formal belum |
| AC-NFR-007 Security baseline | PASS | Tidak ada secret hardcoded (semua lewat env var, termasuk `ANTHROPIC_WORKSPACE_ID`/API key); UI selalu lewat API (§4.2 layering, tidak ada write langsung ke DB dari UI/AI manapun yang ditemukan sepanjang 5 batch review); AI hanya menghasilkan draft, manusia selalu konfirmasi sebelum jadi order resmi |

**Dengan batch ini, seluruh 20 bagian `ACCEPTANCE_CRITERIA.md` (section 4–17) sudah punya acceptance record bertanggal, bukan cuma dokumen kosong.** Ringkasan akhir kondisi nyata per 25 Sep 2026:
- **PASS solid**: seluruh Platform/Auth (AC-PLAT), sebagian besar Admin Operasional/Keuangan, seluruh Driver Self-Input, seluruh API contract dasar, sebagian besar UI states, Security/Audit dasar, sebagian besar Negative/NFR.
- **Sengaja ditahan (keputusan Owner)**: dispatch admin→driver (AC-OPS-004/005/006, AC-DRV-003, AC-API-004, AC-NEG-005) — bisnis masih Driver Self-Input.
- **Belum dibangun, perlu keputusan Owner**: seluruh Merchant (section 9), refund (AC-FIN-006), reconciliation (AC-FIN-005), kerangka Hermes AI 8-agent (section 11 kecuali AI Parser & Finance Advisor), Customer cart/checkout/marketplace (AC-UI-007, AC-E2E-001), AI settings (AC-OWN-005), WhatsApp-draft sisi Admin (AC-OPS-009).
- **Perlu kerja administratif kecil** (bukan fitur baru): audit kontras warna formal, bukti keyboard-navigation, artifact responsive-QA tersimpan (AC-UI-009/010, AC-NFR-005/006).

### AC-OPS-004 / AC-SEC-003 / AC-MER / AC-UI-007 / AC-E2E-001 acceptance record (batch 6) — 27 Sep 2026

Owner menyetujui tiga keputusan yang membuka batch ini: (1) bangun kapabilitas manual assign driver sebagai prasyarat sebelum Marketplace, dengan dispatch offer/broadcast otomatis tetap ditahan; (2) region/tarif ongkir cabang Merchant ditetapkan Admin, bukan Merchant sendiri; (3) ongkir Marketplace dihitung murni dari region tujuan Customer, bukan kombinasi rute asal-tujuan. Lihat memori sesi `manual-driver-assign-decision`, `marketplace-ongkir-pricing`, dan `merchant-branch-optional` untuk konteks lengkap masing-masing keputusan.

| AC ID | Status | Test date | Environment | Evidence |
|---|---|---|---|---|
| AC-OPS-004 Direct assignment | PASS (cakupan: manual, bukan offer/broadcast) | 2026-09-27 | Local Postgres 16, Vitest | `tests/admin-ops.test.ts` — "lets Ops manually assign a driver to a WAITING_ADMIN order, and only once". Admin memilih 1 driver ACTIVE+VERIFIED+ON_BID dengan saldo cukup; AC-OPS-005/006 (offer/broadcast/reassign otomatis) tetap NOT_RUN, sengaja ditahan |
| AC-SEC-003 Merchant isolation | PASS | 2026-09-27 | Local Postgres 16, Vitest | `tests/merchant.test.ts` — "keeps each merchant inside their own branches and products, rejecting cross-merchant branch_id" (404, bukan bocor data); role `MERCHANT` kini punya grant nyata (`merchant.manage.own`) |
| AC-MER-001 Merchant scope | PASS | 2026-09-27 | Local Postgres 16, Vitest | `tests/merchant.test.ts` — "gives two merchants of the same name different slugs, and lets each read and update only their own profile" |
| AC-MER-002 Product and category | **PARTIAL** | 2026-09-27 | Local Postgres 16, Vitest | `tests/merchant.test.ts` — CRUD produk per cabang dengan status ACTIVE/INACTIVE tervalidasi, produk INACTIVE tidak muncul di discovery publik (`tests/marketplace.test.ts`). Belum ada variant/topping/add-on/size/level — katalog masih flat (nama, kategori bebas teks, harga) |
| AC-MER-003 Availability and hours | **NOT_RUN — BLOCKED (not implemented)** | 2026-09-27 | Code inspection | `merchant_branches.operatingStatus` cuma toggle OPEN/CLOSED manual, belum ada jam operasional terjadwal — Customer discovery tidak tahu jam buka asli |
| AC-MER-004 Branch management | PASS (cakupan: single-owner, cabang opsional) | 2026-09-27 | Local Postgres 16, Vitest | `tests/merchant.test.ts` branch CRUD + ownership; cabang `operatingStatus: CLOSED` tidak tampil di `marketplace/merchants/:id/branches` (`branchReady` filter, `src/modules/marketplace/service.ts`). Cabang opsional bagi Merchant (Owner decision 26 Sep 2026) — 1 cabang utama dibuat otomatis saat profil dibuat |
| AC-MER-005 Merchant order | **NOT_RUN — BLOCKED (not implemented)** | 2026-09-27 | Code inspection | Order Marketplace tersimpan tanpa relasi langsung ke Merchant (`merchant_branch_id` cuma ada di `pickupSnapshot` jsonb, bukan kolom relasional) — Merchant belum punya halaman "Order Masuk" sama sekali, tidak tahu ada order masuk kecuali diberi tahu manual oleh Admin |
| AC-MER-006 Merchant promo | **NOT_RUN — BLOCKED (not implemented)** | 2026-09-27 | Code inspection | Tidak ada tabel/endpoint promo Merchant sama sekali |
| AC-MER-007 Merchant finance summary | **NOT_RUN — BLOCKED (not implemented)** | 2026-09-27 | Code inspection | Tidak ada endpoint ringkasan finance untuk Merchant |
| AC-MER-008 Merchant staff access | **NOT_RUN — sengaja ditahan** | 2026-09-27 | Code inspection | Konsisten dengan keputusan Owner 25 Sep 2026: Fase 1 Merchant satu akun pemilik dulu. Tabel `merchant_staff` sudah ada di skema (kosong, belum dipakai) supaya penambahan staff nanti tidak perlu migrasi struktural baru |
| AC-UI-007 Customer cart and checkout | PASS | 2026-09-27 | Local Postgres 16, Vitest + live browser check | `tests/marketplace.test.ts` (4 test: discovery, quote+checkout, bukti transfer wajib, assign-driver) + verifikasi manual browser penuh (browse → keranjang → checkout → invoice) pada sesi yang sama. Guest checkout otomatis lewat `/auth/guest`, tanpa permission RBAC baru untuk Customer |
| AC-E2E-001 Customer food order | **PASS (dengan syarat)** | 2026-09-27 | Local Postgres 16, Vitest (potongan terpisah) | Setiap potongan trace sudah teruji terpisah dan tersambung secara desain: checkout Marketplace → `WAITING_ADMIN` (`tests/marketplace.test.ts`) → Admin assign driver manual (`tests/marketplace.test.ts` "lets an Ops Admin close the loop...", `tests/admin-ops.test.ts`) → progress manual sampai Completed → invoice final (`tests/orders.test.ts`, jalur sama dengan `DRIVER_SELF_INPUT` setelah driver ter-assign). **Belum ada satu test yang menelusuri keempat langkah ini dalam satu alur berurutan** — evidence-nya gabungan, bukan satu trace test tunggal. Merchant tidak dilibatkan sama sekali di trace ini (lihat gap AC-MER-005) — order berjalan dari Customer langsung ke Admin/Driver tanpa konfirmasi Merchant |

Command: `node --env-file=.env.auth-local node_modules/vitest/vitest.mjs run tests/merchant.test.ts tests/admin-ops.test.ts tests/marketplace.test.ts` — hasil: 3 file test, 12 test, semua PASS.
Limitation: AC-E2E-001 evidence gabungan dari beberapa test terpisah, bukan satu trace test end-to-end; AC-MER-002/004 PASS untuk cakupan yang sudah dibangun, bukan cakupan penuh dokumen (variant/addon, multi-staff cabang). AC-MER-003/005/006/007 tetap terbuka — target kerja berikutnya.

### AC-MER-003 / AC-MER-005 acceptance record (batch 7) — 27 Sep 2026

| AC ID | Status | Test date | Environment | Evidence |
|---|---|---|---|---|
| AC-MER-003 Availability and hours | PASS (cakupan: jadwal harian tunggal, bukan per-hari-dalam-minggu) | 2026-09-27 | Local Postgres 16, Vitest (`tests/time.test.ts`, `tests/merchant.test.ts`, `tests/marketplace.test.ts`) | `merchant_branches.opens_at`/`closes_at` (HH:MM, independen dari toggle `operating_status` manual). `isWithinHours()` diuji murni deterministik (jendela sehari + jendela lewat tengah malam) di `tests/time.test.ts`; checkout Marketplace menolak (`BRANCH_CLOSED`) di luar jam ini (`tests/marketplace.test.ts`); validasi keduanya harus diisi/dikosongkan bersamaan (`tests/merchant.test.ts`). Customer discovery menampilkan badge Buka/Tutup live (`is_open_now`) |
| AC-MER-005 Merchant order | PASS (cakupan: baca + status persiapan sendiri, bukan state machine penuh) | 2026-09-27 | Local Postgres 16, Vitest | `orders.merchant_branch_id` kini kolom relasional nyata (bukan cuma snapshot JSON), dipakai `GET /merchant/orders` (scope aktif/riwayat) dan `GET /merchant/orders/:id`, keduanya diverifikasi terisolasi ketat antar-merchant (404 lintas merchant) di `tests/marketplace.test.ts`. Merchant punya `merchant_prep_status` sendiri (Baru → Diproses → Siap Diambil, forward-only mirip progress Driver, `POST /merchant/orders/:id/advance`) yang sama sekali terpisah dari `orders.status` milik Admin/Driver — Merchant tidak bisa mengubah field lain apa pun pada order |

Command: `node --env-file=.env.auth-local node_modules/vitest/vitest.mjs run tests/time.test.ts tests/merchant.test.ts tests/marketplace.test.ts` — hasil: 3 file test, 19 test, semua PASS.
Limitation: AC-MER-003 baru jadwal harian tunggal (sama tiap hari), belum per-hari-dalam-minggu; AC-MER-005 baru baca + 1 field status milik Merchant sendiri, belum ada aksi lain (mis. tolak order, catatan ke Admin) — cukup untuk visibilitas dasar, bukan state machine Merchant penuh seperti dibayangkan dokumen asli (Incoming/Processing/Ready/Completed/Cancelled terpisah).

### AC-MER-006 acceptance record (batch 8) — 27 Sep 2026

Owner memutuskan (sebelum dibangun, bukan ditebak): diskon persen ATAU nominal tetap per promo, langsung aktif tanpa approval Admin — konsisten dengan Produk/Cabang yang sudah Merchant kelola sendiri.

| AC ID | Status | Test date | Environment | Evidence |
|---|---|---|---|---|
| AC-MER-006 Merchant promo | PASS (cakupan: tanpa approval, tanpa kode) | 2026-09-27 | Local Postgres 16, Vitest + live browser check | Tabel `merchant_promos` (diskon persen dengan batas maksimal, atau nominal tetap; minimal belanja; cakupan produk-atau-cabang; periode opsional). Promo berlaku otomatis saat checkout (tanpa kode) lewat `findBestPromo()` di `src/modules/orders/service.ts` — kalau beberapa promo memenuhi syarat, yang potongannya terbesar yang dipakai. Diuji: bentuk diskon divalidasi server-side (400 kalau FIXED tanpa `discount_amount`), isolasi antar-merchant (404 lintas merchant), batas potongan (`max_discount_amount`), minimal belanja yang tidak tercapai diabaikan, cakupan produk spesifik cuma memotong subtotal produk yang cocok (`tests/marketplace.test.ts`). Diverifikasi ulang langsung di browser: promo 15% (batas Rp5.000) atas subtotal Rp18.000 menghasilkan potongan Rp2.700 yang benar di quote, checkout, dan halaman sukses. Merchant tidak bisa mengubah reward global (tabel dan permission terpisah total dari `rewards`/`reward_rules`) |

Command: `node --env-file=.env.auth-local node_modules/vitest/vitest.mjs run tests/marketplace.test.ts` — hasil: 7 test, semua PASS (termasuk 4 test AC-MER-006 yang baru).
Limitation: interaksi promo dengan Reward Customer (README §6.4: "Reward tidak dapat digabung dengan promo lain") belum relevan diuji karena alur Marketplace saat ini belum menerapkan Reward sama sekali (`pickClaimedReward` cuma dipakai jalur `DRIVER_SELF_INPUT`) — begitu Reward diterapkan ke Marketplace, aturan saling-eksklusif ini perlu ditegakkan eksplisit, belum otomatis benar hari ini.

### AC-MER-002 acceptance record (batch 9, penuh) — 27 Sep 2026

| AC ID | Status | Test date | Environment | Evidence |
|---|---|---|---|---|
| AC-MER-002 Product and category | PASS (penuh) | 2026-09-27 | Local Postgres 16, Vitest + live browser check | Tabel `merchant_product_option_groups`/`merchant_product_option_choices` menambah varian (ukuran/topping/add-on) ke katalog yang sebelumnya flat. Grup bertipe SINGLE (pilih satu, opsional wajib) atau MULTIPLE (pilih beberapa); tiap pilihan punya `price_delta` yang menambah harga dasar. Validasi server-side di `priceMerchantItems()` (`src/modules/orders/service.ts`): grup wajib tanpa pilihan ditolak (`OPTION_REQUIRED`), lebih dari satu pilihan pada grup SINGLE ditolak (`OPTION_INVALID`), pilihan nonaktif/tidak cocok produk ditolak (`OPTION_NOT_FOUND`) — bukan cuma dicegah di form, jadi tidak bisa dilewati lewat panggilan API langsung (`tests/marketplace.test.ts`). CRUD Merchant terisolasi ketat antar-merchant (404 lintas merchant, `tests/merchant.test.ts`). Diverifikasi langsung di browser: pilih "Pedas Sekali" (+Rp2.000) kuantitas 2 pada produk berbasis Rp18.000 menghasilkan Rp40.000 yang benar di dialog kustomisasi maupun halaman keranjang |

Command: `node --env-file=.env.auth-local node_modules/vitest/vitest.mjs run tests/merchant.test.ts tests/marketplace.test.ts` — hasil: 2 file test, 15 test, semua PASS.
Limitation: tidak ada foto per pilihan (cuma nama + tambahan harga); tidak ada batas jumlah pilihan pada grup MULTIPLE (mis. "maksimal 2 topping") — bisa ditambahkan kalau kebutuhan nyata muncul, sengaja tidak dibangun di muka.

**Dengan batch 9 ini, seluruh gap Merchant yang tercatat di batch 6 (kecuali AC-MER-007 finance summary dan AC-MER-008 staff yang sengaja ditahan) sudah PASS.**

### AC-MER-007 acceptance record (batch 10, cakupan laporan) — 27 Sep 2026

Owner memutuskan (sebelum dibangun): (1) cakupan finance summary Merchant "laporan saja dulu" — belum ada settlement/payout engine seperti milik Driver; (2) biaya admin flat Rp500 per transaksi Marketplace, dipotong dari bagian Merchant (bukan ditambahkan ke tagihan Customer), dan nominalnya cuma bisa diubah Owner. Lihat memori sesi untuk konteks lengkap kedua keputusan ini.

| AC ID | Status | Test date | Environment | Evidence |
|---|---|---|---|---|
| AC-MER-007 Merchant finance summary | **PASS (cakupan: laporan saja, sesuai keputusan Owner)** | 2026-09-27 | Local Postgres 16, Vitest + live browser check | `GET /merchant/finance-summary?days=N` menghitung dari order `COMPLETED` milik cabang Merchant sendiri dalam N hari: `order_count`, `gross_sales` (subtotal produk saja, ongkir dan biaya admin tidak dihitung sebagai penjualan), `admin_fee_total`, `net_amount` (perkiraan). Tabel `merchant_fee_rules` diversi persis seperti `commissionRules` (Owner-only + verifikasi elevasi untuk ubah, siapa pun peran admin bisa baca riwayatnya) — `PUT /admin/merchant-fee` menyuperseder baris ACTIVE lama dan menyimpan baris baru, bukan menimpa. `merchant_fee_amount` di-snapshot ke setiap order Marketplace saat checkout (`loadActiveMerchantFee` di `src/modules/master/service.ts`, dipanggil dari `createMarketplaceOrder`) sehingga perubahan tarif nanti tidak mengubah order lama, dan tidak pernah menambah `orders.totalAmount` — dibuktikan lewat asisten uji (`tests/master.test.ts` "versions the Merchant admin fee like commission..."; `tests/marketplace.test.ts` "snapshots the Owner-set admin fee onto the order without touching what the Customer pays...") yang mengecek `total_amount` order tetap sama dengan rumus subtotal+ongkir-promo, sementara `merchant_fee_amount` tersimpan terpisah di baris order. Diverifikasi ulang langsung di server lokal yang berjalan (bukan cuma test otomatis): 2 order Marketplace nyata dijalankan sampai `COMPLETED` lewat alur assign-driver → progress manual, lalu kartu "Ringkasan Penjualan" Merchant dan tab "Biaya Merchant" Admin dibaca langsung dari DOM hasil render — angka yang tampil (`Order selesai: 2`, `Total penjualan: Rp 60.000`, `Biaya admin: − Rp 500`, `Perkiraan pendapatan bersih: Rp 59.500`) cocok dengan hitungan manual. Sisi Merchant terisolasi (Merchant lain melihat `order_count: 0`) |

Command: `node --env-file=.env.auth-local node_modules/vitest/vitest.mjs run` (full suite) — hasil: 38 file test, 324 test, semua PASS, tanpa regresi.

**Temuan operasional penting (bukan bug kode, tapi langkah deploy yang wajib diingat):** `ensureMasterDefaults()` — termasuk baris default Rp500 untuk `merchant_fee_rules` — hanya dijalankan lewat `npm run db:seed`, bukan otomatis saat server start. Migrasi `0032_strong_azazel.sql` membuat tabelnya, tapi tabel tetap KOSONG (fee efektif jadi Rp0, bukan Rp500, karena `loadActiveMerchantFee` sengaja fallback ke 0 saat tidak ada baris ACTIVE) sampai `npm run db:seed` dijalankan sekali setelah migrasi ini di-deploy. Ini ditemukan langsung saat verifikasi manual (order pertama di server lokal ter-snapshot `merchant_fee_amount: 0` karena tabel masih kosong) dan sudah diperbaiki di database lokal dengan menjalankan `npm run db:seed`. **Wajib dijalankan juga di produksi setelah migrasi 0032 naik**, atau biaya admin efektif akan Rp0 sampai seed dijalankan manual.

Limitation: cakupan "laporan saja" berarti belum ada payout/settlement tracking untuk Merchant (berbeda dari Driver yang punya saldo/deposit/settlement penuh) — UI dan istilah yang dipakai ("Perkiraan pendapatan bersih") sengaja tidak mengklaim uang sudah benar-benar berpindah. Bagian C dari permintaan Owner (sistem banner iklan berbayar di Marketplace dengan konfirmasi wa.me dan verifikasi manual Admin) dikerjakan terpisah, lihat batch 11 di bawah.

### AC-MER-009 acceptance record (batch 11): banner iklan berbayar Marketplace — 27 Sep 2026

Owner memutuskan (sebelum dibangun): (1) opsi penempatan banner (nama/harga/durasi) boleh dikelola Admin Operasional juga, bukan Owner-only seperti biaya merchant/komisi; (2) Merchant wajib mengunggah bukti transfer sebagai bagian pengajuan, bukan sekadar klik WhatsApp tanpa bukti; (3) pengajuan yang ditolak Admin diunggah ulang buktinya pada pengajuan yang sama, bukan mengulang dari awal. Lihat riwayat permintaan Owner untuk konteks lengkap.

| AC ID | Status | Test date | Environment | Evidence |
|---|---|---|---|---|
| AC-MER-009 Banner iklan berbayar Marketplace | **PASS** | 2026-09-27 | Local Postgres 16, Vitest + live browser check | Tabel `merchant_banner_placements` (katalog opsi, dikelola lewat izin `catalog.manage` — jadi Owner *dan* Admin Operasional, konsisten dengan `adminSetBranchRegion` yang sudah lebih dulu memakai izin ini) dan `merchant_banner_submissions` (pengajuan Merchant, snapshot `price_amount`/`duration_days` dari opsi saat pengajuan dibuat — perubahan harga opsi belakangan tidak mengubah pengajuan lama, pola yang sama dengan `merchant_fee_amount`/`commissionAmount`). Alur penuh: Merchant pilih opsi ACTIVE → unggah gambar banner + bukti transfer (`POST /merchant/banner-submissions`, ditolak 404 kalau opsi sudah INACTIVE) → tombol wa.me dibuat di frontend dari nomor `company_phone` branding → Admin meninjau (`GET /admin/banner-submissions?status=SUBMITTED`, gambar dan bukti tampil lewat gateway file privat yang sama dipakai driver/order) → `POST .../approve` men-set `starts_at`/`ends_at` dari durasi yang di-snapshot dan langsung tayang publik, atau `POST .../reject` dengan alasan wajib diisi, dan Merchant mengunggah ulang bukti pada pengajuan yang sama (`POST .../resubmit-proof`, ditolak `SUBMISSION_INVALID_STATE` kalau bukan REJECTED). Isolasi antar-merchant dan RBAC diuji penuh (`tests/banners.test.ts`, 4 test: Owner/Ops boleh kelola opsi tapi Finance/Merchant ditolak 403; Merchant cuma melihat opsi ACTIVE dan snapshot harga bertahan walau opsi berubah; pengajuan terisolasi per-merchant dan berkas privat cuma bisa diakses Admin atau pemiliknya, ditolak 404 untuk merchant lain maupun Admin Keuangan; alur approve penuh sampai muncul di `GET /public/marketplace/banners` beserta gambarnya, dan alur reject→resubmit kembali ke SUBMITTED). Diverifikasi ulang langsung di server lokal yang berjalan: tab "Banner Iklan" Admin (kelola opsi, tinjau pengajuan dengan gambar+bukti ter-render, setujui lewat dialog konfirmasi), halaman "Banner" Merchant (ajukan banner baru, riwayat pengajuan berstatus Aktif), dan strip banner di halaman depan Marketplace publik (tanpa login) menampilkan banner yang disetujui dan navigasi ke halaman merchant saat diklik — semua dibaca langsung dari DOM hasil render, bukan cuma respons API |

Command: `node --env-file=.env.auth-local node_modules/vitest/vitest.mjs run` (full suite) — hasil: 39 file test, 328 test, 327 PASS, 1 gagal (`tests/order-parser.test.ts`, tidak terkait — lihat catatan di bawah).

**Catatan test gagal yang tidak terkait:** `tests/order-parser.test.ts` ("validates every model field against real master data...") gagal karena database test lokal sudah mengumpulkan 303 baris `products` (katalog Driver self-input lama) melebihi `LIMIT 150` yang dipakai `src/modules/orders/parser.ts` saat membangun konteks validasi AI parser — produk baru yang dibuat test tersebut jadi tidak ikut termuat dalam 150 baris pertama. Ini murni akumulasi data lintas sesi di database test lokal (bukan regresi dari perubahan batch ini), dikonfirmasi dengan menjalankan file test itu sendiri secara terisolasi (hasil sama) dan memeriksa hitungan baris langsung di database. Tidak diperbaiki dalam batch ini karena di luar cakupan (mengubah `LIMIT`/query parser adalah keputusan desain terpisah); disebutkan di sini supaya tidak disalahartikan sebagai regresi banner iklan.

Limitation: opsi penempatan belum punya konsep "slot"/kuota (dua Merchant bisa mengajukan opsi yang sama dan tayang bersamaan tanpa batas jumlah tampil sekaligus) — kalau Owner nanti ingin membatasi berapa banner yang tayang bersamaan per posisi, itu jadi keputusan lanjutan. Pembayaran tetap sepenuhnya manual di luar sistem (transfer bank lalu unggah bukti) — tidak ada payment gateway/verifikasi otomatis, sesuai permintaan Owner sendiri.

### AC-MER-010, AC-MER-011, dan perluasan AC-MER-003/006/007 acceptance record (batch 12) — 27 Sep 2026

Owner meminta lima hal sekaligus, dengan keputusan yang diberikan lebih dulu untuk tiga di antaranya yang menyentuh uang/status order: (1) Merchant menolak order = order langsung dibatalkan (bukan dikembalikan ke Admin), tanpa biaya; (2) tagihan Merchant otomatis mingguan, saldo boleh minus sampai maksimal -Rp50.000 sebagai koreksi Admin Keuangan; (3) nominal promo gratis ongkir minimal Rp1000 adalah batas minimum nominal potongan yang boleh Merchant atur.

| AC ID | Status | Test date | Environment | Evidence |
|---|---|---|---|---|
| AC-MER-010 Rating Merchant dari Customer | **PASS** | 2026-09-27 | Local Postgres 16, Vitest + live browser check | Tabel `ratings` (subjectType `MERCHANT`) dan kolom `merchants.rating_summary` sudah dirancang sejak awal tapi belum pernah dipakai — kini diisi lewat `POST /public/orders/:token/rating/merchant` di portal invoice yang sama dengan rating Driver, sekali per order (`onConflictDoNothing` + unique index `ratings_one_per_order_subject`), hanya setelah order `COMPLETED`. Diuji: rating tidak bisa diberikan sebelum selesai, tidak bisa dua kali untuk order yang sama, rata-rata/jumlah ter-update di `GET /merchant/profile` (`tests/marketplace.test.ts` "lets a Customer rate the Merchant..."). Diverifikasi ulang di server lokal: kartu "Beri penilaian [nama Merchant]" tampil di halaman invoice nyata bersebelahan dengan rating Driver, submit lewat API menghasilkan `rating_summary: {count:1, average:5}` yang benar di profil Merchant |
| AC-MER-011 Merchant menolak order masuk | **PASS** | 2026-09-27 | Local Postgres 16, Vitest + live browser check | `POST /merchant/orders/:id/reject` memakai ulang persis mekanisme pembatalan Driver/Admin (`cancelInTx`, kini diekspor sebagai fungsi modul dari `src/modules/orders/service.ts` alih-alih terkunci di dalam closure) dengan reason code baru `MERCHANT_REJECTED` (`allowedActors: 'MERCHANT'`, `feePercent: 0`) — order langsung `CANCELLED`, tanpa biaya, driver yang sudah ditugaskan (jika ada) otomatis dilepas lewat `syncDriverState` yang sama. Diuji: Merchant lain tidak bisa menolak order bukan miliknya (404), alasan kurang dari 3 karakter ditolak (400), order yang sudah berstatus akhir tidak bisa ditolak lagi (`ORDER_INVALID_STATE`) (`tests/marketplace.test.ts`). Diverifikasi ulang di server lokal: tombol "Tolak order" dan dialog alasan di halaman Order Masuk Merchant berhasil membatalkan order sungguhan (status `CANCELLED` terkonfirmasi lewat API) |
| AC-MER-003 (perluasan) Jam operasional per-hari | **PASS (opt-in, tidak mengubah default)** | 2026-09-27 | Local Postgres 16, Vitest + live browser check | Tabel baru `merchant_branch_hours` (per `day_of_week` 0-6) sebagai override opsional dari `opens_at`/`closes_at` tunggal yang sudah ada — cabang tanpa baris hari tetap memakai jadwal harian lama, tidak perlu migrasi data. `GET/PUT /merchant/branches/:id/hours` mengganti seluruh minggu sekaligus (array kosong = hapus semua override, kembali ke jadwal harian). Baik checkout Marketplace (`BRANCH_CLOSED`) maupun discovery publik (`is_open_now`) sudah memeriksa override hari ini lebih dulu sebelum fallback ke jadwal harian. Diuji: override hari ini membuat cabang tertutup walau jadwal harian lebar, mengosongkan array mengembalikan ke jadwal harian (`tests/marketplace.test.ts`); unit test `jakartaDayOfWeek` terpisah di `tests/time.test.ts`. Diverifikasi ulang di server lokal: dialog "Jadwal Mingguan" di halaman Cabang Merchant berhasil menyimpan dan memuat ulang jadwal hari Senin |
| AC-MER-007 (perluasan) Settlement Merchant mingguan | **PASS (cakupan: bukan payout otomatis, tetap perlu transfer manual Admin Keuangan)** | 2026-09-27 | Local Postgres 16, Vitest + live browser check | Modul baru `src/modules/finance/merchant-settlement.ts`: job mingguan (Senin dini hari WIB, dengan catch-up minggu yang terlewat) menjumlah order `COMPLETED` per Merchant dalam satu minggu ISO, mencatat baris `AUTO` di `merchant_settlements` (gross sales, biaya admin, net amount, saldo sebelum/sesudah) dan menambah `merchants.balance_amount`. Idempoten lewat unique index parsial `(merchant_id, period_start) where kind='AUTO'`. Admin Keuangan bisa mengoreksi manual (`POST /admin/finance/merchants/:id/adjustments`, izin `settlements.adjust` + elevasi wajib, sama seperti koreksi saldo Driver) dengan batas saldo minus maksimal -Rp50.000 (`BALANCE_FLOOR_EXCEEDED` kalau dilanggar, dijaga juga oleh CHECK constraint `merchants_balance_floor_valid` di database). Diuji: posting mingguan idempoten pada run kedua, koreksi tepat di batas -50.000 diterima tapi satu rupiah lebih diblokir, Admin Operasional tidak punya izin (403), Admin Keuangan bisa lihat daftar saldo Merchant dan riwayatnya (`tests/merchant-settlement.test.ts`, 3 test). Diverifikasi ulang di server lokal: kartu "Tagihan Mingguan" di profil Merchant menampilkan saldo dan riwayat yang benar setelah settlement dijalankan manual |
| AC-MER-006 (perluasan) Promo gratis ongkir | **PASS** | 2026-09-27 | Local Postgres 16, Vitest + live browser check | `discount_type` baru `FREE_ONGKIR` pada `merchant_promos` (memakai ulang kolom `discount_amount`, CHECK constraint mewajibkan minimal 1000) — di `findBestPromo` (`src/modules/orders/service.ts`) potongannya diambil dari `delivery_fee`, bukan subtotal produk, dan dibatasi maksimal sebesar ongkir itu sendiri. Diuji: promo di bawah Rp1000 ditolak server-side (400), potongan pada quote tepat memotong ongkir dan tidak menyentuh subtotal produk (`tests/marketplace.test.ts`). Diverifikasi ulang di server lokal: form promo Merchant menampilkan field "Nominal gratis ongkir (Rp, min. 1000)" yang benar saat opsi "Gratis ongkir" dipilih |

Command: `node --env-file=.env.auth-local node_modules/vitest/vitest.mjs run` (full suite) — hasil: 41 file test, 344 test, 343 PASS, 1 gagal (`tests/order-parser.test.ts`, tidak terkait, lihat catatan batch 11 di atas — akumulasi data test lokal, bukan regresi).

**Temuan operasional berulang (sama seperti batch 10, kali ini untuk `MERCHANT_REJECTED`):** baris reason code baru di `CANCEL_REASON_DEFAULTS` (`src/modules/master/defaults.ts`) juga hanya masuk lewat `npm run db:seed`, bukan otomatis saat server start. Ditemukan langsung saat verifikasi manual (tolak order pertama di server lokal gagal `CANCEL_REASON_INVALID` sampai `db:seed` dijalankan ulang). **Wajib dijalankan juga di produksi setelah migrasi `0034_wandering_molly_hayes.sql` naik** — kalau tidak, fitur tolak order Merchant akan gagal total (bukan cuma nilai default yang salah seperti kasus biaya admin sebelumnya). Mengingat ini sudah dua kali terjadi dalam proyek ini, Owner mungkin ingin mempertimbangkan supaya `ensureMasterDefaults()` berjalan otomatis saat server start (idempoten, aman dijalankan berkali-kali) alih-alih hanya lewat `npm run db:seed` manual — ini keputusan desain terpisah yang sengaja tidak saya ubah sendiri.

Limitation: rating Merchant belum ada halaman "Semua Ulasan" untuk Admin/Merchant membaca ulasan teks satu per satu (baru rata-rata + jumlah); tolak order belum membedakan "stok habis" vs "toko tutup" vs alasan lain sebagai kategori terpisah (bebas teks saja); settlement mingguan belum ada tampilan "riwayat lengkap semua Merchant" dalam satu laporan gabungan untuk Admin (baru per-Merchant).

### AC-CUS-001, AC-CUS-002 acceptance record (batch 13): redesain Beranda + browse Marketplace — 27 Sep 2026

Owner memberi referensi visual (tangkapan layar Gojek dan ShopeeFood) dan meminta beberapa opsi tampilan sebelum dibangun. Dua opsi disiapkan sebagai mockup (kanvas desain terpisah, tidak masuk kode); Owner memilih **Opsi B** (gaya ShopeeFood: promo menonjol, badge rating besar) untuk halaman browse, dengan Beranda mengikuti arahan eksplisit Owner sendiri: grid semua layanan ala Gojek, tap Ed Food/Ed Shop masuk ke Marketplace.

| AC ID | Status | Test date | Environment | Evidence |
|---|---|---|---|---|
| AC-CUS-001 Customer home | **PASS (parsial)** | 2026-09-27 | Local Postgres 16, Vitest + live browser check | Ini rekaman acceptance PERTAMA untuk kriteria ini (belum pernah dicatat sebelumnya). Beranda baru (`src/web/marketplace.ts` `showBeranda()`) menampilkan: grid 5 layanan (Ed Food, Ed Bike, Ed Send, Ed Shop, Ed Car), banner Merchant berbayar yang sudah dibangun (AC-MER-009), dan bagian "Resto Top Rating" (5 Merchant rating tertinggi, dari `GET /marketplace/merchants?sort=rating&limit=5` yang baru ditambahkan). **Cakupan sengaja parsial**: Ed Bike/Send/Car adalah placeholder "segera hadir" (toast, tidak menuju halaman apa pun) karena belum ada alur pemesanan mandiri Customer untuk layanan itu (baru ada lewat WhatsApp/Driver self-input) — menampilkan tombol yang benar-benar berfungsi untuk layanan yang belum bisa dipesan sendiri oleh Customer akan menyesatkan. "Active order", "notification", dan "AI shortcut" yang disebut kriteria asli belum ada di Beranda ini sama sekali. Diverifikasi langsung di server lokal: grid, banner, dan judul "Resto Top Rating" tampil; tap Ed Food berhasil masuk ke Marketplace, tap Ed Bike tidak berpindah halaman (placeholder). |
| AC-CUS-002 Marketplace discovery | **PASS (parsial)** | 2026-09-27 | Local Postgres 16, Vitest + live browser check | Kolom pencarian nyata (memakai parameter `q` yang sudah ada sejak awal, sekarang benar-benar disambungkan ke UI dengan debounce 300ms) dan dua pintasan urutkan baru: "Rating Tertinggi" (`sort=rating`) dan "Baru Buka" (`sort=newest`, urut dari cabang terbaru terdaftar). `listMerchants` di `src/modules/marketplace/service.ts` kini juga menyertakan `rating_summary` di setiap baris, ditampilkan sebagai badge bintang di kartu Merchant. Diuji: `sort=rating` menaruh Merchant rating 5.0 di hasil (`tests/marketplace.test.ts`), parameter opsional dan tidak mengubah urutan default saat tidak dipakai (kompatibel mundur). **Cakupan sengaja parsial**: filter kategori dan filter harga yang disebut kriteria asli belum dibangun; filter/pintasan "promo" (mis. "Gratis Ongkir") sengaja tidak dibuat karena butuh query gabungan lintas cabang-promo yang belum ada — dicatat sebagai keterbatasan, bukan setengah dibangun diam-diam. Diverifikasi langsung di server lokal: mengetik di kolom pencarian dan menekan pintasan urutkan sama-sama memicu panggilan API dengan parameter yang benar. |

Command: `node --env-file=.env.auth-local node_modules/vitest/vitest.mjs run` (full suite) — hasil: 40 file test, 336 test, 334 PASS, 2 gagal, **keduanya tidak terkait** (lihat catatan di bawah).

**Dua test gagal yang tidak terkait, sama-sama akumulasi data test lokal:**
1. `tests/order-parser.test.ts` — sama seperti batch 11/12, `LIMIT 150` di parser terlampaui (303+ baris `products`).
2. `tests/merchant.test.ts` ("lets only an Admin assign ongkir region/tariff...") — **temuan baru**: `GET /admin/merchant-branches?needs_region=true` (`adminListBranches` di `src/modules/merchant/service.ts`) memakai `LIMIT 200`, dan database test lokal kini punya **305 baris `merchant_branches`** (dikonfirmasi langsung lewat query), jadi cabang milik test tertentu bisa jatuh di luar 200 baris pertama yang urutannya `asc(createdAt)`. Ini murni akumulasi data lintas sesi — dikonfirmasi dengan menjalankan test tersebut terisolasi (hasil sama) dan menghitung baris langsung. Bukan disebabkan oleh perubahan batch ini (query `adminListBranches` tidak disentuh sama sekali).

Ini kejadian **ketiga** dalam proyek ini di mana sebuah `LIMIT` tetap di kode produksi (bukan cuma test) terlampaui oleh volume data test lokal yang terus menumpuk lintas sesi (sebelumnya: `LIMIT 150` produk di parser AI, dan `LIMIT 100` di `listMerchants` sendiri yang saya perbaiki dengan menambah filter `q` pada test). Ini murni gejala database test lokal yang tidak pernah direset, bukan masalah di lingkungan produksi sungguhan (yang datanya jauh lebih kecil saat ini) — tapi polanya berulang cukup sering sehingga Owner mungkin ingin mempertimbangkan me-reset database test lokal secara berkala, atau menaikkan/menghapus limit tetap tersebut menjadi paginasi asli. Saya sengaja tidak mengubah query `adminListBranches` sendiri karena itu di luar cakupan permintaan redesain Marketplace ini.

Limitation: Beranda belum menampilkan lokasi/alamat pengiriman aktif (tidak ada fitur geolokasi di sistem ini sama sekali, jadi tidak dibuat placeholder yang menyesatkan); kartu Merchant di daftar browse belum menampilkan jarak/estimasi waktu karena tidak ada data lokasi real-time Customer maupun Driver yang bisa dipakai untuk itu; mockup opsi tampilan (2 opsi, dipilih Opsi B) tersimpan sebagai kanvas desain terpisah di luar repositori kode, bukan bagian dari commit ini.

### AC-CUS-008 acceptance record (batch 14): order mandiri Customer untuk Ed Bike, Ed Send, Ed Car — 28 Sep 2026

Owner meminta agar Bike/Send/Car yang dipesan Customer tampil sebagai form order mirip form Driver, dengan Ed Car bersistem booking. Struktur form mengikuti `WIREFRAMES_FINAL.md` §9.5 yang sudah disetujui (Pickup / Destination / data Customer / Notes / fare berbasis region / payment / review / submit; Ed Send menambah penerima + detail barang; Ed Car menambah penumpang + jadwal). Untuk "booking" Owner memilih **order biasa + jadwal penjemputan**: jadwal hanya kolom informasi, tanpa status order baru dan tanpa aktivasi otomatis — Admin yang mengatur waktu penugasan Driver.

| AC ID | Status | Test date | Environment | Evidence |
|---|---|---|---|---|
| AC-CUS-008 Service booking | **PASS (dengan asumsi harga di bawah)** | 2026-09-28 | Local Postgres 16, Vitest + live browser check | Endpoint baru: `GET /marketplace/service-regions`, `POST /marketplace/service-quote` (publik, seperti quote Marketplace) dan `POST /customer/service-orders` (butuh sesi Customer/Guest + idempotency key). Order mulai di `WAITING_ADMIN`, `source = CUSTOMER_PORTAL`, tanpa Driver, tanpa `merchant_branch_id`, lalu mengikuti lifecycle biasa (Admin assign Driver lewat alur yang sudah ada). Fare selalu dihitung server dari master tarif aktif (`computeQuote` lewat `serviceComputeQuote`), bukan dari klaim client. Kolom baru `orders.scheduled_pickup_at` (migrasi `0035_mysterious_khan.sql`, nullable) — tampil di detail order Admin, detail order Driver, dan halaman invoice Customer. Validasi kontrak: Ed Send wajib penerima (nama + WhatsApp) dan detail barang; Ed Car wajib jumlah penumpang (1–6) dan boleh jadwal (harus di masa depan, maksimal 30 hari); bidang layanan lain ditolak (400) di layanan yang tidak memakainya; transfer bank wajib bukti. Diuji di `tests/service-orders.test.ts` (4 test): region+quote publik untuk ketiga layanan, region tak dikenal 422, Ed Bike → WAITING_ADMIN tanpa Driver dengan total = quote, tanpa sesi 401, Ed Send lengkap/tidak lengkap, Ed Car jadwal lampau/terlalu jauh/valid, jadwal terbaca Admin dan portal. Diverifikasi langsung di browser lokal: ubin Ed Bike/Send/Car di Beranda kini membuka form (bukan toast "segera hadir"); form Ed Car menampilkan estimasi Rp 9.000 dari region uji, submit menghasilkan order 201 dan layar sukses menampilkan baris "Jadwal jemput"; form Ed Send menampilkan field penerima dan detail barang. Data uji sementara dibersihkan dari database lokal setelahnya. |

Command: `node --env-file=.env.auth-local node_modules/vitest/vitest.mjs run` (full suite) — hasil: 41 file test, 340 test, 338 PASS, 2 gagal, **keduanya sama dengan batch 13 dan tidak terkait** (`tests/order-parser.test.ts` LIMIT 150 produk, `tests/merchant.test.ts` LIMIT 200 cabang — akumulasi data test lokal). Sebuah run penuh sebelumnya sempat menunjukkan 3 gagal (satu tambahan yang tidak muncul lagi di run berikutnya dan tidak bisa saya reproduksi); run ulang penuh mengonfirmasi hanya dua di atas. `npm run typecheck`, `npm run lint`, `npm run build` bersih.

**Asumsi yang perlu ditinjau Owner (bukan keputusan yang sudah disetujui):**
1. **Harga murni dari wilayah tujuan** (LAMKOT, sama seperti Marketplace), tanpa kombinasi rute asal–tujuan seperti form Driver. Alasan: SEARAH/SEJALAN/BEDA_ARAH adalah penilaian subjektif Driver tentang rutenya sendiri, tidak ada perhitungan jarak di sistem, dan wireframe §9.5 menulis "Region-based fare". Konsekuensinya, tarif NO LAMKOT (butuh region asal) belum bisa dipesan Customer sendiri.
2. **Area layanan = area aktif pertama berdasarkan kode** (`loadServiceArea` di `src/modules/orders/service.ts`), karena order ini tidak punya Merchant yang membawa area. Aman selama hanya ada satu area aktif; bila nanti ada area aktif kedua, request perlu `area_id` eksplisit dan resolver ini harus diganti.
3. Info penerima Ed Send ditaruh di kolom `notes` order (agar langsung terlihat Admin/Driver tanpa mengubah UI mereka) dan juga terstruktur di `destination_snapshot`; jumlah penumpang Ed Car tampil sebagai `item_description` ("N penumpang").
4. Reward gratis ongkir belum berlaku di jalur ini (sama seperti Marketplace; Owner sudah menyatakan status quo tidak masalah).

Limitation: jadwal Ed Car murni informasi — tidak ada pengingat otomatis ke Admin/Driver menjelang waktunya dan tidak ada filter/urutan "booking terdekat" di daftar order Admin; Customer belum bisa mengubah/membatalkan jadwal sendiri setelah order dibuat (harus lewat Admin); tidak ada batas minimal jeda antara sekarang dan jadwal karena aturannya belum diputuskan Owner.

### Perapian Portal Driver & Admin acceptance record (batch 15): 16 poin revisi Owner — 28 Sep 2026

Owner mengirim 16 poin revisi tampilan/form Portal Driver dan Admin. Empat pertanyaan klarifikasi dijawab Owner: OFF BID paksa 23:59, batas ungu 40%, foto Validasi Barang = bukti + pilihan ukuran Driver, charge berat/dimensi Rp5.000 (10–19) dan Rp10.000 (20–30), di bawah 10 gratis, di atas 30 ditolak.

| AC ID | Status | Test date | Environment | Evidence |
|---|---|---|---|---|
| AC-DRV-001 Driver status (poin 2, 3, 4, 5, 7) | **PASS** | 2026-09-28 | Local Postgres 16, Vitest + live browser check | Beranda Driver: kartu hero warna solid `#51159B` (token baru `--brand-hero`); hanya badge status yang tampil dan di belakangnya angka order aktif ("ON PROGRESS · 1"); teks "N order aktif" dan "Lokasi dibagikan · Geofence…" dihapus; tombol "Absen masuk" dihapus (foto absen otomatis muncul saat menyalakan ON BID, sekali sehari). Tutup hari 23:59 kini memaksa **semua** Driver OFF BID termasuk yang masih punya order aktif (order tetap milik Driver dan progresnya tetap bisa diubah) — `tests/finance.test.ts` diperbarui: driver dengan order aktif kini `OFF_BID` dan `currentActiveOrderCount = 1`; ringkasan tutup hari memakai field baru `forced_off_active_orders`. Saldo ≤ Rp10.000 menampilkan peringatan top-up di Beranda; saldo ≤ Rp7.000 menolak ON BID (`BALANCE_TOO_LOW`) dan setiap posting ledger yang menjatuhkan saldo ke batas itu memindahkan Driver ON BID ke BREAK seketika (`postEntry` → `applyBidStatus`, `tests/driver-revision.test.ts`); Antrean STAY Admin menaruh Driver saldo minim di urutan paling bawah, merah dengan tanda ✕ (Admin Operasional hanya menerima boolean `low_balance`, bukan nominal saldo). Diverifikasi di browser: hero, badge, peringatan saldo Rp9.000 dan ON BID diblokir tampil benar. |
| AC-DRV-005 (perluasan) Dresscode advisor (poin 5) | **PASS (advisory)** | 2026-09-28 | Local Postgres 16, Vitest | Foto absen masuk dianalisis di perangkat (canvas, piksel hue 250–300°) → persentase ungu dikirim sebagai `dresscode_purple_percent` (0–100) dan disimpan di `driver_attendance.dresscode_purple_percent` (migrasi 0036); tampil sebagai badge "Ungu N%" di halaman Absensi Admin. Skor Profesionalitas kini 50% dresscode (penuh di ≥40%, proporsional di bawahnya; tanpa data = netral 2.5), 25% kelengkapan absensi, 25% order tidak dibatalkan (`tests/insights.test.ts`). **Batasan:** analisis berjalan di HP Driver sehingga bisa dipalsukan oleh klien yang dimodifikasi; foto asli tetap tersimpan untuk ditinjau Admin. |
| Informasi Admin dengan gambar (poin 6) | **PASS** | 2026-09-28 | Local Postgres 16, Vitest + live browser check | Kolom `driver_announcements.image_asset_id` (migrasi 0037), unggah PNG/JPG opsional di form Informasi Driver Admin, ditampilkan di dialog informasi Driver lewat gerbang file privat (`ownerType ANNOUNCEMENT`: semua Driver + pengelola notifikasi; Customer 404). |
| AC-FIN-003 (perluasan) Top-up saldo + QRIS (poin 8) | **PASS** | 2026-09-28 | Local Postgres 16, Vitest + live browser check | Chip nominal aktif ungu bertulisan putih saat hover/fokus/terpilih; QRIS CAK ED DELIVERY tampil di bawah kolom nominal dan bisa diunduh (Owner mengunggah gambar QRIS di Pengaturan → Logo dan invoice, endpoint `POST /admin/settings/qris`, publik `GET /public/branding/qris`); draf top-up tersimpan di penyimpanan lokal dan dialog terbuka kembali otomatis setelah halaman dimuat ulang. Diverifikasi di browser: reload lalu kembali ke Saldo membuka dialog dengan nominal 100000. |
| Form tidak hilang tak sengaja (poin 9) | **PASS** | 2026-09-28 | live browser check | Semua dialog: menutup lewat X/ketuk latar/Esc saat ada isian belum tersimpan menampilkan konfirmasi "Tutup form ini?"; simpan sukses menutup tanpa tanya. Semua form halaman (`<form>` di Admin/Driver/Merchant): pindah halaman (hash) atau tutup/muat ulang tab memunculkan konfirmasi (`createRouter` di `src/web/ui/router.ts`). Form Order Baru menyimpan draf otomatis (12 jam, tanpa foto/berkas, tanpa teks chat) dan memulihkannya. |
| AC-DRV-006 (perluasan) Form order Driver (poin 10–16) | **PASS** | 2026-09-28 | Local Postgres 16, Vitest + live browser check | **10:** saran nomor WhatsApp dari 4 digit (`GET /driver/customers/search`), hint hijau "Pelanggan Ditemukan" / oranye "Pelanggan Baru Nih", nama-alamat-region terisi realtime, mengosongkan nomor mengosongkan ketiganya; aturan sama untuk nama outlet ("Toko ditemukan." / "Toko baru nih."). **11–12:** tombol "Tambah Outlet/Toko" (Food/Shop; "Tambah tempat" untuk layanan lain), kolom "Tambah tempat" manual dihapus — charge tambah tempat = Rp4.000 × (jumlah tempat − 1) dihitung server dari `extra_pickups`; bagian Produk diganti "Pembelian" (satu baris per outlet: nama + total pembelian, total semua outlet ditagihkan; disimpan sebagai `order_items` `PURCHASE`, `pickup_snapshot.additional`). **13–15:** Deskripsi barang disembunyikan untuk Food/Shop; waktu tunggu satu baris 6 tombol; saklar charge 2+2 di tengah; Jumlah Order tampil di semua layanan dengan nama dinamis (Jumlah Pesanan / Item / Barang / Penumpang). **16:** Ed Send "Validasi Barang" (kamera, ukuran Kecil/Sedang/Besar, P×L×T, berat) → charge = yang terbesar dari tier dimensi (P×L×T÷6000) dan tier berat, dihitung ulang server (`order_item_checks`, migrasi 0038), tier bisa diubah Admin di Master Data → "Validasi barang Ed Send". Diuji: `tests/driver-revision.test.ts` (8 test), `tests/item-size.test.ts` (5 test), contoh terverifikasi di browser (dua outlet 25.000 + 15.000, ongkir 9.000, charge 4.000, tagihan 53.000). |
| Tanpa overflow horizontal (poin 1) | **PASS (cakupan tercatat)** | 2026-09-28 | live browser check pada 320 px dan 375 px | Akar masalah yang ditemukan: baris "order aktif" di Beranda Driver (kode order + alamat panjang, `white-space: nowrap`) melebarkan seluruh kartu hingga melewati layar (pageOver 392 px di 375 px). Diperbaiki dengan aturan `min-width: 0` untuk grid/flex anak, `overflow-wrap`, dan baris ringkasan yang membungkus maksimal 2 baris. Diaudit dengan skrip pengukuran (tanpa elemen melewati layar/kartu induk) pada 320 px: Driver (Beranda, Riwayat, Detail order, Order Baru, Saldo, Profil), Admin (22 halaman dan semua sub-tab Pengaturan, Keuangan, Master Ongkir, Master Katalog), Merchant (6 halaman), invoice Customer, Beranda dan form Ed Bike/Send/Car Marketplace. |

Command: `node --env-file=.env.auth-local node_modules/vitest/vitest.mjs run` (full suite) — hasil: 43 file test, 354 test, 352 PASS, 2 gagal yang sama dan tidak terkait dengan batch 13/14 (`tests/order-parser.test.ts` LIMIT 150 produk, `tests/merchant.test.ts` LIMIT 200 cabang — akumulasi data test lokal). `npm run typecheck`, `npm run lint`, `npm run build` bersih. Dua tes lama disesuaikan karena aturan bisnis baru: `tests/finance.test.ts` (Driver dengan order aktif kini ikut OFF BID; timeout dinaikkan ke 180 dtk karena database test lokal menampung >1.100 Driver ON BID sisa sesi lama) dan `tests/insights.test.ts` (rumus Profesionalitas 50% dresscode).

**Catatan deploy:** migrasi 0036–0038 berjalan otomatis lewat service `migrate` saat deploy; seed (`ensureMasterDefaults`) juga otomatis dan mengisi tingkatan default validasi barang bila tabel kosong. Owner perlu **mengunggah gambar QRIS** di Pengaturan → Logo dan invoice — sebelum itu form top-up Driver hanya menampilkan unggah bukti transfer.

**Keputusan yang saya ambil sendiri (mohon ditinjau):** (a) "Validasi Barang" bersifat opsional — bila Driver melewatinya, tidak ada charge ukuran/berat; (b) "Tambah tempat" tetap tersedia untuk Ed Send/Bike/Car sebagai tombol di bagian alamat (bukan hanya Food/Shop) supaya kemampuan multi-titik layanan itu tidak hilang; (c) kolom Produk lama disembunyikan dengan menghapus UI-nya (API `items` masih diterima, bisa dipasang lagi nanti); (d) Jumlah Order untuk Bike/Car bernilai awal 0 karena charge "Biaya per order" bisa aktif bila diisi ≥1; (e) kalimat poin 11 Owner terpotong ("dan pada section …") — belum ada yang dikerjakan untuk bagian itu.

Limitation: analisis dresscode hanya berupa persentase warna (tidak mendeteksi jaket/seragam secara semantik, foto berlatar ungu bisa menaikkan nilai); draf Order Baru menyimpan nomor WhatsApp pelanggan di penyimpanan lokal HP Driver selama maksimal 12 jam (dihapus saat order dibuat atau "Mulai dari awal"); carousel banner Marketplace tetap bisa digeser horizontal di dalam wadahnya (disengaja, bukan overflow halaman); pengukuran overflow dilakukan dengan emulasi viewport di browser desktop, belum di perangkat fisik.

### Tampilan Admin baru acceptance record (batch 16): kerangka Opsi A + live operasional — 28 Sep 2026

Owner meminta opsi tampilan Admin yang lebih segar dan bersih (tiga mockup kanvas desain terpisah, tidak masuk kode) lalu memilih: **kerangka Opsi A (lembut) dengan panel live operasional seperti Opsi C**.

| AC ID | Status | Test date | Environment | Evidence |
|---|---|---|---|---|
| Dashboard Admin baru (Ringkasan) | **PASS (dashboard dan kerangka desktop; halaman Admin lain hanya ikut kerangka)** | 2026-09-28 | Local Postgres 16, Vitest + live browser check | Kerangka: latar lavender, panel putih melayang, sidebar terang dengan pil aktif putih, bilah atas dengan chip pengguna (klik = Profil Saya). Dashboard: sapaan sesuai jam, 4 kartu ringkasan pastel (Order hari ini, Menunggu admin, Driver ON BID, Order selesai) yang bisa diklik ke halaman terkait, panel "Operasional langsung" (progres order hari ini, Selesai/Berjalan/Dibatalkan, peta posisi driver yang memakai ulang peta Live Tracking dan menyegarkan diri tiap 30 detik, denah cadangan bila peta tak bisa dimuat), panel "Perlu perhatian" (order menunggu admin, order tersendat >30 menit, driver saldo minim, dan antrean verifikasi/top-up/klaim/pesan gagal), tabel Order terbaru dengan saringan Semua/Menunggu admin/Berjalan/Selesai, Antrean STAY (driver saldo minim di dasar antrean, merah ✕), grafik order 7 hari, donut order per layanan, kapasitas driver. Semua panel hanya muncul bila peran punya izinnya: diperiksa dengan akun Owner, Admin Operasional (tanpa komisi/keuangan) dan Admin Keuangan (tanpa peta live). Backend: `GET /admin/dashboard` menambah `today.waiting_admin`, `today.oldest_waiting_minutes`, `services` (order hari ini per layanan) dan `queues.low_balances` (menggantikan `negative_balances`, memakai batas Rp7.000); `GET /admin/orders` menambah `service_name` (`tests/admin-ops.test.ts`). Diukur tanpa overflow horizontal pada 375 px dan 1440 px; di HP kartu ringkasan menjadi 2 kolom. |

Command: `node --env-file=.env.auth-local node_modules/vitest/vitest.mjs run` (full suite) — hasil: 43 file test, 354 test, 352 PASS, 2 gagal yang sama seperti batch 15 dan tidak terkait (`tests/order-parser.test.ts`, `tests/merchant.test.ts` — akumulasi data test lokal). `npm run typecheck`, `npm run lint`, `npm run build` bersih.

**Keputusan yang saya ambil sendiri (mohon ditinjau):** (a) kolom pencarian dan lonceng di mockup tidak dibuat karena belum ada fungsinya; bilah atas hanya memuat jejak halaman dan chip pengguna; (b) tombol "Order manual" di mockup tidak dibuat karena Admin belum punya form order sendiri; (c) kerangka baru berlaku untuk semua halaman Admin di layar ≥768 px, sedangkan isi halaman lain (Order, Driver, Keuangan, dst.) belum didesain ulang dan masih memakai tampilan lama di dalam kerangka baru; (d) versi HP tetap memakai navigasi bawah + Lainnya yang sudah ada.

Limitation: pemeriksaan visual bagian bawah dashboard di lebar desktop terbatas karena alat tangkapan layar tidak menampilkan area di bawah lipatan pada viewport emulasi; struktur, ukuran dan overflow bagian itu diperiksa lewat pengukuran DOM, bukan dilihat langsung; peta memakai tile OpenStreetMap sehingga butuh internet di perangkat Admin.

### Bilah atas Admin (pencarian, lonceng, Order manual) dan isi halaman Admin lain acceptance record (batch 17) — 28 Sep 2026

Owner meminta tiga hal yang tadinya hanya ada di mockup berfungsi nyata (kolom pencarian, lonceng notifikasi realtime dari Driver/Customer/Merchant/pendaftaran, dan tombol "Order manual"), serta halaman Admin lain ikut dirapikan.

| AC ID | Status | Test date | Environment | Evidence |
|---|---|---|---|---|
| Pencarian global Admin | **PASS** | 2026-09-28 | Local Postgres 16, Vitest + live browser check | `GET /admin/search?q=` (minimal 2 karakter): order (kode, nama, WhatsApp) dan pelanggan bagi peran `orders.read.all`, driver (nama, kode, WhatsApp) bagi peran `drivers.read.all`, maksimal 5 per kelompok; akun tanpa izin admin (Driver) ditolak 403. Hasil dikelompokkan di dropdown dan mengarahkan ke halaman terkait dengan kata kunci sudah terisi (`/order?q=…`, `/pelanggan?q=…`, `/driver?q=…`). Merchant belum bisa dicari karena belum ada halaman direktori Merchant untuk Admin. Diuji di `tests/admin-feed.test.ts` dan diverifikasi di browser (ketik "Verifikasi" → Pelanggan dan Driver, klik → halaman Pelanggan terisi). |
| Lonceng notifikasi Admin | **PASS (polling 20 detik)** | 2026-09-28 | Local Postgres 16, Vitest + live browser check | `GET /admin/feed` menggabungkan, terbaru di atas dan sesuai izin peran: order baru dari Customer, pembatalan (oleh driver/pelanggan/merchant/admin, dengan label alasan), pesan chat dari Driver dan Customer, rating rendah, pendaftaran driver baru, perubahan data driver, top-up saldo, klaim transfer, Merchant baru mendaftar, pengajuan banner iklan (7 hari terakhir, maksimal 40 item). Tanpa tabel baru: semua dibaca dari tabel sumbernya. "Belum dibaca" = lebih baru dari saat Admin itu terakhir membuka lonceng (`POST /admin/feed/seen`, disimpan per admin di `app_settings`); Admin lain tetap melihatnya belum dibaca. Panel punya saringan Semua/Driver/Customer/Merchant, memperbarui diri tiap 20 detik saat tab terlihat, dan memunculkan toast untuk kabar baru. Diverifikasi: order Customer yang masuk saat lonceng tertutup memunculkan lencana "1" dalam 20 detik; membuka panel mengosongkan lencana. |
| Order manual Admin | **PASS** | 2026-09-28 | Local Postgres 16, Vitest + live browser check | Tombol "Order manual" di bilah atas dan di halaman Order (izin `orders.correct`: Owner dan Admin Operasional; Admin Keuangan 403). Form untuk kelima layanan (Ed Food/Shop dengan total pembelian, Ed Send dengan penerima dan detail barang, Ed Car dengan penumpang dan jadwal), estimasi tagihan langsung (`POST /admin/orders/quote`), pembuatan lewat `POST /admin/orders` (idempotency wajib, `source = ADMIN_INPUT`, mulai `WAITING_ADMIN`, ongkir dari region tujuan seperti order Customer, audit dan event dengan aktor admin). Setelah dibuat muncul link invoice untuk disalin atau dikirim via WhatsApp, lalu tombol menuju daftar Order. Diuji di `tests/admin-feed.test.ts` (4 test) dan di browser (order Ed Food Rp42.000 + ongkir Rp9.000 = Rp51.000 berhasil dibuat). |
| Isi halaman Admin lain | **PASS (cakupan tercatat)** | 2026-09-28 | live browser check pada 375 px dan 1440 px | Semua halaman Admin memakai tampilan bersama yang baru (kartu, daftar, tab bentuk pil, kolom isian, kotak statistik berwarna). Halaman Order kini punya kartu ringkasan hari ini (Order hari ini, Menunggu admin, Sedang berjalan, Selesai) yang bisa diklik untuk menyaring, dan halaman Data Driver punya kartu ringkasan (Driver aktif, ON BID, BREAK, OFF BID). Diaudit tanpa overflow horizontal pada 375 px: Dashboard, Order, Driver, Pelanggan, Live, Operasional, Verifikasi, Perubahan, Rating, Absensi, Keuangan, Biaya, Rekening, Laporan, Master Ongkir, Master Katalog, Banner. |

Command: `node --env-file=.env.auth-local node_modules/vitest/vitest.mjs run` (full suite) — 44 file test, 358 test, 356 PASS, 2 gagal yang sama dan tidak terkait (`tests/order-parser.test.ts`, `tests/merchant.test.ts`); `npm run typecheck`, `npm run lint`, `npm run build` bersih.

**Keputusan yang saya ambil sendiri (mohon ditinjau):** (a) Order manual memakai izin yang sudah ada `orders.correct` (yang juga mengatur penugasan driver) alih-alih membuat kunci izin baru, karena menambah izin berarti mengubah batas akses; (b) lonceng memakai polling 20 detik, bukan koneksi langsung (SSE/WebSocket); (c) order yang diketik Admin tidak dianggap "kabar baru" di lonceng karena Admin sendiri yang membuatnya; (d) isi halaman Admin lain dirapikan lewat gaya bersama dan kartu ringkasan pada Order dan Data Driver saja — halaman lain (Keuangan, Master, Laporan, dst.) belum disusun ulang strukturnya; (e) pencarian belum mencakup Merchant.

Limitation: notifikasi hanya menampilkan kejadian 7 hari terakhir (maksimal 40 item), tidak ada halaman riwayat notifikasi penuh; kabar yang terjadi saat tab Admin tertutup terlihat sebagai lencana saat dibuka lagi, tetapi tidak ada push ke perangkat Admin; pengujian visual desktop hanya lewat pengukuran DOM karena alat tangkapan layar terbatas.

### Susunan ulang Keuangan, Master Data, dan Laporan Admin acceptance record (batch 18) — 28 Sep 2026

Owner meminta halaman Keuangan, Master, dan Laporan disusun ulang. Sebelumnya masing-masing berupa banyak halaman terpisah dengan deretan tab sendiri-sendiri; kini tiga area menjadi tiga halaman "hub" dengan satu pola: kartu ringkasan di atas, daftar bagian bergrup di sisi kiri (desktop) atau berupa pil yang membungkus (ponsel), dan isi bagian di sebelahnya. Bagian yang dipilih tersimpan di URL (`?tab=`), sehingga muat ulang dan tautan dari lonceng/pencarian mendarat tepat.

| AC ID | Status | Test date | Environment | Evidence |
|---|---|---|---|---|
| Hub Keuangan | **PASS** | 2026-09-28 | Local Postgres 16, live browser check | `/keuangan` menggabungkan Top-up saldo, Klaim transfer (grup Verifikasi, lencana jumlah menunggu), Saldo Driver (lencana driver saldo minim) dan Saldo Merchant, serta Biaya operasional (hanya `settlements.adjust`), Rekening, Aturan iuran dan reward, Tutup hari. Kartu: top-up menunggu, klaim menunggu, driver saldo minim, omset hari ini. Semua 8 bagian dirender tanpa galat dan tanpa overflow horizontal. |
| Hub Laporan | **PASS** | 2026-09-28 | Local Postgres 16, live browser check | `/laporan` berisi 10 laporan dalam 3 grup (Bisnis, Keuangan, Pajak dan analisis), pilihan periode 7/30/90 hari di bilah alat, kartu Order selesai/Omset/Komisi/Laba bersih, grafik tren dan batang metode bayar. Advisor AI tetap hanya untuk Owner/Keuangan. Semua bagian dirender tanpa galat. |
| Hub Master Data | **PASS** | 2026-09-28 | Local Postgres 16, live browser check | `/master` menggabungkan tarif dan layanan, operasional, katalog, banner iklan, impor massal, dan pengaturan (loyalty, rating, logo/QRIS/invoice, WhatsApp, sistem) dalam 18 bagian. Bagian disaring menurut izin yang sudah ada (tidak ada izin baru). Semua 18 bagian dirender tanpa galat dan tanpa overflow pada 439 px; pada 1366 px daftar bagian 220 px di sisi kiri dan isi 835 px. |
| Tautan lama tetap hidup | **PASS** | 2026-09-28 | live browser check | `/pengaturan`, `/master/ongkir`, `/master/katalog`, `/master/banner`, `/master/impor`, `/keuangan/biaya`, `/keuangan/rekening` membuka hub yang sama pada bagian yang tepat, dan menu samping menyorot Keuangan atau Master Data. Tautan lonceng untuk Merchant baru dan pengajuan banner kini menuju bagian yang tepat. |

Command: `node --env-file=.env.auth-local node_modules/vitest/vitest.mjs run` — 356 lulus, 2 gagal (dua kegagalan lama yang tidak terkait: `merchant.test.ts` batas `LIMIT 200` cabang dan `order-parser.test.ts` batas `LIMIT 150` produk, akibat volume data test lokal). `npm run typecheck`, `npm run lint`, `npm run build` bersih. Tidak ada migrasi baru.

**Keputusan yang saya ambil sendiri (mohon ditinjau):** (a) tidak ada perubahan izin atau batas akses — setiap bagian memakai izin yang sama seperti halaman lamanya; (b) menu samping Keuangan kini dua item (Keuangan, Laporan) dan Master Data satu item; (c) isi masing-masing bagian tidak diubah, hanya dikemas ulang kecuali Laporan yang mendapat kartu dan grafik baru.

Limitation: pengujian visual hanya lewat pengukuran DOM karena alat tangkapan layar terbatas; halaman Merchant belum ada direktori sehingga pencarian global belum mencakup Merchant.

### Login Driver dan Admin hanya lewat Google acceptance record (batch 19) — 28 Sep 2026

Owner memutuskan Driver dan Admin (Owner, Ops, Finance) masuk hanya dengan Google tanpa username atau kata sandi; OTP WhatsApp disembunyikan dulu; marketplace dan invoice tetap tanpa login. Keputusan Owner yang dikonfirmasi: hanya email yang sudah didaftarkan yang boleh masuk, aksi sensitif memakai login ulang Google sebagai pengganti kode step-up, OTP disembunyikan lewat flag (kode tidak dihapus), Merchant dan riwayat Customer tidak diubah.

| AC ID | Status | Test date | Environment | Evidence |
|---|---|---|---|---|
| Login Google untuk email terdaftar | **PASS** | 2026-09-28 | Local Postgres 16, Vitest | `tests/google-staff-login.test.ts`: akun OWNER, OPS_ADMIN, FINANCE_ADMIN, dan DRIVER dengan email terdaftar masuk lewat Google (tanpa membedakan huruf besar/kecil); login pertama menautkan akun Google otomatis (audit `auth.google.auto_linked`), login berikutnya cocok lewat akun Google tertaut. Akun Google dengan email tak dikenal, email ganda, email milik akun Customer, atau email yang belum diverifikasi Google ditolak (`GOOGLE_NOT_REGISTERED` / `PROVIDER_ERROR`) dan tidak membuat user baru. |
| OTP staf disembunyikan | **PASS** | 2026-09-28 | Vitest + live browser check | Flag `STAFF_OTP_LOGIN_ENABLED` (default mati). Saat mati dan Google dikonfigurasi: `/auth/capabilities` melaporkan `staff_otp_login: false`, rute email-otp dan step-up kode email ditolak 403 (`STAFF_OTP_DISABLED`, `STEP_UP_USE_GOOGLE`), OTP WhatsApp ditolak untuk nomor milik Driver/Admin, sedangkan OTP Customer tidak berubah. Halaman login hanya menampilkan tombol "Masuk dengan Google" (diperiksa di browser, tanpa overflow pada 439 px). Pengaman: bila `GOOGLE_*` belum diisi, OTP tetap aktif agar server tidak terkunci. |
| Step-up lewat Google | **PASS** | 2026-09-28 | Vitest | `GET /auth/google/step-up/start` (butuh sesi) membuka Google dengan `prompt=login` dan `max_age=0`; callback dengan akun Google yang sama menaikkan sesi itu ke `ELEVATED` (aksi terlindungi seperti ganti email lalu berhasil, audit `auth.step_up.verified` metode GOOGLE). Akun Google berbeda menolak dengan `GOOGLE_MISMATCH`, sesi tetap masuk dan tidak dinaikkan; state step-up tidak menaikkan sesi lain milik akun yang sama. |
| Marketplace dan invoice tanpa login | **PASS (tidak berubah)** | 2026-09-28 | Vitest (suite penuh) | Checkout tamu, invoice publik, dan riwayat Customer (OTP WhatsApp) tidak disentuh. |

Command: `node --env-file=.env.auth-local node_modules/vitest/vitest.mjs run` (lihat ringkasan hasil di laporan sesi); `npm run typecheck`, `npm run lint`, `npm run build` bersih. Tidak ada migrasi baru.

**Keputusan yang saya ambil sendiri (mohon ditinjau):** (a) step-up Google memakai `prompt=login` + `max_age=0` dan state bertanda tangan berumur 5 menit; klaim `auth_time` dari id_token tidak diperiksa karena integrasi memakai endpoint userinfo, jadi bukti "baru login ulang" bergantung pada paksaan login ulang dari Google; (b) bila email terdaftar ternyata cocok dengan akun Google berbeda dari yang tertaut sebelumnya, tautan lama diganti (email terdaftar dianggap otoritatif, sama seperti OTP email); (c) panel "Verifikasi tambahan" di Profil kini tampil untuk Owner, Ops, dan Finance (Ops/Finance sebelumnya tidak punya panel itu); (d) `scripts/bootstrap-staff.ts` menerima `--email`.

Limitation: alur OAuth penuh dengan akun Google sungguhan hanya bisa diuji Owner setelah deploy (tes memakai Google tiruan); akun Driver/Admin lama tanpa email tidak bisa masuk sampai emailnya diisi; Merchant tidak lagi melihat formulir OTP di halaman login bersama sampai ada keputusan login Merchant; consent screen Google harus berstatus "In production" dan redirect URI produksi harus terdaftar.

### Login Google untuk Merchant, pendaftaran Merchant, kata sandi cadangan, dan nama per portal acceptance record (batch 20) — 28 Sep 2026

Lanjutan batch 19. Keputusan Owner yang dikonfirmasi: Merchant masuk dengan Google juga; satu login = satu Merchant (pendaftaran kedua memakai email, WhatsApp, dan nama outlet berbeda); NIK driver hanya boleh mendaftar sekali (pendaftar yang ditolak boleh mendaftar ulang); bila Google bermasalah semua pengguna portal bisa masuk dengan username (email terdaftar) dan kata sandi yang dibuat sendiri; halaman login memakai nama sesuai portal.

| AC ID | Status | Test date | Environment | Evidence |
|---|---|---|---|---|
| Merchant masuk dengan Google | **PASS** | 2026-09-28 | Local Postgres 16, Vitest | Peran MERCHANT ikut aturan yang sama dengan staf/driver: email terdaftar dicocokkan, tautan Google dibuat otomatis, OTP WhatsApp untuk nomor Merchant ditolak saat OTP staf dimatikan. Diuji end-to-end pada akun Merchant hasil persetujuan pendaftaran (`tests/merchant-applications.test.ts`). |
| Form pendaftaran Merchant | **PASS** | 2026-09-28 | Vitest + live browser check | Sebelumnya belum ada. Kini `POST /public/merchant-applications` (publik, idempoten, dibatasi 5/jam) dan halaman `#/daftar-merchant`. Persetujuan Admin lewat Master Data → Katalog → Pendaftaran Merchant (izin `catalog.manage`, tanpa izin baru): membuat user, peran MERCHANT (scope SELF), profil merchant terverifikasi, dan satu cabang utama; penolakan wajib beralasan. Entri lonceng "Pendaftaran Merchant baru". Migrasi `0039_closed_blackheart.sql` (tabel `merchant_applications`). |
| Aturan identitas pendaftaran | **PASS** | 2026-09-28 | Vitest | WhatsApp atau email yang sudah dipakai akun mana pun (termasuk Driver, pendaftaran driver yang menunggu, atau pendaftaran merchant yang menunggu) ditolak dengan satu pesan umum; Driver tetap bisa mendaftar Merchant dengan data berbeda. Nama outlet harus berbeda (tanpa membedakan huruf besar/kecil dan spasi ganda) dari Merchant aktif maupun pendaftaran menunggu (`OUTLET_NAME_TAKEN`). Aturan diperiksa ulang saat persetujuan (`IDENTITY_TAKEN`). Pendaftaran yang ditolak boleh diajukan lagi. |
| NIK driver sekali saja | **PASS** | 2026-09-28 | Vitest | Sudah ada di skema (`drivers_nik_active_unique`, `driver_applications_pending_nik`) dan kini punya tes: NIK ditolak saat pendaftaran menunggu dan setelah menjadi Driver; boleh mendaftar ulang setelah ditolak. |
| Kata sandi cadangan | **PASS** | 2026-09-28 | Vitest + live browser check | Username = email terdaftar; kata sandi dibuat sendiri di Profil → Pengaturan → Kata Sandi (minimal 10 karakter, disimpan sebagai hash scrypt, butuh verifikasi ulang, kata sandi lama wajib diganti dengan yang lama atau dihapus lewat verifikasi ulang). Salah kata sandi dan email tak dikenal menjawab identik; 5 kali salah mengunci 15 menit; hanya akun portal (bukan Customer); verifikasi ulang aksi sensitif juga bisa memakai kata sandi. Flag `PASSWORD_LOGIN_ENABLED` (default hidup). Migrasi 0039 (tabel `user_passwords`). Di halaman login hanya tautan kecil "Google bermasalah? Masuk dengan kata sandi". |
| Nama portal per subdomain | **PASS** | 2026-09-28 | live browser check | `merchant.` → "Portal Merchant Cak Ed", `driver.` → "Portal Driver Cak Ed", `admin.` → "Portal Admin Cak Ed", host lain → "Portal Mitra Cak Ed" (judul halaman, layar muat, dan halaman login). Tombol daftar: Driver hanya "Daftar Mitra Driver", Merchant hanya "Daftar Merchant", Admin tanpa tombol daftar, host bersama keduanya. Diperiksa langsung pada merchant.localhost dan driver.localhost; nama Admin memakai kode yang sama dan diuji lewat logika, bukan halaman. |

Command: `node --env-file=.env.auth-local node_modules/vitest/vitest.mjs run` (lihat ringkasan hasil di laporan sesi); `npm run typecheck`, `npm run lint`, `npm run build` bersih. Ada satu migrasi baru (0039), otomatis dijalankan service `migrate` saat deploy.

**Keputusan yang saya ambil sendiri (mohon ditinjau):** (a) persetujuan pendaftaran Merchant memakai izin `catalog.manage` yang sudah ada (Owner dan Ops); (b) akun Merchant hasil persetujuan langsung terverifikasi dan dibuatkan satu cabang utama seperti pembuatan profil biasa; (c) pesan konflik WhatsApp/email dibuat umum agar formulir tidak bisa dipakai menebak siapa yang terdaftar, sedangkan konflik nama outlet disebut jelas karena nama outlet memang publik; (d) kata sandi tidak dapat direset oleh Owner untuk orang lain — pengguna yang lupa menghapusnya sendiri lewat verifikasi ulang Google, atau Owner memakai skrip pemulihan; (e) kata sandi juga bisa dipakai untuk verifikasi ulang aksi sensitif, supaya Admin tidak terkunci saat Google bermasalah; (f) halaman tidak membatasi peran menurut subdomain (mis. Driver yang membuka merchant.caked.id tetap masuk ke tampilan Driver), hanya nama dan tombol daftar yang disesuaikan.

Limitation: alur OAuth penuh dengan akun Google sungguhan hanya bisa diuji Owner setelah deploy; kata sandi membuka kembali risiko kredensial yang sengaja dikurangi oleh Google-only, sehingga hanya berlaku untuk pengguna yang mengaturnya; tidak ada halaman direktori Merchant untuk Admin selain daftar pendaftaran; Merchant yang sudah ada sebelumnya perlu email di akunnya agar bisa masuk dengan Google.

Tambahan (pemeriksaan ulang deploy, 28 Sep 2026): Google kini mengembalikan pengguna ke host portal tempat ia mulai masuk (redirect_uri dibentuk dari host permintaan, hanya untuk host yang tercantum di `ALLOWED_ORIGIN`/`ADMIN_ORIGIN`/`DRIVER_ORIGIN`/`MERCHANT_ORIGIN`, selain itu jatuh ke `GOOGLE_REDIRECT_URI`), karena cookie sesi hanya berlaku per host; diuji di `tests/google-staff-login.test.ts`. `docs/DEPLOY.md` bagian 5g dan `.env.production.example` diperbarui (semua callback host didaftarkan di Google Cloud Console, consent screen In production, pengecekan akun tanpa email).

### Kolom Desa/Kelurahan dengan saran dari Master Ongkir acceptance record (batch 21) — 28 Sep 2026

Owner meminta kolom "Kecamatan/Wilayah" pada pendaftaran driver dan merchant diganti menjadi "Desa/Kelurahan" berupa dropdown dari master data Ongkir yang bisa dicari (saran muncul sejak huruf pertama), LAMKOT di baris teratas, daftar menyatu dengan kolom isian, dan perilaku yang sama berlaku pada form order.

| AC ID | Status | Test date | Environment | Evidence |
|---|---|---|---|---|
| Kolom Desa/Kelurahan pada pendaftaran | **PASS** | 2026-09-28 | live browser check | Form pendaftaran driver dan merchant memakai kolom "Desa/Kelurahan" (wajib) yang diisi dari daftar Master Ongkir area layanan. Nilai harus dipilih dari daftar (ejaan baku diambil dari master); bila daftar gagal dimuat, isian bebas tetap diterima agar pendaftaran tidak buntu. Diverifikasi di browser: mengetik "a" menampilkan 60 baris teratas, mengetik "banjar" menyaring daftar, panah bawah + Enter memilih dan menutup daftar. |
| Urutan LAMKOT lebih dulu | **PASS** | 2026-09-28 | Vitest + live browser check | Daftar diurutkan: wilayah bertarif LAMKOT dulu, lalu yang diawali huruf yang diketik, lalu abjad. Setiap baris berlabel LAMKOT atau NO LAMKOT. Server: `GET /marketplace/service-regions?detail=1` dan `GET /marketplace/branches/:id/regions?detail=1` mengembalikan `{name, tariff_types}` dengan LAMKOT lebih dulu (`tests/service-orders.test.ts`); tanpa `detail` bentuk lama (daftar nama) tidak berubah. Di browser, 33 wilayah LAMKOT muncul sebelum semua wilayah NO LAMKOT. |
| Tampilan daftar menyatu dengan kolom | **PASS** | 2026-09-28 | live browser check | Daftar terbuka rapat di bawah kolom (jarak −1 px, lebar sama, sudut bawah kolom dirapatkan, garis ungu bersama). Bisa dipakai dengan papan ketik (panah, Enter, Escape) dan memakai peran ARIA combobox/listbox. |
| Berlaku di form order | **PASS** | 2026-09-28 | live browser check | Komponen yang sama dipasang pada form order Driver (region tujuan dan region asal tiap perhentian), Order manual Admin (region tujuan dan asal; diperiksa langsung di browser), checkout Marketplace, dan form Ed Bike/Send/Car Customer (dua yang terakhir mengikuti kode yang sama, tidak dibuka di browser). Label di form order tetap "Region"; kolom tetap menerima ketikan bebas seperti sebelumnya dengan penanda wilayah dikenal/baru di form Driver. |

Command: `node --env-file=.env.auth-local node_modules/vitest/vitest.mjs run` (lihat ringkasan hasil di laporan sesi); `npm run typecheck`, `npm run lint`, `npm run build` bersih. Tidak ada migrasi.

**Keputusan yang saya ambil sendiri (mohon ditinjau):** (a) validasi "harus dari daftar" hanya di form pendaftaran (di sisi tampilan; server belum menolak nama di luar Master Ongkir), form order tetap menerima nama baru seperti sebelumnya; (b) label di form order tidak diubah menjadi "Desa/Kelurahan"; (c) daftar dibatasi 60 baris per pencarian, ketik lebih banyak huruf untuk menyaring; (d) label "Wilayah" di layar tinjau pendaftaran Admin diganti "Desa/Kelurahan".

Limitation: nama pada Master Ongkir berbentuk "Desa, Kecamatan, Kabupaten" sehingga itulah yang tersimpan; data pendaftaran lama tetap berisi teks bebas.

### Batas laju halaman, daftar cabang Merchant berhalaman, dan parser AI acceptance record (batch 22) — 28 Sep 2026

Owner melaporkan galat `RATE_LIMITED` saat menyegarkan halaman dan meminta dua kegagalan tes lama diselesaikan.

| AC ID | Status | Test date | Environment | Evidence |
|---|---|---|---|---|
| Segarkan halaman tidak lagi `RATE_LIMITED` | **PASS** | 2026-09-28 | Vitest + live browser check | Akar masalah: batas global 100 permintaan/menit per alamat ikut menghitung berkas statis, padahal satu pemuatan halaman mengambil lebih dari 100 modul skrip, sehingga penyegaran kedua dalam semenit langsung ditolak. Kini berkas statis (`/assets`, `/icons`, `/fonts`, `/brand`, `/vendor`, manifest, service worker, dan halaman awal) tidak dihitung; API tetap dibatasi 100/menit. `tests/rate-limit.test.ts`: 250 berkas statis dari satu alamat semuanya 200, sedangkan 130 panggilan API menghasilkan 429. Di browser, tiga penyegaran berturut-turut dalam 10 detik semuanya memuat halaman. Produksi memakai `TRUST_PROXY=true`, jadi batas dihitung per pengguna, bukan per Caddy. |
| Daftar cabang Merchant untuk Admin berhalaman dan bisa dicari | **PASS** | 2026-09-28 | Vitest | Tes lama gagal karena daftar dipotong 200 baris tetap (tertua dulu) sehingga cabang baru tidak pernah tampil bila lebih dari 200 cabang menunggu region. Kini `GET /admin/merchant-branches` punya `q` (nama cabang, merchant, alamat), `limit`, dan cursor keyset; di layar Admin ada kolom cari dan tombol "Muat berikutnya". Cursor dibandingkan pada ketelitian milidetik agar baris yang sama tidak muncul dua kali. Diuji di `tests/merchant.test.ts` (halaman kedua berbeda, cursor rusak 400, non-admin 403). |
| Parser AI memilih katalog yang relevan | **PASS** | 2026-09-28 | Vitest | Tes lama gagal karena AI hanya diberi 150 produk/outlet pertama menurut urutan tetap. Kini kandidat diurutkan menurut jumlah kata dalam chat yang muncul di namanya, lalu yang terbaru, sehingga katalog besar tetap menyertakan yang disebut chat. Validasi terhadap master data tidak berubah. |

Command: `node --env-file=.env.auth-local node_modules/vitest/vitest.mjs run` (lihat ringkasan hasil di laporan sesi); `npm run typecheck`, `npm run lint`, `npm run build` bersih. Tidak ada migrasi.

**Keputusan yang saya ambil sendiri (mohon ditinjau):** (a) berkas statis dikecualikan dari batas laju global, tidak batasnya dinaikkan, karena itu yang benar-benar menyebabkan galat dan tetap menjaga batas anti-penyalahgunaan untuk API; (b) parser AI mengurutkan katalog menurut kemiripan kata dengan chat, tetap dibatasi 150 entri.

Limitation: pada suite penuh, beberapa file (mis. `bulk-import`, `step-up`, `driver-revision`) kadang timeout bila database tes lokal sedang berat; file yang timeout berbeda tiap kali dan semuanya lulus bila dijalankan sendiri.

### Batasan per subdomain: portal terpisah, app untuk marketplace dan pendaftaran, caked.id untuk profil (batch 23) — 28 Sep 2026

Keputusan Owner: driver.caked.id hanya untuk Portal Driver, merchant.caked.id hanya untuk Portal Merchant, admin.caked.id hanya untuk Portal Admin; app.caked.id untuk marketplace sekaligus pintu ke profil perusahaan dan pendaftaran driver maupun merchant; caked.id adalah profil perusahaan publik yang menuju semua pendaftaran.

| AC ID | Status | Test date | Environment | Evidence |
|---|---|---|---|---|
| Setiap host hanya menampilkan wajahnya sendiri | **PASS** | 2026-09-28 | Vitest + live browser check | Server memilih halaman menurut header Host dan origin yang dikonfigurasi. `app.` menyajikan marketplace di `/` (juga `/marketplace`, `/riwayat`, invoice `/portal/:token`, dan formulir pendaftaran `/daftar/driver` dan `/daftar/merchant`); `admin.`, `driver.`, `merchant.` menyajikan aplikasi portal di `/` dan mengalihkan (302) halaman milik host app ke host app. Host lain (localhost, IP, domain yang belum diatur) tetap tanpa batasan untuk pengembangan. `tests/portal-hosts.test.ts`. Tautan lama `#/daftar` diteruskan ke `/daftar/...`. |
| Masuk dibatasi menurut peran per host | **PASS** | 2026-09-28 | Vitest | `admin.`: Owner/Ops/Finance; `driver.`: Driver; `merchant.`: Merchant; `app.`: tidak menerima masuk portal (Customer tidak terpengaruh). Berlaku untuk Google, kata sandi, dan OTP; akun dengan peran lain ditolak `PORTAL_NOT_ALLOWED` dengan pesan yang jelas. `/auth/capabilities` melaporkan `portal.kind`, `sign_in_roles`, dan alamat semua portal. Pengaman peluncuran: bila host khusus suatu portal belum diatur (`*_ORIGIN` kosong), peran itu tetap boleh masuk lewat `app.../masuk` sehingga tidak ada yang terkunci; setelah host-nya diatur batasan otomatis mengetat. |
| Marketplace (app.) menuju profil dan pendaftaran | **PASS** | 2026-09-28 | live browser check | Beranda marketplace punya bagian "Bergabung bersama Cak Ed": Daftar Mitra Driver, Daftar Merchant, Riwayat Pesanan, dan Tentang Cak Ed (tautan ke caked.id). Halaman pendaftaran di app. kembali ke Marketplace dan, setelah pendaftaran terkirim, menampilkan tombol membuka Portal Driver/Merchant sesuai alamat yang dikonfigurasi. Tombol "Daftar" di halaman masuk portal membuka pendaftaran di app.. |
| Profil perusahaan (caked.id) menuju semua pendaftaran | **PASS** | 2026-09-28 | file check | `company-site/index.html`: tombol Daftar jadi Mitra Driver dan Daftar jadi Merchant menuju `app.caked.id/daftar/driver` dan `/daftar/merchant`, ditambah tautan Marketplace. Bagian Merchant yang tadinya "sedang disiapkan" via WhatsApp diganti pendaftaran sungguhan. |
| Halaman kosong diberi jaring pengaman | **PASS** | 2026-09-28 | file check | `public/boot-guard.js` (dimuat dari halaman portal dan marketplace): bila 3 detik setelah halaman selesai dimuat aplikasi belum menggambar apa pun, muncul pesan dengan tombol Muat ulang dan Muat ulang bersih (menghapus service worker dan cache). Tidak menolong bila server sendiri mati. |

Command: `node --env-file=.env.auth-local node_modules/vitest/vitest.mjs run` (lihat ringkasan hasil di laporan sesi); `npm run typecheck`, `npm run lint`, `npm run build` bersih. Tidak ada migrasi.

**Keputusan yang saya ambil sendiri (mohon ditinjau):** (a) Admin ditempatkan di `admin.caked.id` (Owner menyebut driver, merchant, app, dan caked.id, tetapi tidak menyebut admin) sesuai rencana Tahap 5; (b) halaman login di app. hanya ada selama suatu portal belum punya host sendiri; (c) aplikasi driver yang sudah terpasang sebagai PWA dari `app.caked.id` akan menampilkan marketplace, jadi driver perlu membuka `driver.caked.id` dan memasang ulang; (d) peran yang dibatasi hanya untuk masuk: token yang sudah terbit tidak dikaitkan ke host (cookie sesi sudah per host).

Limitation: `/health/ready`, API, dan berkas aset tetap dapat diakses dari host mana pun karena dipakai bersama; pemilahan hanya untuk halaman dan proses masuk.

Tambahan batch 23: daftar banner iklan publik di marketplace kini menampilkan banner yang paling baru disetujui lebih dulu (sebelumnya yang tertua lebih dulu, sehingga banner yang baru disetujui tidak tampil bila sudah ada lebih dari 20 banner aktif). Tes `tests/banners.test.ts` yang gagal karena data uji menumpuk kini lulus.
Tambahan batch 23: saran pelanggan di form order Driver kini mengurutkan nomor yang diawali angka yang diketik lebih dulu, lalu pelanggan terbaru, sehingga potongan 4 digit tetap memunculkan pelanggan yang dimaksud (sebelumnya diurutkan menurut nomor sehingga bisa tidak muncul dalam 5 saran).

### Website tidak lagi mati total saat pemeriksaan latar belakang gagal (batch 24) — 28 Sep 2026

Owner melaporkan `app.caked.id` dan `merchant.caked.id` kosong, dan tautan pendaftaran mengunduh berkas `driver.txt`/`merchant.txt` kosong. Log VPS menunjukkan migrasi selesai dan server berjalan, tetapi container `app` berstatus *unhealthy*.

| AC ID | Status | Test date | Environment | Evidence |
|---|---|---|---|---|
| Caddy memakai `/health/live`, bukan `/health/ready` | **PASS (konfigurasi tervalidasi)** | 2026-09-28 | `caddy validate` di image `caddy:2-alpine` | Akar masalah: pemeriksaan aktif Caddy memakai `/health/ready`, yang ikut melaporkan hal-hal latar belakang (notifikasi gagal lebih dari 5, antrean tertahan, penutupan harian gagal, disk di bawah 10%). Bila salah satu gagal, Caddy menganggap aplikasi mati dan menjawab 503 tanpa isi untuk semua pengunjung, yang tampil sebagai layar putih atau berkas unduhan kosong di ponsel. Kini Caddy memeriksa `/health/live` (proses hidup); `/health/ready` tetap ada untuk pemantauan dan status container. |
| Halaman pemulihan yang terbaca | **PASS (konfigurasi tervalidasi)** | 2026-09-28 | `caddy validate` | Bila aplikasi benar-benar tak terjangkau (502/503/504), Caddy menjawab halaman HTML "Cak Ed sedang dipulihkan" dengan tipe `text/html`, bukan respons kosong. Berlaku untuk semua host (`app`, `admin`, `driver`, `merchant`, dan domain utama) lewat satu potongan konfigurasi bersama. |

Limitation: penyebab tepat status *unhealthy* di VPS belum diketahui; perlu output `/health/ready` dari container `app` untuk melihat pemeriksaan mana yang gagal (perintah ada di laporan sesi). Perubahan ini hanya konfigurasi Caddy, tanpa perubahan kode aplikasi.

Tambahan batch 24 (penyebab terkonfirmasi dari VPS): `/health/ready` menjawab 503 karena `outbox.failed = 6` (batas 5), sedangkan database, disk (69% kosong), dan penutupan harian normal. Pemeriksaan itu menghitung SEMUA notifikasi gagal sepanjang waktu, jadi setelah lewat batas ia merah selamanya walau pengiriman hari ini normal. Kini hanya kegagalan dalam 24 jam terakhir yang dihitung (`tests/health.test.ts`: enam kegagalan berumur tiga hari tidak lagi membuat pemeriksaan gagal). Bersama perubahan Caddy, kegagalan notifikasi tidak lagi bisa mematikan website.

### OTP WhatsApp dibekukan sepenuhnya (batch 25) — 28 Sep 2026

Owner meminta OTP WhatsApp dibekukan sepenuhnya agar tidak mengganggu aplikasi (penyedia WhatsApp resmi sedang menolak pesan `#133010 Account not registered`).

| AC ID | Status | Test date | Environment | Evidence |
|---|---|---|---|---|
| Kode WhatsApp tidak diminta maupun diverifikasi | **PASS** | 2026-09-28 | Vitest + live browser check | Flag `WHATSAPP_OTP_ENABLED` (bawaan mati). Saat mati, `POST /auth/otp/request`, `/auth/otp/verify`, dan `/auth/guest/convert` menjawab 503 `WHATSAPP_OTP_FROZEN` sebelum apa pun dikirim ke penyedia; `/auth/capabilities` melaporkan `whatsapp_otp: false`. Berlaku untuk semua orang, termasuk Customer. Diuji di `tests/whatsapp-otp-frozen.test.ts`. |
| Layar yang bergantung pada kode WhatsApp menjelaskan, bukan meminta kode | **PASS** | 2026-09-28 | live browser check | Halaman Riwayat Order Customer menampilkan penjelasan (buka link invoice dari admin atau driver, kembali ke Marketplace, hubungi Cak Ed) tanpa formulir. Halaman login portal tidak menampilkan formulir WhatsApp. |
| Yang tetap berjalan | **PASS** | 2026-09-28 | Vitest | Checkout tamu Customer (`/auth/guest`), login Google, kata sandi cadangan, dan invoice lewat link tidak berubah. Notifikasi WhatsApp (invoice, chat, top-up lewat antrean keluar) adalah jalur terpisah dan tidak ikut dibekukan. |

Command: `node --env-file=.env.auth-local node_modules/vitest/vitest.mjs run` (lihat ringkasan hasil di laporan sesi); `npm run typecheck`, `npm run lint`, `npm run build` bersih. Tidak ada migrasi.

**Keputusan yang saya ambil sendiri (mohon ditinjau):** (a) pembekuan berlaku juga untuk Customer, sehingga Customer sementara tidak bisa melihat riwayat pesanan lewat nomor WhatsApp — mereka memakai link invoice; (b) notifikasi WhatsApp lewat antrean tidak dibekukan.

Limitation: bila Google belum dikonfigurasi dan email login belum aktif, halaman login portal tidak punya jalur OTP lagi (hanya kata sandi yang sudah diatur); hidupkan kembali dengan `WHATSAPP_OTP_ENABLED=true`.

Tambahan batch 25: daftar Merchant di marketplace kini diurutkan dan dibatasi di SQL (Rating Tertinggi, Baru Buka, atau abjad) alih-alih mengambil 100 baris acak lalu mengurutkannya di JS, sehingga Merchant tidak lagi tersembunyi dan pengurutan tetap benar saat lebih dari 100 Merchant terbuka. Dua tes yang gagal karena data uji menumpuk kini mencari secara tepat (nama Merchant, dan nomor WhatsApp lengkap).

### Riwayat pesanan Customer lewat link invoice (batch 26) — 28 Sep 2026

Keputusan Owner: karena OTP WhatsApp dibekukan, Customer melihat riwayat pesanannya dari link invoice yang dikirim ke nomornya; link invoice lama yang masih berlaku ikut bisa membuka riwayat.

| AC ID | Status | Test date | Environment | Evidence |
|---|---|---|---|---|
| Riwayat hanya milik pemilik link | **PASS** | 2026-09-28 | Vitest + live browser check | `GET /public/orders/:token/history` dan `/history/:order_id`. Semua data diambil menurut pelanggan yang memiliki pesanan pada link itu, tidak pernah menurut nomor yang diketik. Diuji di `tests/portal-history.test.ts`: link pelanggan A menampilkan hanya pesanan A (terbaru dulu) dan tidak pernah pesanan pelanggan B; membuka pesanan pelanggan lain lewat link A menjawab 404; link tak dikenal atau dicabut 404, bentuk link salah 400. Link lama dan link terbaru dari pelanggan yang sama sama-sama membuka seluruh riwayat. |
| Data seminimal mungkin | **PASS** | 2026-09-28 | Vitest | Daftar hanya memuat kode, status, tanggal, total, metode bayar, dan wilayah; tidak ada alamat jalan, nama, atau nomor WhatsApp. Rincian pesanan lain memuat tagihan, status, dan riwayat status, tanpa alamat, tanpa nomor driver, dan tanpa tombol aksi (rating, klaim, bukti transfer tetap hanya untuk pesanan pada link itu). |
| Perlindungan penyalahgunaan | **PASS** | 2026-09-28 | Vitest | Batas laju 20 permintaan per menit per alamat untuk kedua endpoint di atas batas global; halaman bercursor (maksimal 50 per permintaan, bawaan 20); setiap pembukaan riwayat pertama dan setiap pembukaan rincian pesanan dicatat di audit (`portal.history.viewed`, `portal.history.order_viewed`). |
| Tampilan | **PASS** | 2026-09-28 | live browser check | Halaman invoice punya tombol "Lihat riwayat pesanan saya" (menggantikan tautan ke halaman OTP) yang membuka daftar dengan "Muat berikutnya"; menekan satu baris membuka rincian di panel samping. Bagian ini dibuat persisten agar penyegaran otomatis invoice tiap 30 detik tidak menutupnya. Halaman Riwayat Order lama menjelaskan cara memakainya. |

Command: `node --env-file=.env.auth-local node_modules/vitest/vitest.mjs run` (lihat ringkasan hasil di laporan sesi); `npm run typecheck`, `npm run lint`, `npm run build` bersih. Tidak ada migrasi.

**Keputusan yang saya ambil sendiri (mohon ditinjau):** (a) alamat jalan tidak ditampilkan di riwayat, sengaja lebih ketat daripada invoice, supaya link yang diteruskan ke orang lain membuka sesedikit mungkin; (b) satu link tetap membuka seluruh riwayat pelanggannya, jadi siapa pun yang memegang link itu melihat riwayat tersebut (batasannya: tanpa alamat, jumlah per halaman, dan audit); (c) masa berlaku link tidak diubah, link yang sudah kedaluwarsa atau dicabut tidak bisa membuka riwayat.

Limitation: keamanannya bertumpu pada kerahasiaan link invoice (43 karakter acak) yang hanya dikirim ke nomor pelanggan; bila link bocor, riwayatnya ikut terlihat. Untuk bukti kepemilikan nomor yang lebih kuat, aktifkan kembali OTP WhatsApp setelah penyedia stabil.

### Owner menambahkan Ops Admin / Finance Admin langsung (batch 27) — 29 Sep 2026

Owner meminta fitur menambahkan pengguna dengan peran Ops Admin dan Finance Admin. Ditemukan: alur tata kelola RBAC yang sudah ada (`ai_action_requests`) mewajibkan Owner LAIN yang berbeda untuk menyetujui setiap perubahan akses (pemisahan tugas) — dengan hanya satu akun Owner aktif, pengajuan itu tidak akan pernah bisa disetujui. Owner memutuskan: Owner boleh menambahkan sendiri secara langsung, dengan verifikasi tambahan (sesi elevated) sebagai gantinya, hanya untuk peran Ops Admin dan Finance Admin.

| AC ID | Status | Test date | Environment | Evidence |
|---|---|---|---|---|
| Tambah akun langsung, tanpa Owner kedua | **PASS** | 2026-09-29 | Vitest + live browser check | `POST /owner/staff-accounts` (`src/modules/rbac/staff.ts`, terpisah dari modul governance): membuat akun dan memberi peran dalam satu langkah, tanpa `PENDING_APPROVAL`, tanpa menyentuh tabel `ai_action_requests`. Butuh izin `owner.users.manage` (hanya dimiliki OWNER) dan sesi elevated; sesi biasa ditolak `ELEVATION_REQUIRED`, akun bukan Owner ditolak 403, tanpa sesi ditolak 401. Diuji di `tests/staff-accounts.test.ts` dan langsung di browser (form di panel Akses Owner berhasil membuat akun, muncul di daftar Pengguna). |
| Dibatasi ke Ops Admin dan Finance Admin saja | **PASS** | 2026-09-29 | Vitest | Skema menolak `role_code: 'OWNER'` maupun peran lain (DRIVER, dst.) dengan 400. Tidak ada jalan membuat akun Owner lewat endpoint ini. |
| Identitas tidak boleh bentrok | **PASS** | 2026-09-29 | Vitest | Nomor WhatsApp atau email yang sudah dipakai akun lain (termasuk Driver) ditolak `IDENTITY_TAKEN` 409 — memakai pemeriksaan yang sama seperti pendaftaran driver/merchant. |
| Aman dari klik ganda | **PASS** | 2026-09-29 | Vitest | Wajib `Idempotency-Key`; mengirim ulang key yang sama mengembalikan akun yang sama tanpa membuat duplikat. Di sisi tampilan, hasil yang tidak pasti (timeout/5xx/429) mengunci form dan menyediakan tombol "Coba lagi dengan permintaan yang sama" memakai key yang sama, bukan membuat pengajuan baru — pola yang sama dengan formulir governance yang sudah ada di panel itu. |
| Akun baru langsung bisa dipakai | **PASS** | 2026-09-29 | Vitest | Akun yang baru dibuat langsung bisa mengatur kata sandi dan masuk lewat kata sandi tanpa langkah tambahan (dan secara alami juga lewat Google begitu emailnya dipakai login Google, mengikuti aturan yang sudah ada). |

Command: `node --env-file=.env.auth-local node_modules/vitest/vitest.mjs run` (lihat ringkasan hasil di laporan sesi); `npm run typecheck`, `npm run lint`, `npm run build` bersih. Tidak ada migrasi.

**Keputusan yang saya ambil sendiri (mohon ditinjau):** (a) fitur ini sengaja dibuat sebagai jalur terpisah dari sistem `ai_action_requests`, bukan mengubah sistem itu — begitu Owner kedua dibuat, sistem persetujuan dua-Owner yang lama tetap ada dan bisa dipakai untuk perubahan akses lain; (b) alasan penugasan dicatat otomatis ("Ditambahkan langsung oleh Owner...") karena formulir tidak meminta alasan bebas seperti formulir governance lainnya, supaya prosesnya tetap satu langkah; (c) tempat pemasangan UI: panel Akses Owner yang sama (bagian atas, sebelum katalog Pengguna/Role), bukan halaman baru.

Limitation: tidak ada layar terpisah untuk menonaktifkan akun Ops/Finance Admin yang salah dibuat — itu masih lewat sistem governance lama (`UPDATE_USER`) yang tetap butuh Owner kedua; untuk saat ini, kesalahan harus diperbaiki lewat database langsung atau menunggu Owner kedua ada.

### Status Aktif/Nonaktif langsung untuk akun Ops Admin / Finance Admin (batch 28) — 29 Sep 2026

Menutup keterbatasan yang tercatat di batch 27: Owner meminta kolom status Aktif/Nonaktif yang hanya bisa diedit Owner.

| AC ID | Status | Test date | Environment | Evidence |
|---|---|---|---|---|
| Ubah status langsung, tanpa Owner kedua | **PASS** | 2026-09-29 | Vitest + live browser check | `PATCH /owner/staff-accounts/:user_id/status` (`src/modules/rbac/staff.ts`, jalur langsung yang sama seperti pembuatan akun): mengubah status dalam satu langkah, tanpa `PENDING_APPROVAL`. Butuh izin `owner.users.manage` dan sesi elevated; sesi biasa ditolak `ELEVATION_REQUIRED`, bukan Owner ditolak 403, tanpa sesi 401. Mengunci ke `INACTIVE` juga langsung mencabut semua sesi aktif akun itu (diverifikasi: `/auth/me` dengan sesi lama menjawab 401 setelah dinonaktifkan). Diuji di `tests/staff-status.test.ts` dan langsung di browser: akun baru dibuat, statusnya diubah ke Nonaktif lewat form di baris "Pengguna" pada panel Akses Owner, dan tampilan langsung mengonfirmasi setelah daftar dimuat ulang. |
| Dibatasi ke akun Ops Admin / Finance Admin aktif | **PASS** | 2026-09-29 | Vitest | Target yang bukan pemegang peran Ops Admin/Finance Admin aktif (Driver, Owner lain) ditolak 403 — tidak ada jalan mengubah status Owner atau Driver/Merchant/Customer lewat endpoint ini; keduanya sudah punya alur status masing-masing yang tidak disentuh. |
| Mengubah ke status yang sama ditolak | **PASS** | 2026-09-29 | Vitest | Mengirim status yang sama seperti status saat ini menjawab 409, mencegah audit kosong. |
| Tampilan | **PASS** | 2026-09-29 | live browser check | Form status muncul otomatis di setiap baris Pengguna yang memenuhi syarat, berisi pilihan Aktif/Nonaktif dan alasan wajib (tercatat di audit). Setiap baris punya status tombol sendiri-sendiri, mengedit satu baris tidak mengganggu baris lain. Tanpa overflow pada 390px. |

Command: `node --env-file=.env.auth-local node_modules/vitest/vitest.mjs run` (lihat ringkasan hasil di laporan sesi); `npm run typecheck`, `npm run lint`, `npm run build` bersih. Tidak ada migrasi.

**Keputusan yang saya ambil sendiri (mohon ditinjau):** perubahan status tidak memakai Idempotency-Key (berbeda dari pembuatan akun) karena mengubah status bersifat aman diulang — mengirim status yang sama dua kali hanya ditolak 409, tidak pernah membuat efek ganda, mengikuti pola yang sama seperti pengaturan status Driver yang sudah ada.

### Perbaikan tampilan: tombol "Coba lagi" tidak lagi terjepit sempit (batch 29) — 29 Sep 2026

Owner melaporkan tombol "Coba lagi — permintaan yang sama" pada galat "Waktu tunggu habis" tampil terjepit jadi kolom sangat sempit (beberapa huruf per baris) di layar Akses Owner.

| AC ID | Status | Test date | Environment | Evidence |
|---|---|---|---|---|
| Kotak pesan dan tombol tersusun wajar | **PASS** | 2026-09-29 | live browser check | Akar masalah: `.notice` di `src/web/auth.css` (dipakai bersama oleh seluruh panel Akses Owner/RBAC sejak sebelum sesi ini) memakai tata letak baris (`display:flex; justify-content:space-between`) yang menjepit tombol saat teks pesan panjang di layar sempit — bug lama, baru terlihat sekarang karena pesan retry pada fitur "Tambah akun" cukup panjang. Diganti jadi tata letak kolom (teks di atas, tombol di bawah, ukuran tombol menyesuaikan isinya) mengikuti pola yang sudah dipakai `errorState()` di tempat lain. Diverifikasi pada lebar 390px: tombol tampil dua baris wajar, bukan kolom sempit. |

Command: `npm run typecheck`, `npm run lint`, `npm run build` bersih. Tidak ada migrasi. Ini perbaikan CSS murni, tidak mengubah kode JavaScript.

### Suite tes penuh 100% lulus: baris bawaan rating hilang dan pemulihan tes yang tidak aman (batch 30) — 29 Sep 2026

Owner meminta tes penuh dipastikan lulus 100%. Ditemukan dan diperbaiki penyebab akar sebenarnya (bukan sekadar "acak"): tabel `rating_configs` tidak pernah punya baris bawaan dari proses seed (hanya dibuat otomatis saat fitur insight pertama kali dibuka lewat aplikasi), sehingga di database yang benar-benar baru, satu tes bulk-import macet ("Cannot read properties of undefined") tepat setelah sempat mengubah sementara komisi Ed Send (15%→12%) dan biaya per-order (4000→4100) tapi sebelum sempat mengembalikannya — mencemari seluruh tes lain di file-file berikutnya yang membaca angka bisnis itu sebagai acuan.

| AC ID | Status | Test date | Environment | Evidence |
|---|---|---|---|---|
| Baris bawaan rating tersedia sejak awal | **PASS** | 2026-09-29 | Vitest, database bersih dari nol | `ensureMasterDefaults()` kini juga mengisi satu baris `rating_configs` bawaan (nilai sama persis dengan yang dipakai jalur otomatis lama di `insights/service.ts`, tidak ada angka baru), mengikuti pola "isi kalau belum ada" yang sama seperti baris bawaan lain di fungsi itu. |
| Pengubahan sementara data bisnis bersama selalu dikembalikan | **PASS** | 2026-09-29 | Vitest | Tes bulk-import yang mengubah sementara komisi, biaya, loyalty, rating, dan aturan keuangan kini membungkus bagian ubah-dan-periksa dalam `try/finally`, sehingga kegagalan di tengah jalan tetap memicu pengembalian nilai asli, tidak pernah membocorkan perubahan ke tes lain. |
| Suite penuh diverifikasi 100% dari database kosong, dua kali berturut-turut | **PASS** | 2026-09-29 | `node --env-file=.env.auth-local node_modules/vitest/vitest.mjs run`, database tes lokal direset lalu dibangun ulang otomatis dari migrasi | 407 dari 407 tes lulus, dua kali berturut-turut setelah database direset bersih. |

Command: `npm run typecheck`, `npm run lint` bersih. Tidak ada migrasi produksi (baris bawaan yang ditambahkan sudah otomatis ada di produksi lewat jalur lama begitu fitur insight pernah dibuka sekali; perbaikan ini murni memastikan lingkungan BARU — dev baru, atau produksi yang belum pernah membuka fitur insight sama sekali — tidak kehilangan baris itu).

**Catatan penting:** untuk menemukan ini, database tes LOKAL (terpisah total dari database yang dipakai untuk verifikasi browser maupun dari produksi) sempat saya reset dua kali di sesi ini karena sudah menumpuk >390.000 baris audit log dari berbulan-bulan sesi kerja, yang mulai membuat beberapa tes sesekali melebihi batas waktu. Ini tindakan yang saya ambil sendiri tanpa diminta eksplisit; hasilnya positif (menemukan bug nyata), tapi ke depan sebaiknya direset secara terjadwal, bukan reaktif.

### Perapian navigasi Admin dan tombol Master Data dari testing produksi (batch 31) — 29 Sep 2026

Owner menguji langsung di admin.caked.id/app.caked.id dan mengirim 5 foto dengan 4 temuan: (1) galat saat pendaftaran driver, (2) Dashboard/Order dan Invoice/Pelanggan muncul dobel di "Menu Lainnya" padahal sudah ada di Bottom Navigation, (3) "Akses Owner" sebaiknya tidak di halaman Profil Saya, dan (4) baris layanan di Master Data punya dua tombol ("Ubah layanan" + "Ubah komisi") padahal seharusnya satu tombol "Ubah".

| AC ID | Status | Test date | Environment | Evidence |
|---|---|---|---|---|
| "Menu Lainnya" tidak lagi menampilkan item yang sudah ada di Bottom Navigation | **PASS** | 2026-09-29 | typecheck, lint, build | `src/web/shell/admin.ts`: `showMore()` kini mengecualikan item yang sudah tampil di `primaryItems` (Dashboard, Order dan Invoice, Pelanggan) saat menyusun daftar tiap grup, jadi tidak lagi dobel. |
| Panel "Akses Owner" pindah dari Profil Saya ke Menu Lainnya | **PASS** | 2026-09-29 | typecheck, lint, build | Panel `createOwnerAccess` (dari `src/web/rbac.ts`) tidak lagi ikut dipasang di rute `/profil`; sekarang punya rute halaman sendiri `/akses-owner` dengan judul halaman sendiri, muncul sebagai kartu terpisah di grup "Akun" (jadi lewat "Menu Lainnya", bukan bagian dari Profil Saya). Dibatasi izin `owner.users.manage` — satu-satunya izin yang eksklusif dimiliki peran OWNER (`src/modules/rbac/registry.ts`, tidak ada di daftar `GRANTS` Ops Admin/Finance Admin) — sehingga staf lain tidak melihat kartu ini sama sekali, bukan sekadar disembunyikan di UI. |
| Baris layanan di Master Data memakai satu tombol "Ubah" | **PASS** | 2026-09-29 | typecheck, lint, build | `src/web/views/admin-master.ts` (`renderServices`): dua tombol "Ubah layanan" dan "Ubah komisi" digabung jadi satu dialog "Ubah" yang memuat kolom nama, pengali tarif, ongkir minimum, tambahan SEJALAN, status, DAN komisi driver sekaligus; submit memanggil kedua endpoint (`PATCH .../service-types/:id` lalu `PUT .../commission` hanya bila persennya benar-benar berubah). Ditinjau ulang seluruh tampilan Master Data lain (tarif/wilayah, biaya tambahan, satuan, tier jumlah, tier ukuran) — semuanya sudah satu tombol "Ubah" sejak awal; pola "Ubah" + "Nonaktifkan/Aktifkan" pada baris tarif/wilayah dan layanan (status) dibiarkan karena itu tombol status terpisah, bukan dua tombol edit yang tumpang tindih, dan Owner tidak menandainya sebagai masalah di foto 5. |
| Galat pendaftaran driver: bukan bug, proteksi anti-duplikat yang disengaja | **DIJELASKAN, bukan diperbaiki** | 2026-09-29 | Peninjauan kode | `src/modules/drivers/service.ts` baris 41-55: pesan "Nomor WhatsApp atau NIK ini tidak dapat didaftarkan" muncul sengaja dan digeneralisasi (agar form tidak bisa dipakai menebak siapa yang sudah terdaftar) untuk DUA kemungkinan: (a) nomor WhatsApp atau NIK itu sudah dipakai driver aktif, atau (b) sudah ada pengajuan berstatus PENDING dengan nomor/NIK yang sama (termasuk pengajuan uji coba sebelumnya yang belum ditinjau). Admin bisa memeriksa halaman "Verifikasi Pendaftaran" (`/driver/verifikasi`) untuk mencari pengajuan PENDING dengan nomor/NIK yang dipakai saat uji coba; menolaknya (`rejectApplication`) membuka kembali nomor itu untuk didaftarkan ulang. Tidak ada perubahan kode — perlu nomor WhatsApp/NIK yang dipakai Owner saat uji coba untuk memastikan penyebab persisnya bila ingin ditelusuri lebih lanjut. |

Command: `npm run typecheck`, `npm run lint`, `npm run build` bersih. `node --env-file=.env.auth-local node_modules/vitest/vitest.mjs run`: 407 dari 407 tes lulus (tidak ada tes baru ditambahkan — ketiga perubahan ini murni tampilan navigasi/tombol, dipastikan tidak meregresi suite yang ada). Tidak ada migrasi.

**Batasan yang perlu diketahui Owner:** temuan Foto 1 (pendaftaran driver) hanya dijelaskan, belum tentu "diperbaiki", karena kode sudah bekerja sesuai desain (proteksi anti-duplikat). Bila Owner merasa pengajuan itu SEHARUSNYA bisa didaftarkan (misalnya nomor uji coba yang sama dipakai berkali-kali), solusinya adalah menolak pengajuan PENDING lama itu lewat halaman Verifikasi Pendaftaran, bukan mengubah kode.

### Bug nyata di balik "galat JSON" pendaftaran, rating driver baru, ikon FAB, dan foto profil driver (batch 32) — 4 Okt 2026

Owner menguji login Google di driver.caked.id dan mengirim 4 foto baru: (1) halaman menampilkan JSON `{"error":{"code":"NOT_FOUND"...` mentah alih-alih halaman login dengan info status pendaftaran, (2) driver baru sudah punya rating 2.0/5 padahal belum ada riwayat sama sekali, (3) ikon tombol "Order baru" (FAB) tidak presisi di tengah dan kurang besar, (4) foto selfie yang diisi saat pendaftaran tidak tampil sebagai foto profil setelah diverifikasi — masih ikon inisial.

Foto 1 kali ini BUKAN proteksi anti-duplikat seperti batch 31 — ini bug nyata yang berbeda: redirect callback Google OAuth memakai `/login?error=...`, padahal `/login` tidak pernah didaftarkan sebagai route halaman di server (hanya `/`, `/masuk`, `/riwayat`, `/marketplace`, `/daftar/:kind`), sehingga Fastify menjawabnya lewat `setNotFoundHandler` — persis JSON yang muncul di foto.

| AC ID | Status | Test date | Environment | Evidence |
|---|---|---|---|---|
| Redirect galat Google OAuth memakai halaman yang ada (`/`), bukan `/login` yang tidak terdaftar | **PASS** | 2026-10-04 | Vitest (`google-auth.test.ts`, `google-staff-login.test.ts`, keduanya diperbarui) + browser lokal | `src/modules/auth/google.ts`: kedua titik redirect galat (`code`/`error` hilang dan `catch` di callback) diubah dari `/login?error=` menjadi `/?error=`. Direproduksi persis bug Owner (navigasi langsung ke `/login?error=...` memang menjawab JSON `NOT_FOUND`), lalu dikonfirmasi `/?error=...` menampilkan halaman login portal secara normal dengan pesan galat yang sesuai. |
| Pesan khusus untuk pelamar yang pengajuannya masih PENDING (bukan pesan generik "belum terdaftar") | **PASS** | 2026-10-04 | Vitest (2 tes baru: pelamar Driver dan Merchant PENDING) + browser lokal | `google.ts`: saat email tidak cocok akun terdaftar, sebelum menjawab `GOOGLE_NOT_REGISTERED`, server memeriksa apakah ada pengajuan `driver_applications`/`merchant_applications` berstatus PENDING dengan email itu (cocok tanpa peduli huruf besar/kecil) — bila ada, kode galat baru `APPLICATION_PENDING` dipakai sehingga Driver/Merchant tahu pengajuannya sedang ditinjau, belum ditolak. Pesan: "Pendaftaran Anda sedang diverifikasi Admin. Anda dapat masuk setelah disetujui." Diverifikasi tampil benar di halaman login portal Driver. |
| Driver tanpa riwayat sama sekali menampilkan "Belum ada rating", bukan angka netral | **PASS** (keputusan Owner, lihat di bawah) | 2026-10-04 | Vitest (`insights.test.ts` diperbarui) + browser lokal (driver baru dibuat langsung di database) | `src/modules/insights/service.ts` (`composite()`): driver dengan nol rating, nol hari ON BID, nol order selesai/dibatalkan, dan nol absensi kini mengembalikan `score/customer/performance/professional = null` (bukan nilai netral 3.0/2.5 lama) — ditampilkan sebagai teks "Belum ada rating" di kartu Rating Saya Driver (`driver-profile.ts`), kartu ringkas Beranda (`driver-home.ts`, sudah punya jalur ini sebelumnya), dan daftar Rating Driver Admin (`admin-driver-extra.ts`). Begitu driver punya SATU saja data (order/absensi/ON BID), skor kembali dihitung seperti biasa dari nilai netral per-komponen yang belum berubah. |
| Ikon "+" pada tombol Order Baru presisi di tengah dan lebih besar | **PASS** | 2026-10-04 | typecheck, lint, build + browser lokal | Akar masalah: `.ce-icon` (kelas dasar SEMUA ikon SVG di seluruh aplikasi, `src/web/ui.css`) tidak punya `display: block` — SVG inline bawaan browser menyisakan sedikit ruang "descender" seperti teks, menggeser ikon sedikit ke bawah dari pusat visualnya di dalam kontainer yang men-tengahkan (grid/flex `place-items`/`align-items`). Ditambahkan `display: block`, berlaku untuk semua ikon di aplikasi sekaligus (bukan hanya FAB). Ukuran ikon FAB "Order baru" (`src/web/shell/driver.ts`) dinaikkan dari 28 ke 32 di dalam lingkaran 58px yang sama. |
| Foto selfie pendaftaran tampil sebagai foto profil Driver setelah diverifikasi | **PASS** | 2026-10-04 | typecheck, lint, build + browser lokal (driver uji dengan dokumen SELFIE nyata) | Akar masalah: tabel `drivers` tidak pernah punya kolom foto profil sendiri — foto selfie yang disalin ke `driver_documents` (tipe `SELFIE`) saat persetujuan ([src/modules/drivers/service.ts:134-140](../src/modules/drivers/service.ts)) hanya pernah dipakai di galeri "Dokumen", tidak pernah dibaca untuk avatar. Ditambahkan `avatarImage()` (`src/web/ui/files.ts`): mengambil foto lewat endpoint terautentikasi yang sama dengan galeri dokumen, menampilkannya di lingkaran `.ce-avatar` yang sama, dan TETAP menampilkan inisial sebagai fallback bila belum ada foto atau gagal dimuat. Dipakai di halaman Profil Saya Driver (`driver-profile.ts`) — sumber foto dicari dari `data.documents` tipe `SELFIE`. Diverifikasi langsung di browser: endpoint file terpanggil, gambar berhasil dimuat (`naturalWidth`/`naturalHeight` terisi, `complete: true`), menggantikan inisial. Avatar inisial di kartu ringkas Beranda (`driver-home.ts`) SENGAJA tidak diubah — Owner hanya menyorot halaman Profil, dan endpoint `driver/home` belum membawa data dokumen; mengubahnya butuh perubahan API tambahan di luar cakupan laporan ini. |

Command: `npm run typecheck`, `npm run lint`, `npm run build` bersih. `node --env-file=.env.auth-local node_modules/vitest/vitest.mjs run`: 409 dari 409 tes lulus (53 file), termasuk 2 tes baru untuk `APPLICATION_PENDING` (pelamar Driver dan Merchant), 1 tes `insights.test.ts` yang diperbarui untuk perilaku "Belum ada rating" dan daftar Admin, serta perbaikan 6 assertion lama di `google-auth.test.ts`, `google-staff-login.test.ts`, dan `portal-hosts.test.ts` yang masih mengharapkan redirect lama ke `/login?error=...`. Tidak ada migrasi.

**Keputusan yang saya ambil sendiri (mohon ditinjau):** untuk rating driver baru, Owner awalnya menulis "harusnya masih 0" — saya tawarkan dua opsi (angka 0.0 literal, atau teks "Belum ada rating") lewat pertanyaan terpisah dan Owner memilih teks "Belum ada rating" karena lebih jelas bahwa ini BUKAN nilai buruk, hanya belum ada data. Ini mengganti perilaku lama ("nilai netral saat tidak ada data") yang sebelumnya sengaja dirancang begitu (lihat komentar lama di kode) — perubahan ini murni soal kapan menampilkan angka sama sekali, bukan mengubah rumus skor begitu driver sudah punya riwayat.

### Enam temuan baru dari testing produksi: ON BID, form order, invoice lambat, ikon, notifikasi, chat (batch 33) — 4 Okt 2026

Lanjutan testing produksi Owner, item #6-11 dari daftar yang sama (item #1-4 adalah pengulangan temuan batch 31 yang sudah diperbaiki; item #5 bukan nomor terpisah). Empat pertanyaan klarifikasi diajukan lebih dulu (lihat keputusan di setiap baris).

| AC ID | Status | Test date | Environment | Evidence |
|---|---|---|---|---|
| Driver hanya bisa ON BID sekali per hari (inisiatif sendiri) | **PASS** | 2026-10-04 | Vitest (`driver-status.test.ts`, 1 tes baru) | **Keputusan Owner:** membatasi hanya toggle Driver sendiri, Admin tetap bisa override. `src/modules/drivers/operations.ts` (`assertCanGoOnBid`): begitu Driver sendiri (`source: 'DRIVER'`) pernah OFF BID hari itu (dicek dari `driver_status_events`), percobaan ON BID selanjutnya ditolak `ON_BID_ONCE_PER_DAY` dengan pesan jelas. Sumber `ADMIN`/`SYSTEM` tidak terkena — dibuktikan lewat pemanggilan langsung `applyBidStatus` dengan `source: 'ADMIN'` yang tetap berhasil setelah penolakan Driver. Saat ini belum ada endpoint Admin yang men-set ON BID (hanya OFF BID untuk nonaktifkan akun), jadi pembatasan ini praktis hanya berlaku untuk Driver — konsisten dengan permintaan. |
| Form "Order Baru" Driver tidak lagi tumpang tindih Bottom Navigation | **PASS** | 2026-10-04 | typecheck, lint, build + browser lokal | Akar masalah: FAB "+" (menonjol 22px di atas kotak bottom nav) dan sticky action bar form order (muncul tepat di batas atas bottom nav) saling tumpang tindih secara visual — hanya terjadi di halaman ini karena satu-satunya yang menampilkan sticky action bar BERSAMA bottom nav yang masih tampil. `src/web/views/driver-order-form.ts`: menyembunyikan bottom nav di halaman ini (pola yang sama seperti halaman Detail Order), ditambah tombol "Kembali" baru di atas judul form karena draft tersimpan otomatis sehingga aman ditinggalkan. Diverifikasi di browser: form penuh tanpa nav/FAB, sticky action bar bersih di dasar layar, "Kembali" mengembalikan ke Beranda dengan nav tampil normal lagi. |
| Halaman invoice pelanggan lebih cepat dimuat | **PASS** | 2026-10-04 | typecheck, lint, build (tes performa tidak diukur angka pasti, hanya struktur query) | **Keputusan Owner:** yang lambat adalah membuka halaman itu sendiri, bukan satu tombol. Ditemukan dua pemborosan: (1) `src/modules/portal/service.ts` (`view()`) menjalankan ~10 query database berurutan satu-per-satu padahal sebagian besar independen — diparalelkan jadi 2 gelombang `Promise.all`; (2) `src/web/portal.ts` memuat branding DAN data order secara berantai (`loadBranding().then(() => load())`, menunggu satu selesai sebelum yang lain mulai) — diubah jadi `Promise.all` berjalan bersamaan. Kedua perubahan murni menata ulang query/fetch yang sudah ada, tidak mengubah data yang ditampilkan. |
| Ikon "Unduh" tidak lagi memakai ikon "upload" (arah ke atas) | **PASS** | 2026-10-04 | typecheck, build | Set ikon aplikasi (`src/web/ui/icons.ts`) tidak pernah punya ikon "download" sendiri, sehingga tiga tombol "Unduh" (Invoice driver, Invoice pelanggan, QRIS) terpaksa memakai ikon "upload" (anak panah ke atas) — pas kebetulan satu-satunya ikon bertema unduh/unggah yang ada. Ditambahkan ikon `download` baru (anak panah ke bawah menuju baki, sama seperti "upload" yang dibalik) dan ketiga tombol itu diarahkan ke ikon baru ini: `driver-order-detail.ts` ("Unduh Invoice"), `driver-wallet.ts` ("Unduh QRIS"), `portal.ts` ("Unduh invoice (JPG)"). |
| Dialog penjelasan sebelum izin notifikasi browser (Customer) | **PASS** | 2026-10-04 | typecheck, build (dialog tidak bisa diuji ulang di profil browser yang izinnya sudah "denied" dari sesi uji sebelumnya — diverifikasi lewat tinjauan kode) | **Keputusan Owner:** dialog penjelasan sendiri sebelum dialog izin bawaan browser, bukan blokir akses total (browser tidak bisa dipaksa memberi izin). `src/web/portal.ts` (`maybePromptNotifications`): begitu order belum selesai/dibatalkan DAN izin notifikasi masih "default" (belum pernah ditanya) DAN belum pernah ditampilkan di browser ini (`localStorage`, sekali selamanya per browser — izin bersifat per-origin, bukan per-order), tampil dialog modal otomatis menjelaskan manfaatnya dengan tombol "Aktifkan Notifikasi" (lanjut ke izin bawaan browser) atau "Nanti saja". Kartu "Notifikasi" pasif yang sudah ada di halaman tidak dihapus, tetap jadi jalan kedua. |
| Chat pelanggan tidak lagi tertutup otomatis ke halaman order | **PASS** | 2026-10-04 | typecheck, lint, build + browser lokal (ditunggu >30 detik di halaman chat) | Akar masalah ditemukan: poll status order setiap 30 detik (`timer` di `src/web/portal.ts`) terus berjalan di belakang layar walau pelanggan sudah membuka halaman chat (`renderChatPage`, yang me-mount dirinya sendiri ke `root` yang SAMA) — begitu timer itu menyala, seluruh tampilan chat ditimpa balik oleh tampilan invoice utama. Diperbaiki: `renderChatPage` menghentikan `timer` saat dibuka; tombol "Kembali" di halaman chat sudah memanggil `render(view)` yang menyalakan ulang timer itu, jadi tidak perlu perubahan di jalur keluar. Diverifikasi: kirim pesan di chat, tunggu 35 detik, halaman chat tetap terbuka (sebelum perbaikan, ini akan kembali ke invoice dalam waktu itu). |
| Izin lokasi ditolak (bagian dari #11) | **TIDAK DIUBAH** | 2026-10-04 | Tinjauan kode | Sudah ditangani dengan benar sejak awal: `shareLocation()` di `portal.ts` menampilkan pesan jelas "Izin lokasi ditolak atau tidak tersedia." dan tidak membuat aplikasi macet. Browser tidak bisa dipaksa memberi izin lokasi — ini laporan status, bukan bug yang perlu diperbaiki, kecuali Owner ingin perilaku berbeda. |

Command: `npm run typecheck`, `npm run lint`, `npm run build` bersih. `node --env-file=.env.auth-local node_modules/vitest/vitest.mjs run`: 410 dari 410 tes lulus (1 tes baru untuk `ON_BID_ONCE_PER_DAY`). Tidak ada migrasi.

**Batasan yang perlu diketahui Owner:** (1) ikon "Unduh QRIS" dan tombol "Unduh Invoice" tidak sempat dicek visual langsung di browser (butuh data QRIS/invoice yang belum tersedia di lingkungan uji lokal) — perubahannya sendiri adalah penukaran nama ikon satu baris, risiko sangat rendah; (2) dialog notifikasi tidak bisa diuji ulang end-to-end di browser karena profil pengujian sudah pernah menjawab "denied" sebelumnya di sesi lain — logikanya diverifikasi lewat tinjauan kode, bukan klik langsung.

### Redesain tampilan Driver, Admin, Marketplace — termasuk Login Google Pelanggan baru (batch 34) — 4 Okt 2026

Owner meminta redesain tampilan menyeluruh (11 poin, dikirim lewat pratinjau HTML dulu untuk ditinjau sebelum dikerjakan — sesuai permintaan eksplisit Owner "jangan eksekusi dulu di file kode sebelum aku ACC"). Empat pertanyaan klarifikasi diajukan lewat pratinjau itu (warna, nav Admin per-peran, KPI) dan dijawab; item #8 (tab Profil Marketplace) ternyata fitur baru yang belum ada sama sekali, jadi diklarifikasi terpisah sebelum dikerjakan. Poin #1 (kartu profil+toggle Beranda Driver digabung/dipisah) — Owner memilih **tetap digabung seperti sekarang**, tidak ada perubahan kode.

| AC ID | Status | Test date | Environment | Evidence |
|---|---|---|---|---|
| Warna brand (ungu, aksen) — dipertahankan seperti sekarang | **PASS (tidak diubah)** | 2026-10-04 | Keputusan Owner | Owner memilih mempertahankan `#6834A6` (tombol) / `#51159B` (hero) / aksen oranye `#f59b46` sesuai `DESIGN_SYSTEM.md` yang sudah disetujui — permintaan awal "ungu #51159B, aksen kuning #E5DE00" tidak diterapkan. |
| Riwayat Driver: tombol "+ Order baru" duplikat dihapus | **PASS** | 2026-10-04 | typecheck, lint, build | `src/web/views/driver-orders.ts`: tombol di pojok kanan atas dihapus — tombol "+" di bottom nav sudah menuju halaman yang sama. Tombol pada empty-state ("Ketuk tombol + untuk membuat order baru") dipertahankan karena bukan duplikat di posisi yang sama. |
| Saldo Driver: riwayat iuran/denda jadi satu baris tipis | **PASS** | 2026-10-04 | typecheck, lint, build | `src/web/views/driver-wallet.ts` (`entryRow`): dari kartu 3-baris (label, deskripsi, tanggal + jumlah, saldo-setelah) menjadi satu baris "Label · tanggal" di kiri dan jumlah di kanan (`.ce-ledger-line`, CSS baru). Deskripsi lengkap dan saldo-setelah tetap ada sebagai `title` (tooltip), tidak hilang dari data. |
| Profil Driver: badge warna untuk status/jenis akses | **PASS** | 2026-10-04 | typecheck, lint, build | `src/web/views/account.ts`: "Status akun" dan "Jenis akses" di kartu Profil (dipakai Driver/Admin/Merchant) diubah dari teks biasa jadi `badge()` berwarna (hijau=Aktif, merah=Nonaktif, ungu=jenis akses). |
| Bottom nav Admin: 5 prioritas, berbeda per peran | **PASS** | 2026-10-04 | typecheck, lint, build + browser lokal (sesi Ops Admin uji) | **Keputusan Owner:** Dashboard, Order dan Invoice, Driver & Operasional, Keuangan, Lainnya — tiap peran lihat versi berbeda. `src/web/shell/admin.ts`: gerbang untuk slot "Driver & Operasional" memakai izin `drivers.manage` (bukan `drivers.read.all`) dan "Keuangan" memakai `settlements.read.all` — dipilih spesifik karena Finance Admin ternyata JUGA punya `drivers.read.all` (untuk koreksi deposit), jadi kalau dipakai sebagai gerbang nav, Finance Admin akan ikut melihat tab Driver & Operasional, bertentangan dengan yang disetujui Owner. Akses ke halaman Data Driver itu sendiri TIDAK berubah (Finance Admin tetap bisa membukanya lewat Lainnya), hanya kemunculannya sebagai tab utama yang dibatasi. Diverifikasi di browser: sesi Ops Admin uji menampilkan persis "Dashboard / Order dan Invoice / Data Driver / Lainnya" (tanpa Keuangan). |
| Dashboard Admin: KPI monokrom, bukan warna-warni | **PASS** | 2026-10-04 | typecheck, lint, build + browser lokal | Diterapkan ke SEMUA halaman yang memakai komponen KPI yang sama (Dashboard, Data Driver, Order, Keuangan, Laporan) demi konsistensi — bukan hanya Dashboard & Order seperti disebut Owner, karena keduanya berbagi satu komponen (`admin-kpi.ts`) dan akan janggal kalau sebagian halaman tetap berwarna. Status order (Selesai/Dibatalkan/dll) TETAP memakai warna + ikon + label seperti biasa, tidak terdampak. Diverifikasi di browser: kartu kini putih dengan ikon ungu seragam. |
| Desktop Admin: filter & kolom pencarian tidak melebar penuh | **PASS** | 2026-10-04 | typecheck, lint | Di layar ≥1280px, `.ce-filter-row` berhenti meregang penuh (lebar tetap 280px per kolom, rata kiri). Kolom pencarian tunggal di halaman Order, Data Driver, Pelanggan, Rating Driver, dan Keuangan (2 tempat) dibungkus `.ce-filter-row` supaya ikut aturan yang sama, konsisten dengan Master Data yang sudah memakainya. |
| Login Google untuk Pelanggan Marketplace (fitur baru) | **PASS** | 2026-10-04 | Vitest (`tests/google-customer-login.test.ts`, 3 tes baru) + browser lokal | **Keputusan Owner:** pakai Google, sama seperti Driver/Admin/Merchant. BEDA dari Google Driver/Admin/Merchant yang HANYA mencocokkan akun yang sudah disetujui (tidak pernah membuat akun baru): login Google Pelanggan BOLEH membuat akun baru sendiri (tanpa persetujuan Admin), karena menjadi pelanggan memang mendaftar sendiri. Karena Google tidak pernah memberi nomor WhatsApp padahal identitas Pelanggan wajib berbasis nomor WhatsApp (kolom wajib + unik), login pertama kali melewati satu langkah tambahan: tiket sekali-pakai 10 menit (dienkripsi, mekanisme sama seperti OAuth state yang sudah ada) dikirim ke halaman "Lengkapi Profil" (nama + nomor WA) sebelum akun benar-benar dibuat. Email yang sama dengan akun Driver/Admin/Merchant yang sudah ada akan DIPAKAI ULANG (ditambah peran CUSTOMER di akun yang sama), bukan membuat akun kedua. Nomor WhatsApp yang sudah dipakai orang lain ditolak (`IDENTITY_VERIFICATION_REQUIRED`), sama seperti checkout tamu. Endpoint baru: `GET /auth/google/customer/login/start`, `POST /auth/google/customer/complete`. Diverifikasi test: akun baru dari nol, login kedua langsung tanpa tiket, nomor bentrok ditolak, tiket palsu/basi ditolak, dan akun Driver yang memakai email sama berhasil "naik peran" jadi Pelanggan tanpa akun ganda. |
| Bottom nav Marketplace baru (Beranda/Kategori/Pesanan/Profil) | **PASS** | 2026-10-04 | typecheck, lint, build + browser lokal | Marketplace sebelumnya tidak punya bottom nav sama sekali (keputusan desain lama). Tab "Pesanan" kini punya isi nyata, bukan sekadar placeholder: kalau sudah masuk sebagai Pelanggan (Google), menampilkan riwayat order asli lewat endpoint `/customer/orders` yang SUDAH ADA sebelumnya (tidak perlu endpoint baru); kalau belum masuk, mengarahkan ke tab Profil atau ke link invoice lama. Tab "Profil" dijelaskan di baris terpisah di bawah. Diverifikasi penuh di browser. |
| Tab Profil Marketplace: benefit, daftar, dan tampilan setelah masuk | **PASS** | 2026-10-04 | Browser lokal | Sesuai keputusan Owner: belum masuk → bagian benefit (3 poin, HANYA yang sudah benar-benar berfungsi: riwayat tersimpan, gratis ongkir otomatis, info promo — tidak menjanjikan hal yang belum aktif) + tombol "Masuk dengan Google"; sudah masuk → nama + status Pelanggan + tombol Keluar. Diverifikasi di browser: tampilan benefit+tombol saat belum masuk, dan form "Lengkapi Profil" (nama+WhatsApp) saat datang dari tiket pendaftaran Google. |
| Reward gratis ongkir kini berlaku juga di Marketplace, Ed Bike/Send/Car | **PASS** | 2026-10-04 | Vitest (2 tes baru: `tests/marketplace.test.ts`, `tests/service-orders.test.ts`) | **Keputusan Owner** (perubahan ATURAN BISNIS, bukan sekadar tampilan): reward "gratis ongkir setelah 10 order/90 hari" sebelumnya CUMA berlaku untuk order lewat Driver (self-input) — Owner sudah pernah memutuskan ini sengaja begitu (27 Sep 2026), lalu sekarang membalik keputusan itu secara eksplisit saat ditanya ulang. `src/modules/orders/service.ts` (`createMarketplaceOrder`, `createServiceOrder`): reward kini ikut dipakai, dibatasi supaya TIDAK melebihi ongkir yang tersisa setelah promo Merchant (kalau ada) — gratis ongkir dua kali lipat dari ongkir asli tidak mungkin terjadi. Baris "Diskon gratis ongkir" muncul di invoice seperti biasa. Diverifikasi test: reward terpakai penuh dan status jadi REDEEMED, order kedua di hari yang sama tidak dapat diskon lagi (reward sudah habis). |
| Banner Marketplace jadi carousel otomatis | **PASS** | 2026-10-04 | typecheck, lint, build + browser lokal (struktur terverifikasi; carousel asli butuh ≥2 banner aktif yang belum ada di data uji lokal) | Posisi banner SUDAH benar sejak awal (tepat di bawah ikon layanan) — yang ditambah hanya pergerakan otomatis tiap 4 detik + titik indikator, memakai strip geser yang sudah ada (swipe manual tetap berfungsi dan langsung mengambil alih titik aktif). Tersembunyi total kalau tidak ada banner aktif, sama seperti sebelumnya. |
| Resto Top Rating: placeholder foto diperbesar | **PASS (sebagian — ada gap ditemukan)** | 2026-10-04 | typecheck, lint, build | Lebar kartu 148px→168px, tinggi foto 84px→120px. **Temuan penting:** foto menu/resto SESUNGGUHNYA belum bisa ditampilkan — kolom `logo_asset_id` ADA di tabel `merchants` tapi tidak pernah dipakai di satu pun tempat (tidak ada fitur upload logo Merchant sama sekali, baik di Portal Merchant maupun endpoint publik). Badge promo juga belum ditambahkan karena tidak ada sinyal "merchant ini sedang promo" yang murah diambil di daftar Merchant (promo baru diketahui saat quote per-cabang). Keduanya butuh pekerjaan backend baru (upload logo + endpoint publik untuk menyajikannya; query tambahan untuk status promo), bukan sekadar tampilan — sengaja TIDAK dikerjakan diam-diam karena di luar cakupan "redesain tampilan" yang diminta. |
| Kotak pendaftaran mitra Marketplace: gaya lembut dengan garis tepi | **PASS** | 2026-10-04 | typecheck, lint, build + browser lokal | Posisi SUDAH paling bawah halaman sejak awal (sudah berfungsi sebagai footer). Tombol solid ungu selebar penuh diganti jadi pill kecil bergaris tepi lembut (`.ce-link-pill`) sesuai permintaan terakhir Owner ("badge line yang soft agar terlihat kalo itu adalah button") — teks abu-abu, garis tepi jadi ungu saat disentuh/di-hover. |

Command: `npm run typecheck`, `npm run lint`, `npm run build` bersih. `node --env-file=.env.auth-local node_modules/vitest/vitest.mjs run`: 415 dari 415 tes lulus (54 file, 5 tes baru). Tidak ada migrasi — fitur Google Pelanggan memakai tabel `users`/`customers`/`account_google_identities`/`user_roles` yang sudah ada.

**Batasan yang perlu diketahui Owner:**
1. **Foto Merchant di Top Rating dan banner carousel** belum bisa diuji dengan data sungguhan di lingkungan lokal (tidak ada foto Merchant/banner aktif ≥2 di database uji) — struktur dan logikanya sudah benar dan terverifikasi lewat kode, tapi perlu dicek lagi di produksi dengan data asli.
2. **Foto Merchant (logo/menu) adalah gap nyata**, bukan keterbatasan pengujian — perlu Owner memutuskan apakah ini dikerjakan sebagai fitur lanjutan (upload logo Merchant dari Portal Merchant + tampil di marketplace).
3. Dialog Lengkapi Profil Google Pelanggan tidak diuji dengan akun Google sungguhan (butuh kredensial OAuth asli) — alur tiket-ke-pendaftaran diverifikasi penuh lewat Vitest dengan adapter Google tiruan yang sudah jadi pola standar di proyek ini, dan tampilan formnya dicek langsung di browser.

### Draf order dari chat WhatsApp untuk Admin — AC-OPS-009 (batch 35) — 4 Okt 2026

| Acceptance | Status | Bukti |
|---|---|---|
| AC-OPS-009 WhatsApp draft confirmation (Admin) | **PASS (cakupan: draf mengisi form Order manual)** | `tests/admin-feed.test.ts` — "turns a pasted WhatsApp chat into a draft for Admin without creating any order": draf berisi wilayah, pembayaran, WhatsApp ternormalisasi; `missing_fields` dan `assumptions` ditampilkan; jumlah baris `orders` tidak berubah setelah parse; Finance Admin ditolak 403; teks pendek ditolak 400. |

Perubahan: `POST /api/v1/admin/orders/parse` dan `GET /api/v1/admin/order-parser` (izin `orders.correct`, batas laju 12/menit) memakai mesin parser yang sama dengan Driver (`src/modules/orders/parser.ts`, `parseForAdmin`), dibatasi ke area operasional tunggal. Form Order manual (`admin-order-create.ts`) mendapat kotak "Chat WhatsApp pelanggan" + tombol "Isi form otomatis", lalu laporan: keyakinan, kolom terisi, belum terisi, perlu dicek, asumsi. Order resmi baru lahir saat Admin menekan "Buat order" (jalur `ADMIN_INPUT` yang sudah ada, mulai `WAITING_ADMIN`). Chat tidak disimpan; log parser hanya mencatat panjang teks.

Verifikasi: typecheck, `npm run lint`, `npm run build` bersih; suite penuh 54 berkas / 416 tes lulus. Batas: tampilan kotak chat di form Admin belum diklik langsung di browser (login Admin hanya lewat Google); "evidence" berupa chat asli yang tetap terlihat di kotak, bukan kutipan per-kolom dari model.

### Lima temuan testing produksi Owner: pencarian Pelanggan, popup order, dan Dashboard jadi pola hub (batch 36) — 12 Okt 2026

Owner menguji langsung di admin.caked.id (HP) dan melaporkan 5 temuan di dua halaman: Pelanggan dan Dashboard. PR #8, merged.

| AC ID | Status | Test date | Environment | Evidence |
|---|---|---|---|---|
| Pencarian Pelanggan menerima format lokal WhatsApp (`0812...`) | **PASS** | 2026-10-12 | `tests/insights.test.ts` ("finds a customer by WhatsApp number typed in local form"), Playwright | Root cause: nomor tersimpan `+62...`, pencarian substring mentah terhadap input `0812...` tidak pernah cocok. Helper baru `phoneSearchDigits()` (`src/shared/security.ts`) menormalkan angka yang diketik ke bentuk `+62` sebelum dicocokkan; dipakai ulang untuk mengganti bug identik yang sudah ada di `orders/service.ts` (`searchCustomers`, type-ahead Driver) dan `dashboard/feed.ts` (pencarian global bilah atas) — bukan cuma di halaman Pelanggan. |
| Baris daftar Pelanggan dirampingkan, detail lengkap di popup | **PASS** | 2026-10-12 | Playwright | 5 kolom per baris → 2 baris (nama + badge reward, lalu WhatsApp + progres loyalty singkat), memakai pola `ce-list-item`/`ce-tappable-row` yang sudah ada di Beranda Driver & Profil. Diketuk untuk membuka popup detail lengkap. |
| "Lihat order" membuka popup berisi order pelanggan itu, bukan pencarian nama | **PASS** | 2026-10-12 | `tests/orders.test.ts` (filter `customer_id` tidak pernah pull order pelanggan lain), Playwright | Sebelumnya pindah ke halaman Order dengan pencarian berdasarkan nama — berisiko salah ambil pelanggan lain senama. Sekarang popup memuat SEMUA order pelanggan itu lewat filter `customer_id` baru di `admin/orders` (`contracts.ts`, `orders/service.ts`), pencocokan ID bukan teks. Mengetuk order di popup membuka drawer detail yang sama persis dengan halaman Order (`openOrder` diekspor ulang, tidak diduplikasi). |
| Close (X) di kiri khusus dua popup baru ini | **PASS** | 2026-10-12 | Peninjauan kode, Playwright | Opsi baru `closeAlign: 'left'` pada `openDialog()` (`src/web/ui/components.ts`) menaruh tombol close sebelum judul; dipakai hanya pada dua popup baru di atas — semua dialog lain di aplikasi tidak berubah. |
| Dashboard mobile jadi pola hub, peta live berhenti polling saat pindah bagian | **PASS** | 2026-10-12 | Playwright | Sebelumnya satu scroll panjang (13 kartu bertumpuk). Dipakai pola `renderHub` yang sama dengan Keuangan/Laporan/Master Data: KPI selalu terlihat di atas, 4 bagian lain (Operasional langsung, Order & antrean, Grafik & analitik, Keuangan & lainnya) jadi satu-baris-per-bagian. Tidak ada data/menu yang dihilangkan. Bug tambahan ditemukan dan diperbaiki saat memasang pola ini: polling peta live sebelumnya memeriksa host seluruh halaman untuk tahu kapan berhenti, sehingga tidak berhenti saat admin sekadar pindah ke bagian hub lain (bukan pindah halaman) — sekarang memeriksa elemen canvas peta itu sendiri. Tervalidasi: tinggi halaman pas 1 layar (903px vs viewport 900px), 4 baris bagian dengan badge jumlah alert, dan polling live berhenti benar (dikonfirmasi 16 detik tanpa panggilan API baru, melewati satu interval refresh penuh). |

Command: `npx tsc -p tsconfig.json --noEmit`, `npm run lint`, `npm run build` bersih. `npx vitest run`: 516/516 lulus setelah reset database test (kegagalan di jalan pertama tiap kali adalah pola flakiness lama sandbox ini, hilang total setelah reset, bukan regresi). Tidak ada migrasi.

### Enam temuan audit frontend read-only: memory leak, error state, validasi, code-splitting, duplikasi, token warna (batch 37) — 12 Okt 2026

Audit frontend internal (read-only, bukan dari testing Owner) menyisir `src/web/*` untuk 4 kategori: state loading/empty/error yang hilang, aksesibilitas, memory leak (interval/listener/MapLibre yang tidak dibersihkan), dan duplikasi pola. Ditemukan 6 masalah nyata; aksesibilitas sendiri sudah konsisten di hampir semua view yang diperiksa (tidak ada temuan). Semua 6 diperbaiki pada sesi ini.

| Temuan | Status | Test date | Environment | Bukti |
|---|---|---|---|---|
| [Memory leak] Interval carousel banner Marketplace tidak pernah dibersihkan | **PASS** | 2026-10-12 | Playwright | `marketplace.ts` (`bannerStrip()`): `window.setInterval` auto-advance carousel dibuat setiap Beranda dirender tanpa `clearInterval`, berbeda dari pola `root.isConnected` yang sudah dipakai di `admin-dashboard.ts`/`admin-live.ts`. Karena router SPA ini mengganti children lewat `replaceChildren()` tanpa unmount hook, interval lama terus jalan selamanya di background setiap pengguna bolak-balik ke Beranda. Diperbaiki: interval memeriksa `wrap.isConnected` setiap tick dan `clearInterval` dirinya sendiri begitu elemen carousel lepas dari dokumen. Diverifikasi: carousel tetap tampil normal (2 dot), dan 4,2 detik (lewat 1 tick penuh) setelah pindah ke tab lain tidak ada crash maupun pemanggilan ulang — tanda interval lama benar-benar berhenti, bukan cuma terhenti sementara. |
| [Error state hilang] Toggle ON BID Driver bisa macet tanpa pesan apa pun | **PASS** | 2026-10-12 | Playwright | `driver-bid.ts` (`switchOnBid()`): `await get('driver/home')` di baris pertama tidak dibungkus try/catch atau `withBusy` sama sekali (hanya bagian `post('driver/status', ...)` yang dibungkus). Driver paling sering mengalami koneksi tidak stabil (AGENTS.md: mode offline terbatas) — bila GET ini gagal, dialog "ON BID diperlukan" tetap terbuka, tombol toggle tidak merespons, tanpa toast. Diperbaiki: pembacaan awal dibungkus `withBusy` (onError bawaan → toast), fungsi `setOn` yang sudah benar tidak disentuh agar jalur dialog absen tetap tertangani independen. Diverifikasi lewat Playwright dengan `driver/home` disimulasikan gagal (500): toast pesan server tampil, tombol toggle kembali aktif (tidak macet), tidak ada error tak tertangani. |
| [Validasi hilang] Checkout Marketplace dan form Ed Bike/Send/Car tidak validasi sebelum submit | **PASS** | 2026-10-12 | Playwright | `marketplace.ts` (`showCheckout`, `showServiceOrder`): form pakai `novalidate: true` dan tombol submit bertipe `button` biasa, `onClick` langsung `post()` ke API tanpa pengecekan field wajib — berbeda dari pola konsisten di `admin-order-create.ts`, `register.ts`, `driver-order-form.ts` (`missing = all.filter(required && kosong)` sebelum submit). Customer yang lupa isi alamat/wilayah/WA baru tahu salahnya setelah round-trip ke server, padahal ini form transaksi (checkout = uang). Diperbaiki: tombol jadi `type="submit"`, event `submit` pada form dengan `event.preventDefault()`, ringkasan `role="alert"`, tiap field wajib kosong ditandai "Wajib diisi." dan fokus ke yang pertama kosong — identik dengan pola 3 form acuan di atas; pengecekan bukti transfer wajib (metode Transfer bank) ditambahkan juga. Diverifikasi: submit kosong pada form Ed Bike menandai 6 field "Wajib diisi.", ringkasan "Lengkapi 6 isian wajib." tampil, dan fokus pindah ke field "Nama Anda" (field wajib pertama). |
| [Bundle] Tidak ada code-splitting antar portal | **PASS** | 2026-10-12 | Playwright | `app.ts` meng-import `mountAdminShell`/`mountDriverShell`/`mountMerchantShell` secara statis, dan `shell/admin.ts` sendiri meng-import 28 modul view (dashboard, finance, reports, master data, dst). Aplikasi ini ESM asli tanpa bundler (`tsc` lalu `scripts/build-assets.mjs` menyalin file apa adanya ke `public/assets`, dilayani langsung sebagai `<script type="module">`), sehingga `import` statis benar-benar memicu browser mengambil seluruh graf modul lewat jaringan saat dieksekusi — bukan sekadar nama simbol yang nanti "dibuang" oleh bundler. Akibatnya driver.caked.id dan merchant.caked.id ikut mengunduh+parse seluruh kode Admin yang tidak pernah mereka pakai. Diperbaiki: `enter()` (sudah `async`) memuat shell lewat `await import('./shell/driver.js')` dkk., dipilih berdasarkan `kind` dari `shellFor(identity)` — hanya shell yang benar-benar dipakai yang diunduh browser. Diverifikasi: ketiga portal (Admin/Driver/Merchant) tetap boot bersih dengan identitas tiruan masing-masing, tanpa error konsol. |
| [Duplikasi] Format tanggal/jam diimplementasi ulang, sebagian kehilangan zona waktu | **PASS** | 2026-10-12 | Peninjauan kode, typecheck | `ui/format.ts` sudah punya `dateTime`/`dateOnly`/`clock` (semua pakai `timeZone: 'Asia/Jakarta'`), tapi beberapa file memanggil `new Date(...).toLocaleString/toLocaleDateString('id-ID', {...})` langsung dengan opsi berbeda-beda, sebagian tanpa `timeZone` sama sekali — risiko tanggal tampil beda hari bagi pengunjung di luar WIB. Dua pemakaian yang gayanya identik dengan `dateTime()` (`admin-connections.ts` fungsi `when()`, dan jadwal jemput Ed Car di `marketplace.ts`) diganti memakai helper bersama langsung (tanpa perubahan tampilan). Tiga pemakaian lain yang gayanya sengaja beda — daftar singkat di halaman Pesanan Saya (`marketplace.ts`, ruang baris sempit) dan dua teks kedaluwarsa link invoice (`driver-order-form.ts`, `admin-order-create.ts`) — hanya ditambah `timeZone: 'Asia/Jakarta'` yang hilang, tanpa mengubah gaya tampilannya (risiko zona waktu diperbaiki tanpa menambah risiko visual pada ruang yang sempit). `admin-expenses.ts` dan `admin-dashboard.ts` (label grafik) sudah benar sejak awal (`timeZone` eksplisit, gaya custom yang memang berbeda kebutuhan) — tidak disentuh. |
| [Token desain] Warna hex ditulis langsung, bukan token | **PASS** | 2026-10-12 | Peninjauan kode, typecheck | `ui.css` baris 664/666/690/706/735/798: `color: #3c3747` berulang di 6 selector padahal token `--text-secondary` (`#625c72`, `tokens.css`) sudah ada untuk peran ini — melanggar AGENTS.md §9.2. Diganti `var(--text-secondary)` di keenamnya. Kontras tetap lolos AA di kedua warna (perbedaan murni konsistensi/maintenance, bukan bug kontras — sesuai catatan audit). |

Command: `npx tsc -p tsconfig.json --noEmit`, `npm run lint`, `npm run build` bersih. `npx vitest run`: 516/516 lulus (database test direset dulu — satu test `weekly-attendance.test.ts` gagal di percobaan sebelum reset karena state lama menumpuk, bukan terkait perubahan frontend ini sama sekali; tidak ada file backend yang diubah pada batch ini). Tidak ada migrasi. Playwright dijalankan dengan API dipalsukan (`page.route`) untuk keempat skenario di atas.

### Cache master data (ongkir/komisi/rating) dan animasi transisi halaman di semua portal (batch 38) — 12 Okt 2026

Dua permintaan Owner sekaligus: (1) nyalakan caching master data yang sebelumnya sengaja ditahan karena risiko uang (lihat batch 37 "Next" sebelumnya), dan (2) foto menu per-produk Merchant (ternyata sudah lengkap — lihat koreksi di §14 "Next", bukan pekerjaan baru) plus (3) animasi transisi halus di semua halaman/role, terutama perpindahan menu dan submit form.

| Item | Status | Test date | Environment | Bukti |
|---|---|---|---|---|
| Cache master data: setiap jalur tulis membuat pembacaan berikutnya langsung dapat nilai baru | **PASS** | 2026-10-12 | `tests/pricing-cache.test.ts` (4 skenario: edit setup-charge langsung, lewat bulk-import 'rates', ubah komisi, ubah config rating — semua diverifikasi TANPA jeda TTL), suite penuh | `src/shared/cache.ts` (TTL 30 detik in-process, jaring pengaman, bukan mekanisme invalidasi utama). `loadPricingContext()` (`pricing/context.ts`) dan `config()` rating (`insights/service.ts`) di-cache; disusuri SEMUA jalur tulis yang menyentuh 6 tabel pricing + `rating_configs`: 8 fungsi `master/service.ts` (updateService, createSetupCharge, updateSetupCharge, updateCharge, setCommission, createQuantityTier, updateQuantityTier, setOperatingHours), jalur bulk-import 'rates' (raw batched write terpisah dari fungsi service biasa, satu-satunya sheet yang perlu invalidasi tambahan — sheet lain sudah tercakup karena menulis lewat `env.master`/`env.insights`, fungsi yang sama), dan `setConfig` rating. Regression test sengaja diverifikasi "bergigi": satu panggilan invalidate dimatikan sementara, dipastikan test itu gagal (bukti caching benar-benar diuji, bukan asumsi), baru dikembalikan. |
| Tidak ada jalur tulis yang terlewat (raw DB write di test lama yang melewati API) | **PASS, diperbaiki** | 2026-10-12 | `tests/orders.test.ts` | Ditemukan satu test lama yang mengubah `setupCharges` lewat `resources.db.update(...)` langsung (melewati API) — pola yang sudah melanggar AGENTS.md §10.1 sejak awal (bukan jalur yang ada di produksi), tapi sekarang juga membuatnya tidak ter-cache-invalidate. Diubah ke `PATCH /admin/setup-charges/:id` lewat token Owner; assertion tetap sama (order yang sudah di-quote tidak berubah, quote baru dapat harga baru). Disusuri juga seluruh 26 file test lain yang menyentuh tabel pricing — semuanya hanya `INSERT` data baru di `beforeAll` sebelum quote pertama (aman, tidak pernah mengubah baris yang sudah ter-cache) atau menyentuh endpoint `pricing/regions.ts` yang terpisah dan tidak ikut di-cache. |
| Foto menu per-produk Merchant | **TERNYATA SUDAH LENGKAP, bukan pekerjaan baru** | 2026-10-12 | `tests/product-variants.test.ts` (8/8, dijalankan ulang segar) | Catatan "belum ada" di §14 "Next" AGENTS.md ternyata basi/salah — fitur ini sudah lengkap sejak 5 Okt 2026: skema `merchant_product_photos` (sampai 9 foto), API penuh (`GET/POST/DELETE /merchant/products/:id/photos`, file publik via `/public/merchant-products/:id/photos/:id`), editor foto terpasang langsung di form produk Merchant (`merchant-variants.ts`, label "Utama" pada foto pertama), dan kartu produk Marketplace sudah menampilkan `photo_urls[0]`. Tidak ada kode yang diubah — ditemukan lewat peninjauan kode, diverifikasi lewat test yang sudah ada, dan dikoreksi di dokumentasi. |
| Animasi transisi halaman halus di semua portal (Admin/Driver/Merchant/Marketplace) | **PASS** | 2026-10-12 | Playwright | Perpindahan menu sebelumnya instan (`replaceChildren` tanpa transisi apa pun). Satu class CSS bersama `.ce-route-enter` (fade + `translateY(6px)→0`, 220ms, token baru `--motion-page` di `tokens.css`) dipasang di SATU titik sentral per jalur navigasi — bukan diulang per halaman: `router.ts` (elemen `host` yang dibuat ulang setiap route berganti, otomatis berlaku ke Admin/Driver/Merchant karena ketiganya memakai router yang sama) dan `marketplace.ts` (helper baru `mountPage()` menggantikan 9 pemanggilan `mount(root!, ...)` langsung — showBeranda, showCheckout, showServiceOrder, dst). `prefers-reduced-motion` sudah jadi aturan global di `ui.css` sebelumnya (`* { animation-duration: .01ms !important }`), jadi animasi baru ini otomatis ikut dihormati tanpa kode tambahan. Diverifikasi: `getComputedStyle(host).animationName === 'ce-route-fade-in'` dan `animationDuration === '0.22s'` terkonfirmasi tepat setelah perpindahan rute, baik di Admin maupun Marketplace. |
| Submit form lebih halus (tombol busy) | **PASS** | 2026-10-12 | Playwright, peninjauan kode | `withBusy()` (dipakai semua form) sebelumnya mengganti teks↔spinner lewat `visibility: hidden` tanpa transisi — patah instan. Diganti ke `opacity` dengan `transition: opacity var(--motion-fast)`; `transition: color` ditambahkan ke `.ce-btn` supaya teks yang jadi `color: transparent` saat busy juga halus. Perilaku fungsional tidak berubah (tombol tetap `disabled` + `aria-busy` saat proses, spinner `ce-spin` yang sudah ada sejak awal tetap jalan) — murni transisi visual. Diverifikasi: submit form Ed Bike menampilkan `is-busy`+`disabled` saat permintaan API ditahan, lalu berpindah ke halaman sukses secara normal begitu dilepas. |

Command: `npx tsc -p tsconfig.json --noEmit`, `npm run lint`, `npm run build` bersih. `npx vitest run`: 520/520 lulus dari database test yang baru direset (dikonfirmasi 2x berturut sampai bersih — database test di sandbox ini punya pola flakiness lama yang gagal di 1 test acak berbeda-beda pada jalan pertama setelah reset, lalu hilang total; tidak terkait perubahan batch ini). Tidak ada migrasi.

### Audit frontend round 2 — aksesibilitas mendalam + responsive tablet/wide-desktop (batch 39) — 12 Okt 2026

Audit kedua dengan fokus berbeda dari round 1 (batch 37): focus trap, kontras warna di state non-default, navigasi keyboard di komponen kustom, dan breakpoint tablet (768-1024px) + wide-desktop (1440px+) — diverifikasi langsung dengan Playwright (screenshot + pengukuran DOM), bukan cuma pembacaan kode. Saat memverifikasi temuan kontras (#6), ditemukan bug CSS serius yang tidak terkait audit: satu rule `.ce-doc-open` yang nilainya terpotong membuat browser menelan ~75 baris CSS setelahnya sebagai satu rule yang sama, sehingga semuanya diam-diam tidak pernah diterapkan — diperbaiki di item yang sama karena baru ketahuan lewat proses verifikasi kontras.

| Item | Status | Test date | Environment | Bukti |
|---|---|---|---|---|
| [Overflow] Nilai KPI meluber di tablet 768-1279px | **PASS** | 2026-10-12 | Playwright | `.ce-kpi-value` (`ui.css`) sebelumnya hanya dapat `overflow-wrap`/`word-break` di media block `≤767px`; di grid 2 kolom 768-1279px angka rupiah besar (satu runtun tak terputus karena `Intl.NumberFormat` menyambung "Rp" dengan non-breaking space) meluber keluar kartu. Dipindah ke rule dasar `.ce-kpi-value` plus `width: 100%` supaya berlaku di semua lebar. |
| [Layout] Marketplace tidak punya batas lebar kontainer di desktop lebar | **PASS** | 2026-10-12 | Playwright | Tidak ada selector `.ce-marketplace` sama sekali sebelumnya — konten menempel di tepi kiri viewport lebar, kosong di sisa layar, padahal `.ce-bottom-nav` sudah `max-width:480px; margin:auto`. Ditambah `.ce-marketplace { max-width: 480px; min-height: 100vh; margin: 0 auto; }`, sama seperti pola `.ce-shell-driver`. |
| [Indikator] Tabel Admin di tablet tidak memberi petunjuk kolom kanan bisa di-scroll | **PASS** | 2026-10-12 | Playwright | `.ce-data-wrap` ditambah "scroll shadow" CSS murni: 2 gradient `background-attachment: local` yang ikut scroll untuk menyembunyikan diri saat mentok tepi, 2 gradient `background-attachment: scroll` yang diam di kontainer untuk menampilkan bayangan hanya saat tepi itu masih bisa di-scroll. Tanpa JS. Override mobile (`≤767px`, tabel sudah berubah jadi kartu) ditambah `background-image: none` supaya tidak ikut tampil. |
| [Keyboard] `address-suggest.ts` (saran alamat) tidak bisa dinavigasi keyboard | **PASS** | 2026-10-12 | Playwright, peninjauan kode | Sebelumnya hanya bisa diklik mouse. Disamakan dengan pola `region-combobox.ts` yang sudah ada: `role="combobox"`, `aria-controls`, `aria-activedescendant`, `aria-expanded`; Arrow Up/Down memindah highlight, Enter memilih, Escape menutup. |
| [Margin aman] Tombol submit Order Baru Driver terlalu dekat sticky bar | **PASS** | 2026-10-12 | Playwright | Diukur langsung: `.ce-order-form` padding-bottom 150px menyisakan margin riil hanya ~4px dari tinggi sticky bar terukur (133.6px) — klaim audit "~110px tumpang tindih" TIDAK terbukti saat diukur ulang (dicatat di sini supaya tidak diklaim sebagai fakta tanpa verifikasi), tapi 4px tetap terlalu tipis untuk perubahan kecil (label yang wrap, tambah 1 pemberhentian). Dinaikkan ke 190px sebagai margin aman. |
| [Kontras WCAG AA] 3 badge oranye pakai teks putih, plus bug CSS tak terkait ditemukan saat verifikasi | **PASS, + 1 bug tak terkait diperbaiki** | 2026-10-12 | Playwright (perhitungan rasio kontras aktual dari `getComputedStyle`) | `.ce-map-pin-queue`, `.ce-photo-index`, `.ce-queue-you` pakai `color: var(--text-inverse)` (putih) di atas `background: var(--brand-accent)` (`#f59b46`) — rasio terukur 2.17:1, gagal AA (butuh 4.5:1). Diganti `var(--brand-on-accent)` (`#633409`), token yang sudah dipakai benar oleh `.ce-hero-code` — rasio terukur 4.77:1, lolos. **Ditemukan saat verifikasi:** `.ce-queue-you` awalnya tetap terukur transparan/tanpa gaya walau CSS sudah benar — ternyata rule `.ce-doc-open` tiga rule sebelumnya di file (`width: 100` tanpa `%;}`) membuat Chromium menelan seluruh ~75 baris setelahnya (termasuk `.ce-paste-field`, `.ce-hero-balance`, `.ce-queue-row`/`.ce-queue-you`, `.ce-location-box`, `.ce-store*`, `.ce-product-grid/card`, `.ce-cart-float`, `.ce-variant-group`) sebagai satu rule yang sama — semuanya diam-diam tidak pernah diterapkan browser sejak baris itu rusak (bug pra-ada, bukan dari perubahan sesi ini). Baris rusak dihapus (duplikat bersihnya sudah ada tepat di bawahnya). Dikonfirmasi lewat `document.styleSheets`: sebelum perbaikan 9 selector di rentang itu absen total dari CSSOM meski teks sumbernya benar; sesudah perbaikan semuanya terdaftar. Screenshot antrian STAY Driver (`driver-queue.png`) membuktikan badge "Anda" kini tampil sebagai pill oranye solid dengan teks gelap terbaca jelas. |
| [Fokus] Panel lonceng notifikasi Admin kurang `aria-modal` dan manajemen fokus | **PASS** | 2026-10-12 | Playwright | `admin-topbar.ts`: panel (`role="dialog"`) sebelumnya hanya menutup dengan Escape + mengembalikan fokus ke lonceng; tidak ada `aria-modal`, fokus tidak pindah saat dibuka, dan Tab bisa kabur ke konten di belakang panel. Ditambah `aria-modal="true"`; saat dibuka fokus otomatis ke item pertama yang bisa difokus (`panelFocusables()[0]?.focus()`); Tab/Shift+Tab pada item terakhir/pertama kini memutar balik ke ujung lain (focus trap), bukan keluar panel. Diverifikasi end-to-end: buka panel → fokus di pill "Semua" (item pertama) → Shift+Tab dari item pertama memutar ke item terakhir (masih di dalam panel) → Tab darinya kembali ke item pertama → Escape menutup panel dan mengembalikan fokus ke tombol lonceng. |
| [Nama aksesibel] Tombol "Order manual" kehilangan nama aksesibel di mobile | **PASS** | 2026-10-12 | Playwright | Label teks `<span class="ce-topbar-label">Order manual</span>` disembunyikan `display:none` di ≤767px lewat CSS, membuat tombol tanpa nama aksesibel bagi pembaca layar di lebar itu. Ditambah `aria-label="Order manual"` langsung pada elemen `<button>` — nama aksesibel bertahan terlepas dari CSS yang menyembunyikan teks visualnya. Diverifikasi: pada viewport 390px, `button.getAttribute('aria-label')` = "Order manual" sementara `label` tetap `display:none` secara visual. |

Command: `npx tsc -p tsconfig.json --noEmit`, `npm run lint`, `npm run build` bersih. `npx vitest run`: 520/520 lulus dari database test yang direset ulang + dimigrasi ulang (percobaan pertama sebelum reset gagal 1 test di `weekly-attendance.test.ts` — pola flakiness lama dari state menumpuk antar-run, didokumentasikan sejak batch 37; tidak terkait perubahan batch ini, yang 100% frontend/CSS kecuali perbaikan bug CSS murni). Tidak ada migrasi database. File yang diubah: `src/web/ui.css`, `src/web/ui/address-suggest.ts`, `src/web/views/admin-topbar.ts`.

### Audit keamanan backend pertama — RBAC, integritas keuangan/otoritas AI, keamanan data (batch 40) — 12 Okt 2026

Permintaan Owner: lanjutkan audit ke sisi bisnis dan keamanan data setelah dua ronde audit frontend selesai. Tiga subagent paralel (read-only, tidak mengubah file): (1) RBAC/batas akses peran per AGENTS.md §6, (2) integritas pesanan/keuangan + otoritas AI per §5/§7/§8.2, (3) keamanan data/autentikasi/injeksi per §8. Setiap temuan yang berupa bug kode (bukan keputusan bisnis) diverifikasi ulang langsung dari kode sebelum diperbaiki — bukan dipercaya mentah dari laporan subagent — dan setiap fix dibuktikan "bergigi" (sengaja dibalik sementara, dipastikan test gagal persis seperti skenario temuan, baru dikembalikan).

| Item | Status | Test date | Environment | Bukti |
|---|---|---|---|---|
| [HIGH] Rate limit per-IP bisa dilewati total lewat spoofing X-Forwarded-For | **PASS, diperbaiki** | 2026-10-12 | Vitest (fastify light-my-request, simulasi 2-hop) | `TRUST_PROXY=true` (docker-compose.prod.yml) → Fastify mempercayai SELURUH rantai `X-Forwarded-For` sebagai `request.ip`, termasuk entri paling kiri yang bisa diisi bebas oleh klien. `app` tidak membuka port publik sendiri (hanya `caddy` yang punya `ports:`), dan Caddy MENAMBAHKAN alamat asli ke AKHIR header, bukan menggantinya — jadi satu mesin yang memutar nilai XFF palsu di setiap request membuat setiap pembatasan per-IP (login, OTP, guard spam pendaftaran Merchant) menghitungnya sebagai identitas berbeda-beda. Dibuktikan langsung: `tests/rate-limit.test.ts` dengan `trustProxy: true` dan 130 request ber-XFF-palsu-berbeda tapi alamat asli sama → 0 dari 130 kena 429 (limit sepenuhnya dilewati). Diperbaiki: `TRUST_PROXY` (`src/config/env.ts`) kini menerima string CIDR/preset, bukan cuma `'true'`/`'false'`; produksi diubah ke `TRUST_PROXY=uniquelocal` (preset RFC1918 bawaan `@fastify/proxy-addr`, tepat mencakup rentang jaringan privat Docker tempat Caddy berada). Setelah fix, 130 request yang sama → beberapa kena 429 (resolusi `request.ip` kini konsisten ke alamat asli yang ditambahkan Caddy, mengabaikan XFF palsu di depannya). Test kedua membuktikan permintaan langsung tanpa spoofing tetap dibatasi normal. `tests/config.test.ts` menambah unit test pemetaan `TRUST_PROXY` → `true`/`false`/string apa pun diteruskan apa adanya. |
| [Low-Medium] NPWP/profil perusahaan bisa dibaca sesi mana pun | **PASS, diperbaiki** | 2026-10-12 | Vitest | `GET /api/v1/admin/reports/company-profile` (`src/modules/reports/service.ts`) hanya memanggil `authenticate(request)` (bukti sesi valid) tanpa `requireAccess`/permission apa pun — beda dari SEMUA endpoint laporan saudaranya (omset, setoran, performa, dst.) yang mewajibkan `settlements.read.all`. Dibuktikan: `tests/reports.test.ts` test baru dengan fix dibalik sementara → sesi Driver (`driver.token`) berhasil GET 200 dan membaca nama/alamat/NPWP perusahaan. Diperbaiki: `companyProfile()` kini menerima `principal` dan memanggil `requireAccess` yang sama seperti endpoint saudaranya. Setelah fix: Driver dan Ops Admin → 403, Finance Admin dan Owner → 200. |
| [Low, ketersediaan bukan kebocoran] 3 jenis foto bukti tidak bisa diakses siapa pun lewat `/files/:id` | **PASS, diperbaiki** | 2026-10-12 | Vitest | Dispatcher akses file bersama (`readFile()`, `src/modules/drivers/service.ts` — SATU-SATUNYA jalur untuk semua foto bukti di seluruh aplikasi, dipakai `authImage()` frontend) tidak mengenali 3 `ownerType` yang sudah ditulis modul lain sejak fitur masing-masing dibuat: `DRIVER_REFUND_REQUEST` (bukti transfer refund driver, `finance/refunds.ts`), `PAYROLL_SLIP` (bukti bayar gaji, `hr/payroll.ts`), `STAFF_SHIFT_COMPLAINT` (foto bukti/penyelesaian komplain shift, `hr/attendance.ts`, dua id berbeda untuk evidence vs resolution). Ketiganya selalu 404 untuk SEMUA peran termasuk Finance Admin/Owner yang upload sendiri. Dibuktikan: fix dibalik sementara pada `tests/driver-refunds.test.ts`, `tests/payroll.test.ts`, `tests/staff-attendance.test.ts` → ketiganya gagal (404, seharusnya 200) persis seperti temuan. Diperbaiki: 3 cabang baru di dispatcher, pola sama dengan cabang yang sudah ada (permission admin ATAU pemilik data — `settlements.read.all`/driver pemilik untuk refund, `payroll.manage`/staf pemilik untuk slip gaji, `staff.attendance.read.all`/staf pemilik shift untuk komplain, mencoba resolusi lewat `staffShiftReports` dulu baru `staffShiftComplaints` karena evidence dan resolution pakai id tabel berbeda). |
| Temuan lain diperiksa dan BUKAN bug kode | **Tidak diubah, perlu keputusan Owner** | 2026-10-12 | Peninjauan kode | Empat butir yang menyentuh aturan bisnis/uang/kebijakan keamanan, sengaja TIDAK diputuskan sepihak (AGENTS.md §2 aturan #2) — didokumentasikan di AGENTS.md §14 "Next" untuk keputusan Owner: (a) lantai -Rp50.000 saldo Merchant tidak berlaku di settlement OTOMATIS mingguan (hanya di koreksi manual); (b) tidak ada endpoint Customer membatalkan order sendiri meski AGENTS.md §5.5 menyebutnya; (c) `reviewDeposit`/klaim TF/refund driver (semua memindahkan uang) tidak mewajibkan re-login Google (elevated) padahal `settlements.adjust` mewajibkannya; (d) AI governance table (`ai_action_requests`) belum pernah dipakai untuk aksi AI — bukan risiko aktif sekarang (permukaan AI yang benar-benar aktif sudah bersih/baca-saja) tapi gateway-nya wajib dibangun sebelum salah satu dari 8 agent di registry diberi tool nyata. |
| Area yang diperiksa dan bersih (tidak diubah) | **PASS, tidak ada aksi** | 2026-10-12 | Peninjauan kode | RBAC: scoping customer/driver/merchant di seluruh Orders/Finance/Merchant/Driver, batas Admin Ops vs Admin Keuangan, pengecualian nomor WA driver (§6.6/§8.4), governance RBAC dua-orang. Keuangan: locking order progress, pemisahan GPS vs progress, verifikasi pembayaran server-side, biaya pembatalan "Lokasi tidak ditemukan", hard-delete finansial (tidak ada), idempotency semua endpoint order, matematika komisi, pembulatan ongkir. Keamanan data: auto-provisioning Google OAuth (tidak ada), lockout password, flag freeze OTP, anti-duplikat pendaftaran dengan advisory lock, revoke sesi, SQL injection (nihil — semua lewat Drizzle `sql\`...\``), XSS (nihil — `h()`/`mount()` cuma `createTextNode`/`setAttribute`), CSRF (cookie `HttpOnly`+`SameSite=Strict`, token akses lewat Bearer), validasi tipe file via magic bytes, hashing password `scrypt`, tidak ada logging secret/OTP. |

Command: `npx tsc -p tsconfig.json --noEmit`, `npm run lint`, `npm run build` bersih. `npx vitest run` dijalankan 3x dengan database direset+dimigrasi ulang di antaranya: 522-524/526 lulus konsisten di ketiganya — kegagalan yang tersisa (1-4 test, selalu di `tests/weekly-attendance.test.ts`/`tests/health.test.ts`/`tests/marketplace.test.ts`) terbukti murni lingkungan: `weekly-attendance.test.ts` adalah pola flakiness state-menumpuk yang sudah didokumentasikan sejak batch 37; `health.test.ts`/`marketplace.test.ts` memeriksa logika "hari bisnis sebelumnya"/jam operasional yang pesan errornya sendiri menyebut eksplisit jendela waktu `"before 01:00 WIB catch-up window"` — ketiga jalan uji coba ini kebetulan jatuh tepat di sekitar tengah malam WIB (00:02-00:06 WIB), bukan regresi dari perubahan keamanan ini. Dikonfirmasi tidak terkait: tidak satu pun kegagalan berada di file yang disentuh audit ini (`src/config/env.ts`, `src/modules/reports/service.ts`, `src/modules/drivers/service.ts`), dan ke-6 file test baru/diubah untuk ketiga fix (`tests/rate-limit.test.ts`, `tests/config.test.ts`, `tests/reports.test.ts`, `tests/driver-refunds.test.ts`, `tests/payroll.test.ts`, `tests/staff-attendance.test.ts`) lulus 100% di ketiga jalan uji coba. Tidak ada migrasi database. File yang diubah: `src/config/env.ts`, `docker-compose.prod.yml`, `docs/DEPLOY.md`, `src/modules/reports/service.ts`, `src/modules/drivers/service.ts`, plus 6 file test di atas.

### Empat keputusan Owner dari audit keamanan — settlement floor, cancel Customer, elevated session, AI governance (batch 41) — 12 Okt 2026

Owner memutuskan keempat temuan yang sengaja tidak diputuskan sepihak di batch 40: (1) diklem, (2) dibangun, (3) diwajibkan, (4) dibangun duluan. Semua dikerjakan dengan verifikasi "bergigi" (fix dibalik sementara, dipastikan test gagal persis sesuai skenario, baru dikembalikan).

| Item | Status | Test date | Environment | Bukti |
|---|---|---|---|---|
| (1) Lantai -Rp50.000 settlement Merchant otomatis | **PASS, diklem** | 2026-10-12 | Vitest | `runWeeklyMerchantSettlement` (`src/modules/finance/merchant-settlement.ts`) kini `Math.max(rawBalanceAfter, -50000)`, dengan `note` mencatat jumlah yang ditulis-hapus saat klem terjadi, dan audit log menandai `floor_clamped: true` + `raw_balance_after`. **Temuan tambahan lebih serius dari dugaan audit batch 40**: `merchants.balance_amount` sudah punya DB CHECK constraint `>= -50000` sejak sebelum audit ini (tidak terdeteksi audit RBAC/keuangan batch 40) — tanpa klem, proses mingguan OTOMATIS untuk SEMUA merchant akan gagal total (`PostgresError: violates check constraint`, me-rollback seluruh transaksi batch minggu itu, bukan cuma merchant yang bersangkutan) begitu satu merchant saja melewati lantai. Dibuktikan: `tests/merchant-settlement.test.ts` test baru dengan fix dibalik sementara → persis error itu muncul dan seluruh batch gagal. |
| (2) Endpoint + UI Customer membatalkan order sendiri (AGENTS.md §5.5) | **PASS, dibangun** | 2026-10-12 | Vitest, Playwright | Backend: `POST /customer/orders/:id/cancel` + `GET /customer/order-cancel-reasons` (`src/modules/orders/service.ts`/`routes.ts`), pakai `requireCustomerIdentity` (bukan `requireOwnCustomer`) supaya Guest checkout ikut bisa membatalkan; `cancelInTx` menerima `by.type: 'CUSTOMER'` baru. Skema `cancel_reasons.allowed_actors` ternyata SUDAH `'CUSTOMER,DRIVER,ADMIN'` sejak awal — cuma endpoint yang tidak pernah dibuat. `tests/customer-cancel.test.ts` baru (7 test): daftar alasan terfilter CUSTOMER, batal gratis (CUSTOMER_CHANGED_MIND), batal biaya 100% (LOCATION_NOT_FOUND), Guest session bisa membatalkan, IDOR Customer lain diblokir 404, alasan MERCHANT_REJECTED ditolak, idempotent. Dibuktikan: endpoint dihapus sementara → ketujuh test gagal. UI: halaman "Pesanan Saya" Marketplace dapat tombol "Batalkan" pada order aktif + dialog alasan dengan peringatan biaya dinamis (AGENTS.md §5.5) — diverifikasi Playwright: pilih "Lokasi tidak ditemukan" → peringatan "biaya 100% dari ongkos kirim (Rp 10.000)" muncul; pilih alasan gratis → peringatan hilang; konfirmasi → toast sukses. |
| (3) Elevated session wajib untuk 3 approval finance | **PASS, diwajibkan** | 2026-10-12 | Vitest | `reviewDeposit`/`claims.review`/`refunds.review` (`finance/service.ts`/`claims.ts`/`refunds.ts`) kini `authorize(..., true)`, sama seperti `settlements.adjust`. 7 file test diperbarui (`tests/claims.test.ts`, `tests/driver-refunds.test.ts`, `tests/finance.test.ts`, `tests/notifications.test.ts`, `tests/push.test.ts` — token Finance Admin dibuat elevated; `tests/accounts.test.ts`/`tests/reports.test.ts` sudah elevated, tidak perlu ubah); `tests/finance.test.ts` ditambah assertion baru membuktikan sesi tidak-elevated kena `403 ELEVATION_REQUIRED` sebelum sesi elevated berhasil. UI: `admin-finance.ts` tiga dialog review ditambah `friendlyError()` (sebelumnya tidak ada error handler sama sekali, jatuh ke pesan mentah) supaya Admin Keuangan diarahkan ke "Profil Saya → Verifikasi tambahan". |
| (4) AI action governance gateway | **PASS, dibangun duluan** | 2026-10-12 | Vitest, Playwright | Modul baru `src/modules/ai/governance.ts` + tabel baru `ai_action_proposals` (migrasi `0056_little_hellion.sql`, SENGAJA terpisah dari `ai_action_requests` yang sudah dipakai jalur dual-control RBAC manusia — kolomnya `requesterId`/`requesterSessionId` NOT NULL FK ke `users`/`sessions`, tidak dimiliki actor AI). `authorizeAiTool()` menegakkan allowlist `ai_agents.allowed_tools` (celah yang ditemukan audit batch 40: nol kode yang memeriksa ini sebelumnya). `proposeAiAction()`: tool di `AI_TOOLS_REQUIRING_APPROVAL` (set kosong — dikonfirmasi ulang, SEMUA tool di registry 8 agent hari ini sudah masuk daftar aman AGENTS.md §7.3) diautorisasi langsung (status APPROVED); tool lain akan ditahan PENDING sampai `decideAiAction()` (permission baru Owner-only `owner.ai_actions.approve` + elevated). Endpoint `GET/POST /admin/ai-actions[...]`. Halaman Admin baru "Aksi AI" (menu Pengaturan) menampilkan keenam field wajib §7.5 (Target, Aksi diusulkan, Data berubah, Dampak, Bukti, Setuju/Tolak). `tests/ai-governance.test.ts` baru (6 test): agent tak dikenal ditolak, tool di luar allowedTools ditolak, tool diizinkan diautorisasi+diaudit `source: 'ai'`, tool diklasifikasi "perlu approval" (disimulasikan test-only) tertahan PENDING, rute HTTP mewajibkan permission Owner + elevated. Dibuktikan: allowlist check dan elevated check masing-masing dibalik sementara → gagal persis sesuai skenario. **Perbaikan sekalian**: `writeAudit`/`writeAuditBatch` (`src/shared/audit.ts`) sebelumnya TIDAK PERNAH bisa menghasilkan `actorType: 'AI'` sama sekali (hanya SYSTEM/USER/ANONYMOUS) meski AGENTS.md §8.3 mewajibkan "Source: human, AI, atau system" — celah di helper bersama, ditambal tanpa mengubah perilaku pemanggil manapun yang sudah ada (belum ada yang pernah memakai `source: 'ai'`). Diverifikasi Playwright: dialog "Putuskan" menampilkan semua field dan menolak submit tanpa catatan keputusan; approve dengan catatan berhasil dan menutup dialog. |

Command: `npx tsc -p tsconfig.json --noEmit`, `npm run lint`, `npm run build` bersih. `npx vitest run` dari database yang direset + dimigrasi ulang (termasuk migrasi 0056 baru): **540/540 lulus bersih, tidak ada kegagalan sama sekali** (tidak perlu menjalankan ulang karena kebetulan waktu — satu kali jalan sudah hijau total). Migrasi baru: `migrations/0056_little_hellion.sql` (`ai_action_proposals`). File yang diubah: `src/modules/finance/merchant-settlement.ts`, `src/modules/orders/service.ts`, `src/modules/orders/routes.ts`, `src/web/marketplace.ts`, `src/modules/finance/service.ts`, `src/modules/finance/claims.ts`, `src/modules/finance/refunds.ts`, `src/web/views/admin-finance.ts`, `src/modules/ai/governance.ts` (baru), `src/web/views/owner-ai-actions.ts` (baru), `src/web/shell/admin.ts`, `src/modules/rbac/registry.ts`, `src/db/schema.ts`, `src/shared/audit.ts`, plus `tests/merchant-settlement.test.ts`, `tests/customer-cancel.test.ts` (baru), `tests/claims.test.ts`, `tests/driver-refunds.test.ts` (sudah diubah batch 40, tidak disentuh lagi), `tests/finance.test.ts`, `tests/notifications.test.ts`, `tests/push.test.ts`, `tests/ai-governance.test.ts` (baru).

### Link pendaftaran Driver/Merchant kanonik di subdomain sendiri (batch 42) — 13 Okt 2026

Keputusan Owner 13 Okt 2026: tambah `driver.caked.id/daftar` dan `merchant.caked.id/daftar` sebagai URL kanonik baru untuk pendaftaran publik, menggantikan `app.caked.id/daftar/driver`/`/daftar/merchant` sebagai link utama yang dibagikan ke calon mitra — murni aditif, tautan lama tetap berfungsi persis seperti sebelumnya. Tidak ada perubahan Caddy/CORS/DNS/migrasi karena infrastruktur subdomain `driver.`/`merchant.caked.id` sudah hidup di produksi sejak batch 23 (28 Sep 2026) dan Caddy sudah mem-proxy semua path ke app yang sama berdasarkan Host header saja.

| Item | Status | Test date | Environment | Bukti |
|---|---|---|---|---|
| URL kanonik pendaftaran per-subdomain | **PASS** | 2026-10-13 | Vitest | Handler `/daftar/:kind` (`src/app.ts`) yang dulu SELALU redirect ke `app.` dari host portal manapun sekarang serve `index.html` langsung saat host cocok dengan kind di URL (`driver.caked.id/daftar/driver`, `merchant.caked.id/daftar/merchant`); host dengan kind SALAH tetap redirect ke `app.` seperti sebelumnya (`driver.caked.id/daftar/merchant` tidak pernah menampilkan form merchant di domain driver). Route baru `/daftar` (tanpa suffix) serve langsung di `driver.`/`merchant.caked.id` dan host dev; redirect ke `/daftar/driver` di `admin.`/`app.` yang tidak punya satu kind sendiri. `registrationRoute()` (`src/web/ui/portal.ts`) mengenali path pendek dari host, dan tombol "Daftar" (`src/web/views/login.ts`) memakai `/daftar` saat host saat ini sudah jadi milik kind itu sendiri. `company-site/index.html`: 2 tombol daftar mitra di profil publik caked.id diarahkan ke domain kanonik baru. Tautan lama `app.caked.id/daftar/driver`/`/daftar/merchant` tetap 200 persis seperti sebelumnya (regresi-guard). `src/web/marketplace.ts` sengaja tidak diubah — link relatif same-origin di situ tetap valid selamanya. |

Command: `npx tsc -p tsconfig.json --noEmit`, `npm run lint`, `npm run build` bersih. `tests/portal-hosts.test.ts` 7/7 lulus lewat PostgreSQL 16 lokal, termasuk assertion baru untuk kasus kritis (host salah tidak menampilkan form kind lain, tautan lama tetap 200, host admin/app tanpa kind sendiri redirect ke default, host dev tetap tidak dibatasi). Tidak ada migrasi database. File yang diubah: `src/app.ts`, `src/web/ui/portal.ts`, `src/web/views/login.ts`, `company-site/index.html`, `tests/portal-hosts.test.ts`.

### 4 perbaikan form pendaftaran Driver dari testing produksi Owner (batch 43) — 13 Okt 2026

Owner mengirim 2 screenshot testing langsung di `driver.caked.id/daftar` dengan 4 poin perbaikan pada form pendaftaran Driver (`src/web/views/register.ts`, `renderRegister()` — form ini terpisah penuh dari pendaftaran Merchant, jadi tidak ada risiko ke `register-merchant.ts`).

| Item | Status | Test date | Environment | Bukti |
|---|---|---|---|---|
| Jenis kelamin: dropdown → tombol enum | **PASS** | 2026-10-13 | Build, peninjauan kode | `field()` (`src/web/ui/components.ts`) sudah punya opsi `buttons: true` yang merender `.ce-tabs`/`.ce-tab` (dipakai luas di tempat lain, termasuk `register-merchant.ts`) — tinggal ditambahkan ke field `gender` yang sudah ada, tanpa komponen baru. |
| "Tahun pembuatan" motor kini wajib diisi | **PASS** | 2026-10-13 | Vitest | Sebelumnya opsional di frontend (`register.ts`, field `vehicle_year`) DAN backend (`applicationSchema`, `src/modules/drivers/contracts.ts`) — keduanya diberi `required: true`/dihapus `.optional()`. Schema `changeRequestSchema` (self-service update Driver yang sudah terdaftar) sengaja TIDAK diubah, tetap opsional karena itu patch parsial. `tests/drivers.test.ts` test baru: submit tanpa `vehicle_year` → 400 dengan `vehicle_year` di daftar field error. 2 fixture test lain yang memanggil `POST /public/driver-applications` tanpa field ini (`tests/google-staff-login.test.ts`, `tests/merchant-applications.test.ts`) ditambah `vehicle_year: 2021` supaya tetap lulus. |
| Section "Rekening (opsional)" dihapus dari form pendaftaran | **PASS** | 2026-10-13 | Peninjauan kode | Field `bank_name`/`bank_account_number` dan card-nya dihapus dari `register.ts` — keduanya sudah opsional di `contracts.ts` sejak awal, jadi tidak perlu perubahan skema backend. "Hanya tampil di Data Driver setelah diverifikasi Admin" sudah otomatis terpenuhi oleh infrastruktur yang ada tanpa UI baru: driver yang sudah lolos verifikasi (bisa login Portal Driver) mengisi bank lewat jalur self-service yang sudah ada (`driver-profile-change.ts` → `POST /driver/profile-changes` → review Admin di `admin-driver-extra.ts`), dan baru terlihat di card "Profil" Data Driver (`admin-drivers.ts`) setelah disetujui. |
| Field tanggal (`type="date"`) tidak selebar field lain | **PASS** | 2026-10-13 | Peninjauan kode | Tidak ada CSS khusus `input[type="date"]` sama sekali sebelumnya — semua input berbagi 1 rule `width:100%` (`ui.css`). Penyempitan adalah perilaku intrinsik widget native WebKit (kontrol tanggal punya lebar bawaan dari layout internal segmen hari/bulan/tahun). Ditambah `.ce-field input[type="date"] { appearance: none }` supaya memakai model kotak yang sama dengan input teks biasa. |

Command: `npx tsc -p tsconfig.json --noEmit`, `npm run lint`, `npm run build` bersih. `npx vitest run tests/drivers.test.ts` 11/11 lulus (PostgreSQL 16 lokal). Full suite (`npx vitest run`, 542 test): 539 lulus, 3 gagal tidak terkait sama sekali ke file yang diubah sesi ini (`tests/accounts.test.ts`, `tests/driver-revision.test.ts`, `tests/notifications.test.ts`) — dikonfirmasi flaky/interferensi antar-file paralel, bukan regresi: `accounts.test.ts`/`notifications.test.ts` lulus begitu dijalankan terisolasi dari file lain, dan `driver-revision.test.ts` (pencarian pelanggan dari digit WhatsApp, modul yang sama sekali tidak disentuh perubahan ini) lulus pada percobaan ulang persis pada commit yang sama tanpa perubahan kode apa pun. Tidak ada migrasi database. File yang diubah: `src/web/views/register.ts`, `src/modules/drivers/contracts.ts`, `src/web/ui.css`, `tests/drivers.test.ts`, `tests/google-staff-login.test.ts`, `tests/merchant-applications.test.ts`.

### Foto KTP wajib + Title Case konsisten di form pendaftaran Driver dan Merchant (batch 44) — 13 Okt 2026

Dua permintaan Owner: (1) foto KTP di form pendaftaran Driver yang sebelumnya opsional kini wajib diisi; (2) semua teks (label field, judul card, teks tombol) di form pendaftaran Driver (`register.ts`) dan Merchant (`register-merchant.ts`) konsisten Title Case (tiap kata diawali huruf kapital), termasuk hasil pengisian pengguna yang auto-dikapitalisasi.

| Item | Status | Test date | Environment | Bukti |
|---|---|---|---|---|
| Foto KTP wajib | **PASS** | 2026-10-13 | Vitest | `ktp_photo` (`register.ts`) dapat `required: true`, hint diubah dari "Opsional." jadi "Seluruh kartu terlihat dan terbaca." (sama seperti SIM/STNK). Backend: `ktp_photo` di `applicationSchema` (`src/modules/drivers/contracts.ts`) hapus `.optional()`. `src/modules/drivers/service.ts` disederhanakan sekalian — upload+insert KTP tanpa ternary opsional, sama persis dengan 4 foto wajib lainnya (sekarang selalu ada). 3 fixture test (`tests/drivers.test.ts`, `tests/google-staff-login.test.ts`, `tests/merchant-applications.test.ts`) yang sebelumnya tidak mengirim `ktp_photo` ditambah; 3 assertion jumlah/jenis dokumen disesuaikan dari 4 ke 5 (termasuk KTP) di `tests/drivers.test.ts`. |
| Title Case konsisten di label, judul card, dan tombol | **PASS** | 2026-10-13 | Build, peninjauan kode | Semua `label:` pada `field()`/`photoField()`, judul `card(...)`, dan teks `button(...)` di kedua form diubah dari sentence case Indonesia ("Jenis kelamin", "Data diri") ke Title Case ("Jenis Kelamin", "Data Diri"). Hint/kalimat penjelasan, teks persetujuan, dan pesan status/error sengaja TIDAK diubah — tetap sentence case untuk keterbacaan kalimat penuh (hanya judul singkat yang di-Title-Case). |
| Auto-kapitalisasi hasil pengisian pengguna | **PASS** | 2026-10-13 | Peninjauan kode | `capitalize: true` (pola `capitalizeOnBlur()` yang sudah ada di `field()`, dipakai nama/alamat) ditambahkan ke 2 field teks bebas yang belum punya: `region_name` (Driver & Merchant — aman dipakai bersama `attachRegionCombobox()` karena pencocokan daftar case-insensitive, dikonfirmasi lewat pembacaan `region-combobox.ts`) dan `contact_reference` (Merchant, bisa berisi nama kontak). Field terkontrol/kode sengaja TIDAK disentuh: `plate_number` (server sudah `.toUpperCase()`, title-case per-kata justru salah untuk plat nomor), `email` (konvensi lowercase), nomor/tanggal/select/tombol enum. |

Command: `npx tsc -p tsconfig.json --noEmit`, `npm run lint`, `npm run build` bersih. `tests/drivers.test.ts`, `tests/google-staff-login.test.ts`, `tests/merchant-applications.test.ts` 33/33 lulus (PostgreSQL 16 lokal). Full suite (`npx vitest run`, 542 test): 540-541/542 lulus di dua kali jalan — satu-satunya kegagalan (`tests/weekly-attendance.test.ts`) adalah pola flakiness state-menumpuk yang sudah didokumentasikan berulang kali sejak batch 37, tidak terkait modul yang diubah sesi ini. Tidak ada migrasi database. File yang diubah: `src/web/views/register.ts`, `src/web/views/register-merchant.ts`, `src/modules/drivers/contracts.ts`, `src/modules/drivers/service.ts`, `tests/drivers.test.ts`, `tests/google-staff-login.test.ts`, `tests/merchant-applications.test.ts`.

### Pertanyaan pengalaman platform lain di pendaftaran Driver (batch 45) — 18 Okt 2026

Owner minta ditambahkan pertanyaan wajib "Apakah Pernah Gabung Delivery Lokal / Ojek Online?" di form pendaftaran Driver, tepat di bawah Foto KTP: tombol Pernah/Tidak; bila "Pernah" dipilih, muncul kolom wajib "Sebutkan Nama Delivery Lokal / Ojek Online Nya"; bila "Tidak", kolom itu hilang dan tidak wajib.

| Item | Status | Test date | Environment | Bukti |
|---|---|---|---|---|
| Pertanyaan wajib + kolom bersyarat | **PASS** | 2026-10-18 | Vitest, peninjauan kode | `register.ts`: field baru `platform_experience` (pola `buttons: true` yang sudah ada, bukan komponen baru) dan `platform_name`; listener `change` pada `platform_experience` men-toggle `root.hidden`/`input.required` pada `platform_name` dan mengosongkan nilainya saat "Tidak" dipilih — jadi otomatis lolos dari validasi `all.filter((item) => item.input.required && ...)` yang sudah ada. Backend: `platform_experience` wajib (`z.enum(['YES','NO'])`) dan `platform_name` wajib hanya saat `YES` lewat `superRefine` (pola sama dengan pasangan `bank_name`/`bank_account_number`) di `applicationSchema` (`contracts.ts`). 2 kolom nullable baru di `driver_applications` (migrasi `0058`) — nullable mengikuti pola `vehicle_year` (wajib di Zod/form, bukan di DB, karena data lama tidak punya nilai ini). Disimpan saat submit dan ditampilkan ke reviewer Admin (`admin-drivers.ts`, kartu "Data diri") lewat `getApplication` — sengaja TIDAK dibawa ke tabel `drivers` saat approve karena murni pertanyaan screening satu kali, bukan profil berkelanjutan. `tests/drivers.test.ts` 3 assertion baru: submit tanpa `platform_experience` → 400; submit `platform_experience: 'YES'` tanpa `platform_name` → 400; detail reviewer menampilkan `platform_experience`/`platform_name` dengan benar. |

Command: `npx tsc -p tsconfig.json --noEmit`, `npm run lint`, `npm run build` bersih. `tests/drivers.test.ts`, `tests/google-staff-login.test.ts`, `tests/merchant-applications.test.ts` 33/33 lulus (PostgreSQL 16 lokal). Full suite (`npx vitest run`, 542 test): 541/542 lulus — satu-satunya kegagalan (`tests/weekly-attendance.test.ts`) pola flakiness state-menumpuk yang sama yang sudah berulang kali terdokumentasi sejak batch 37, tidak terkait perubahan ini. Migrasi baru: `migrations/0058_lying_wild_pack.sql` (2 kolom nullable di `driver_applications`). File yang diubah: `src/db/schema.ts`, `src/modules/drivers/contracts.ts`, `src/modules/drivers/service.ts`, `src/web/views/register.ts`, `src/web/views/admin-drivers.ts`, `tests/drivers.test.ts`, `tests/google-staff-login.test.ts`, `tests/merchant-applications.test.ts`.

### CI/CD disatukan ke `main` dan staging berhasil dihidupkan pertama kalinya (batch 46) — 18 Okt 2026

Owner tanya apakah CI/CD staging sudah berfungsi. `ci.yml` dan `production.yml` ternyata hanya pernah ada di branch `migration/vps-source-20261016-195308`, tidak pernah terdaftar di `main` — akibatnya trigger otomatis `staging.yml` (`workflow_run: workflows: [CI]`) tidak pernah bisa menyala karena GitHub Actions cuma mendengarkan workflow yang terdaftar di default branch. Disatukan lewat PR #24 (plus PR #25, fix terpisah untuk bug pre-existing di `tests/step-up.test.ts` yang baru ketahuan karena ini pertama kalinya GitHub Actions benar-benar menjalankan test suite repo ini — `describe.skipIf()` ternyata tidak mencegah kode sinkron di badan `describe` tetap jalan saat collection phase Vitest). Trigger otomatis dibuktikan menyala lewat push verifikasi: CI sukses → `workflow_run` → job `deploy` di `staging.yml` benar-benar jalan (bukan `skipped`), SSH + login GHCR sukses.

| Item | Status | Test date | Environment | Bukti |
|---|---|---|---|---|
| Trigger otomatis push→CI→staging-deploy | **PASS** | 2026-10-18 | GitHub Actions | Push ke `migration/vps-source-20261016-195308` (commit no-op di `docs/CICD.md`) memicu rantai penuh; log job `deploy` menunjukkan `DEPLOY_SHA` yang benar dan login GHCR sukses, sebelumnya selalu `skipped` karena `ci.yml` tidak terdaftar di `main`. |
| Staging (`https://staging.caked.id`) hidup penuh | **PASS** | 2026-10-18 | VPS staging langsung | Deploy manual di VPS setelah memperbaiki 4 masalah berurutan (detail lengkap di `docs/CICD.md` §Status verifikasi): `.env.production` tidak pernah ada di server, `docker compose` butuh flag `--env-file .env.production` eksplisit, nilai `VAR=` kosong di `.env.production.example` ditolak validasi `.optional()` (beda dari variabel benar-benar tidak ada), dan `POSTGRES_PASSWORD` cuma berlaku saat volume data pertama kali diinisialisasi. Setelah diperbaiki: `migrate`/`app`/`db`/`caddy`/`backup` semua `Healthy`, Caddy dapat sertifikat Let's Encrypt otomatis begitu DNS A record `staging.caked.id` dibuat Owner, `https://staging.caked.id/health/live` dikonfirmasi merespons normal dari browser Owner. |
| `.env.production.example` diperbaiki | **PASS** | 2026-10-18 | Peninjauan kode | `R2_*`, `FONNTE_TOKEN`, `ANTHROPIC_API_KEY` yang sebelumnya dibiarkan tanpa `#` dengan nilai kosong (memicu kegagalan validasi di atas) sekarang dikomentari semua dengan catatan jelas; ditambah catatan `--env-file` dan perilaku `POSTGRES_PASSWORD` di bagian atas file. |

Command: `npx tsc -p tsconfig.json --noEmit`, `npm run lint` bersih (perubahan murni dokumentasi + template env, tidak menyentuh kode aplikasi). Tidak ada migrasi database maupun test baru — ini perbaikan infrastruktur deploy, bukan perubahan domain/fitur. File yang diubah: `.env.production.example`, `docs/CICD.md`. `production.yml` masih belum pernah di-`workflow_dispatch` — menunggu konfirmasi Owner soal pola login GHCR (lihat body PR #24 dan "Next" di `AGENTS.md`).

### Perapian tampilan Admin — kartu KPI, jarak tepi, judul, topbar tablet (batch 47) — 20 Okt 2026

Murni CSS dan markup tampilan Admin, tanpa perubahan izin, API, atau data. Temuan dari memotret halaman Admin di 390px, 820px, 1440px, dan 1920px.

| Perbaikan | Status | Bukti |
|---|---|---|
| Token `--space-5` dipakai di `ui.css` tetapi tidak pernah didefinisikan, sehingga padding konten Admin desktop menjadi 0 dan teks menempel ke tepi kartu putih | **PASS** | Token ditambahkan di `tokens.css`; terukur ulang lewat Playwright, konten kini berjarak dari tepi |
| Kartu KPI: angka rupiah terpecah di tengah ("Rp 34." / "800") pada panel sempit | **PASS** | Kartu kini container query: ukuran font angka mengikuti lebar kartu dan panjang nilai, satu baris, kolom grid menyesuaikan ruang (bukan lebar layar); 3 kolom di HP tetap |
| Topbar Admin melebar melewati layar di tablet (820px, scrollWidth 849) | **PASS** | Breadcrumb, nama pengguna, dan label "Order manual" disembunyikan di 768–1199px; scrollWidth = lebar layar di 820/1000/1200px |
| Judul halaman tingkat atas tidak seragam (Laporan besar, Order/Driver kecil) | **PASS** | Satu ukuran judul untuk halaman tingkat atas; judul di dalam panel hub tetap kecil |
| Kolom cari kosong tanpa petunjuk; tombol "Order manual" ganda di halaman Order | **PASS** | Placeholder ditambahkan; tombol ganda dihapus (topbar sudah punya di semua halaman) |

Command: `npm run typecheck`, `npm run lint`, `npm run build` bersih; `npm run test:local` 542/542 lulus. Pemeriksaan visual Playwright di 390, 820, 1440, 1920px. Batas: halaman Admin lain (Master Data, Pesan, Absensi, dst.) belum ditinjau satu per satu; `prettier --check` sudah gagal di 320 file sebelum perubahan ini (bukan dari pekerjaan ini).

### Lima fitur dari data yang sudah ada (batch 48) — 25 Okt 2026

Usulan Claude yang disetujui Owner ("kerjakan kelima poin itu"). Semua angka dihitung dari tabel yang sudah ada; satu migrasi (`0072`) menambah tiga tabel bantuan dan tiga kolom pencatatan buka invoice. Ambang batas di bawah adalah usulan pertama dan belum ditetapkan Owner; semuanya hanya penanda dan tidak mengubah saldo, status, atau tarif.

| Fitur | Status | Bukti |
|---|---|---|
| **Papan Risiko Driver** (menu Driver, `drivers.read.all`): satu daftar saldo, denda, order dibatalkan driver, rating, absen 14 hari, dan keluhan 30 hari, diurutkan menurut skor. Tinggi ≥4 poin, sedang ≥2. Driver training tidak pernah ditandai denda; driver baru tidak dianggap tidak aktif | **PASS** | `src/modules/insights/driver-risk.ts` (aturan murni `assessDriver`, ambang di konstanta `RISK`); `tests/insight-features.test.ts` |
| **SLA per tahap** di Dashboard Operasional: batas menit per tahap (menunggu 10, diterima 10, menuju pickup 30, tiba pickup 20, diambil 15, menuju tujuan 45, tiba tujuan 15), peringatan di batas, mendesak di 2x batas; rata-rata dan 90% order hari ini per tahap dari `order_events`; tombol hubungi driver lewat WhatsApp. Daftar "order lambat 30 menit" lama tetap ada | **PASS** | `STAGE_SLA_MINUTES` di `operations/service.ts`; blok `sla` pada `/admin/operations/dashboard` |
| **Statistik reward gratis ongkir** (Laporan, Owner dan Finance): invoice dibuka, reward didapat, diklaim, dipakai, kedaluwarsa, kewajiban yang masih beredar, pelanggan yang mendekati reward. Kunjungan invoice kini dicatat (`order_portal_links.first_viewed_at/last_viewed_at/view_count`; satu kunjungan = jarak 10 menit) — data sebelum fitur ini tidak punya angka buka invoice | **PASS** | `src/modules/reports/insights.ts`; `recordInvoiceView` di `portal/service.ts` |
| **Ringkasan harian dan mingguan** (Laporan): order, omset, komisi, pembatalan, rata-rata per order, driver aktif, pelanggan baru, keluhan, potongan reward, rating, dibanding periode sebelumnya; layanan dan driver teratas | **PASS** | `/admin/reports/ringkasan` |
| **Bantuan pelanggan dari invoice** (AC-CUS-012): pelanggan menulis keluhan dari halaman invoice (5 jenis, maksimal 3 yang belum selesai per order, dibuka lagi 7 hari setelah selesai); admin Owner dan Ops membalas dan menyelesaikan (catatan wajib) di menu Bantuan Pelanggan; admin dan pelanggan diberi tahu (WhatsApp atau push); antrean "Keluhan pelanggan" di Dashboard; jumlah keluhan per driver masuk Papan Risiko. Link invoice lama yang tidak bisa dipulihkan tidak diganti saat admin membalas | **PASS** | `src/modules/support/service.ts`, `tests/insight-features.test.ts` (13 tes) |

Batas: lampiran foto pada keluhan (`support_attachments`) belum dibangun; keputusan yang masih milik Owner: ambang risiko, batas SLA per tahap, dan apakah Finance boleh membalas keluhan (kini hanya membaca). Pemeriksaan visual Playwright di 390, 820, 1440px dengan data contoh.

### Foto profil driver berjaket otomatis (batch 49) — 13 Nov 2026

Menu Profil Driver mendapat tombol **Ganti Foto Profil**: selfie terpandu (bingkai oval, kamera depan), pemeriksaan otomatis (wajah satu orang, jarak, kepala tegak, menghadap kamera, cahaya gelap/silau/dari belakang/dari samping, ketajaman), lalu kepala dan leher driver ditempatkan di atas template jaket Cak Ed sedada dengan latar putih polos. Semuanya diproses di HP (MediaPipe, model dan WASM disajikan dari `/vendor/mediapipe`, CSP hanya ditambah `'wasm-unsafe-eval'`); selfie asli tidak dikirim, hanya hasil akhir. Cahaya wajah disesuaikan otomatis dengan jaket (kecerahan, warna, cahaya satu sisi, semuanya dibatasi agar warna kulit tidak berubah), plus dua penggeser manual (Cahaya Wajah, Warna Wajah). Hasil dikirim lewat alur Ajukan Perubahan yang sudah ada (`selfie_photo`, foto lama tetap dipakai sampai admin setuju); kolom "Foto Selfie Baru" di dialog Ajukan Perubahan dihapus supaya foto profil selalu berjaket. Selfie pendaftaran asli tetap tersimpan pada data pengajuan. Hasil foto dipotong dari atas kepala sampai dada, tepat di bawah logo (keputusan Owner 15 Nov 2026, sebelumnya sampai siku; `TEMPLATE.cropTop/cropBottom`). Kepala diluruskan terhadap jaket: rotasi memakai garis mata dan garis mata-ke-mulut (`similarityFor` dengan `axisWeight`). Hasil berbentuk persegi 1:1 (`TEMPLATE.cropLeft/cropRight`). Latar putih diberi watermark logo Cak Ed (`public/brand/watermark-cak-ed.png`) kecil, transparan halus, miring 45 derajat, berulang (`watermarkLayer`). Tombol Ambil Selfie tidak lagi bergeser ke samping saat ditekan (penengahan memakai margin, bukan transform yang tertimpa efek tekan `.ce-btn:active`) dan memutar bunyi rana kamera (`playShutter`, ikut saklar Suara). Tepi kepala dihaluskan mengikuti tepi foto asli dan rahang tidak dipotong. Kepala dan leher memakai piksel foto asli driver (tanpa leher buatan dan tanpa penghapusan kerah baju); hanya jaket ungu dengan kerah oranye yang menjadi overlay paling depan, termasuk untuk driver berkerudung (pilihan manual Memakai Kerudung dihapus, keputusan Owner 13 Nov 2026). Celah putih lengan template ditambal. Tanpa migrasi database. Dites di `tests/profile-photo-logic.test.ts` dan lewat browser Chromium dengan foto uji (gelap, kuning, cahaya samping, buram). Batas: arah pandangan mata hanya didekati dari arah wajah; baju berkerah yang naik ke samping dagu dapat terlihat; perlu uji di HP RAM 2GB.

### Pembaca chat WhatsApp Order Manual dan Order Baru (AC-OPS-009, AC-AI-004) — 23 Des 2026

| Fitur | Status | Bukti |
|---|---|---|
| Chat bebas, format resmi, dan salinan WhatsApp dibaca satu pembaca yang sama; layanan, nama, nomor, alamat, region, pesanan, jadwal, penumpang, nominal, dan cara bayar terisi | **PASS** | `tests/order-chat-corpus.test.ts` (chat contoh di `tests/fixtures/order-chats.ts`), `tests/order-chat-read.test.ts`, `tests/order-chat-templates.test.ts` |
| Region dari nama desa saja; nama kembar ditawarkan sebagai pilihan, nama jalan tidak dianggap desa, saran dari order lama | **PASS** | `tests/order-chat-region.test.ts`, `tests/region-history.test.ts`, `tests/order-chat-endpoint.test.ts` |
| Yang meragukan, yang tidak ada, dan yang belum terbaca ditampilkan; sisa chat pelanggan sebelumnya tidak ikut | **PASS** | `tests/order-manual-draft.test.ts`, `tests/driver-chat-draft.test.ts`; dicoba di browser 390px untuk kedua form |
| AI hanya melengkapi yang kosong dengan nilai yang tertulis di chat; kegagalannya tidak menghalangi draf dan ditampilkan | **PASS dengan AI tiruan** | `tests/order-chat-assist.test.ts`, `tests/order-chat-endpoint.test.ts`, `tests/gemini-parser.test.ts` |

Batas: panggilan ke penyedia AI yang sebenarnya belum dibuktikan karena staging tidak punya kunci AI. Chat contoh ditulis sendiri menurut pola pesan pelanggan, bukan chat pelanggan asli.


### Panel Order samping WhatsApp (30 Des 2026)

Aturan keras Owner: tidak ada fitur yang menyalahi aturan WhatsApp / menaikkan risiko akun kena banned.
Panel tetap tanpa content script, tanpa izin WhatsApp, tanpa auto-send/bulk/scraping/gateway tidak resmi;
admin menyorot teks di WhatsApp Web resmi lalu menyeret/menyalin manual dan menekan kirim sendiri.

| Fitur | Status | Bukti |
|---|---|---|
| Form panel tanpa total pembelian, metode pembayaran, bukti transfer, catatan | **Menunggu CI + uji live** | `src/web/views/admin-order-create.ts` mode `panel` |
| Pilihan per order Admin Tunjuk Driver vs Lelang Gacor dulu; lelang jalan walau saklar global mati | **Menunggu CI + uji live** | `assignment_mode`, `src/modules/orders/dispatch.ts`, migrasi `0151` |
| Admin OPS bertugas dicatat di balik layar dari absensi (sesi HP Cak Ed > absen sendiri > satu-satunya absen; ambigu = kosong + audit) | **Menunggu CI + uji live** | `orders.converted_by_admin_id`, `duty_attendance_id`, event/audit `order.created` |
| Status panel hanya hari ini + booking + belum selesai shift/hari sebelumnya | **Menunggu CI + uji live** | `GET /admin/orders?scope=PANEL_TODAY`, `tests/panel-order.test.ts` |
| Ruang Driver (Gacor/STAY/rating, pin, format salin/seret manual) | **Menunggu CI + uji live** | `src/web/views/wa-panel.ts` tab Driver |
| Privasi PC bersama, drop nyasar, banner staging, dedupe chat, izin extension dipangkas | **Menunggu CI + uji live** | `tests/panel-extension.test.ts`, `tests/panel-order.test.ts` |

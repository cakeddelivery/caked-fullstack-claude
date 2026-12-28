# Order-parser evaluation logs (staging)

Owner UI: `https://staging-admin.caked.id/#/master?tab=order-parser` → Evaluasi per request (Owner).
API: `GET /api/v1/admin/settings/order-parser/logs?status=success&limit=50` (status also error, timeout, local, disabled; optional exact request_id; maximum limit 100).

Uses existing `ai_parser_logs` and its `matches.evaluation` JSONB. No schema migration. Owner access uses existing `masterdata.manage` plus existing OWNER role; no new role or grant. Unauthorized Driver/Merchant access remains denied. Existing legacy records remain readable with no invented telemetry.

Evaluation fields: feature, provider, pinned endpoint, exact requested_model, response_model if explicitly present, underlying_model only from explicit provider `underlying_model`, disclosure, execution, provider_called, success/error/timeout status, measured latency_ms, real prompt/completion/total usage or null. No request text, names, numbers, addresses, keys, or raw provider errors are stored. Customer/outlet match flags remain aggregate booleans/counts only. Provider identifiers accept bounded identifier characters, not arbitrary provider prose.

Admin Order Manual (`POST /api/v1/admin/orders/parse`) always reads the chat with the shared local reader (`src/shared/order-chat`) first; the AI only fills fields the reader left empty, and only with values that appear in the chat. `matches.read_by` records LOCAL, LOCAL_AI, LOCAL_AI_FAILED, or AI. An AI failure never blocks the draft: Admin sees "AI Tidak Menjawab". Phone numbers are masked before the text is sent to a provider.

Browser-local draft extraction does not make a server request and is not logged. Legacy server local-rules calls are logged as local/no provider. Disabled server parser calls are logged as disabled/no provider. Authentication, validation and rate-limit rejections before an authorized parser invocation are not provider evaluations. Logging database outages cannot guarantee persisted logs.

Retention: repository specifications defer audit retention to an approved policy; no approved duration or existing parser-pruning job was found. This change does NOT invent an automatic deletion policy. Read queries/UI are bounded (50 default, 100 maximum), but database retention remains the existing audit behavior and requires Owner policy. Do not claim bounded database retention.

## Cadangan AI lewat Groq

Sejak 23 Des 2026 cadangan AI bawaan server memakai `GROQ_API_KEY` (model `GROQ_MODEL`, bawaan `openai/gpt-oss-120b`); bila tidak ada, `GEMINI_API_KEY`. AI yang disetel Owner di Pengaturan > Parser Order tetap dipakai lebih dulu bila aktif. Kunci Groq hanya untuk membaca chat: penilaian foto hujan dan foto barang tetap memakai Gemini. Gemini menolak VPS saat ini ("User location is not supported").

Staging menutup semua alamat luar (`IPAddressDeny=any`), dan `api.groq.com` berada di belakang Cloudflare. Izinkan rentang Cloudflare sekali di VPS staging (production tidak tersentuh):

```bash
{ echo "[Service]"; curl -fsS https://www.cloudflare.com/ips-v4 https://www.cloudflare.com/ips-v6 | grep . | sed 's/^/IPAddressAllow=/'; } > /tmp/groq.conf \
  && sudo mkdir -p /etc/systemd/system/cak-ed-staging.service.d \
  && sudo cp /tmp/groq.conf /etc/systemd/system/cak-ed-staging.service.d/groq.conf \
  && sudo systemctl daemon-reload && sudo systemctl restart cak-ed-staging && echo SELESAI
```

## Staging verification

- Targeted isolated `.env.test` suite covers local/disabled/provider success/error/timeout, explicit disclosure, invalid output, privacy and Owner/Driver/Merchant access.
- Synthetic bold WhatsApp layout, canonical destination edited/cleared protection, pickup name + landmark (no invented street), and select/button synchronization are exercised by the synthetic DOM harness.
- Safe readback evidence: `/home/ubuntu/.hermes/cache/scratch/cak-ed-parser-regression/evaluation-readback.json`.
- Real request `req_e4df268fea71ca9287859ecd`, log `4685affd-4750-4a58-b3b0-e4852a132ce8`: success, requested/response combo `combo:ai-parser-form`, underlying null/not_disclosed, 548 prompt + 120 completion = 668 total real tokens, 3118 ms.
- A first real synthetic request returned BAD_OUTPUT and was also logged: request `req_1e6f3de6ce2aff9eb54b68f0`, log `49cad0a8-237e-4583-97f7-bbf1d07f81ab`. No raw output/error text stored.
- Failure simulation uses a fake fetcher (no paid bad call). Its staging evidence rows explicitly mark `verification_simulated: true`, `execution: simulated`, `provider_called: false` after exact DB readback correction.
- Temporary staging sessions/devices are revoked and verified after each probe. Messaging/push senders and all staging scheduled jobs stay disabled.

## Deployment and rollback

Only allowlisted source/test files, corresponding compiled source JS/maps, and changed built public assets were synchronized to `/home/ubuntu/cak-ed-staging/app`. Unrelated Google-login/merchant-application test edits excluded. Production app/repository/DB not changed.

Initial backup: `/home/ubuntu/cak-ed-staging/backups/parser-evaluation-20261014T110606Z/manifest.json` (28 files). Follow-up cleanup backup: `/home/ubuntu/cak-ed-staging/backups/parser-evaluation-20261014T111134Z/manifest.json` (4 files). Manifests contain before/after SHA-256 per exact target. To roll back fully, restore the follow-up first, then initial backup entries, remove only entries whose before hash is null, verify before hashes, and restart only `cak-ed-staging.service`. Preserve `staging-server.mjs`, `staging.env`, database and messaging/job protections.

Full suite currently has two unresolved assertions in `tests/weekly-attendance.test.ts` (free OFF BID day and four attendance fees). No clean baseline was established; do not label these pre-existing or declare the full suite green.

## Foto nota: OCR di HP, Groq sebagai cadangan

Sejak 28 Des 2026 popup Pesanan Diambil (Ed Food, Ed Shop, Ed Send) membaca total, jumlah, dan jenis item dari Foto Nota (`src/shared/nota-total.ts`). Jumlah hanya diisi bila harga item-itemnya pas dengan total atau subtotal. Pembaca utamanya OCR di HP driver (`public/vendor/tesseract`, tanpa kuota). Hanya bila HP tidak menemukan total, fotonya dikirim ke `POST /api/v1/driver/orders/:order_id/nota-read`, yang memakai `GROQ_API_KEY` yang sama dengan model gambar `GROQ_VISION_MODEL` (bawaan `qwen/qwen3.8-27b`). Tanpa kunci atau bila jatahnya habis, driver mengetik sendiri. Izin alamat Groq di staging sama dengan cadangan chat di atas.

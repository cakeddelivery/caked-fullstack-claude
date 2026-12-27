-- Tanda tangan QR pada laporan klaim Mitra RS (Cak Ed, 27 Des 2026). Satu dokumen mewakili isi laporan yang diterbitkan (digest);
-- tiap pejabat (Admin Keuangan, Owner) punya kode acak sendiri yang dibaca halaman verifikasi publik /verifikasi/klaim/<kode>.
CREATE TABLE "partner_claim_documents" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "partner_id" uuid NOT NULL REFERENCES "partners"("id"),
  "period_from" date NOT NULL,
  "period_to" date NOT NULL,
  "invoice_number" text NOT NULL DEFAULT '',
  "digest" text NOT NULL,
  "order_count" integer NOT NULL,
  "total_amount" integer NOT NULL,
  "issued_by_name" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX "partner_claim_documents_content_unique" ON "partner_claim_documents" ("partner_id", "period_from", "period_to", "digest");
--> statement-breakpoint
CREATE TABLE "partner_claim_signatures" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "document_id" uuid NOT NULL REFERENCES "partner_claim_documents"("id"),
  "role" text NOT NULL,
  "code" text NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "signer_name" text NOT NULL,
  "signed_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "partner_claim_signatures_role_check" CHECK ("role" IN ('FINANCE_ADMIN', 'OWNER'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "partner_claim_signatures_role_unique" ON "partner_claim_signatures" ("document_id", "role");
--> statement-breakpoint
CREATE UNIQUE INDEX "partner_claim_signatures_code_unique" ON "partner_claim_signatures" ("code");

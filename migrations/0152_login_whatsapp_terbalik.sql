-- Login WhatsApp terbalik (Cak Ed, 1 Jan 2027): pelanggan dan merchant mengirim kode ke nomor Cak Ed, bukan sebaliknya.
-- Kode dan rahasia browser hanya disimpan sebagai hash. Data pendaftaran dikosongkan begitu dipakai dan ikut terhapus oleh pembersihan harian.
CREATE TABLE IF NOT EXISTS "wa_login_challenges" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "portal" text NOT NULL,
  "whatsapp_number" text NOT NULL,
  "code_hash" text NOT NULL,
  "browser_hash" text NOT NULL,
  "ip_hash" text NOT NULL,
  "signup" jsonb,
  "issue" text,
  "rejected_count" integer DEFAULT 0 NOT NULL,
  "issued_at" timestamp with time zone DEFAULT now() NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "opened_at" timestamp with time zone,
  "verified_at" timestamp with time zone,
  "consumed_at" timestamp with time zone,
  CONSTRAINT "wa_login_portal_valid" CHECK ("portal" in ('app', 'merchant')),
  CONSTRAINT "wa_login_issue_valid" CHECK ("issue" is null or "issue" in ('OTHER_NUMBER', 'TEXT_CHANGED')),
  CONSTRAINT "wa_login_rejected_bounds" CHECK ("rejected_count" between 0 and 5)
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "wa_login_code_unique" ON "wa_login_challenges" ("code_hash");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "wa_login_issued_index" ON "wa_login_challenges" ("issued_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "wa_login_ip_issued_index" ON "wa_login_challenges" ("ip_hash", "issued_at");

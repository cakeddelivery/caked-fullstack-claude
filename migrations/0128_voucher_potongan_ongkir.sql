-- Voucher Potongan Ongkir (Cak Ed, 20 Des 2026): batch voucher buatan Owner/Finance. Jenis PERSONAL = satu kode 6 karakter per orang (kartu fisik, JPG WhatsApp, link pribadi);
-- jenis PUBLIC = satu kode promo untuk banyak orang (kuota, 1 kali per akun). Voucher yang disimpan pelanggan menjadi baris `rewards` berstatus CLAIMED (aturan VOUCHER_ONGKIR),
-- sehingga dipotongkan otomatis ke ongkir pesanan berikutnya lewat alur reward yang sudah ada.
CREATE TABLE "voucher_batches" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "kind" text NOT NULL,
  "amount" integer NOT NULL,
  "validity_days" integer,
  "valid_until" timestamp with time zone,
  "claim_until" timestamp with time zone,
  "service_codes" text[],
  "quota" integer NOT NULL,
  "public_code" text,
  "audience" text DEFAULT 'ALL' NOT NULL,
  "status" text DEFAULT 'ACTIVE' NOT NULL,
  "total_cap_amount" integer NOT NULL,
  "created_by" uuid NOT NULL,
  "decided_by" uuid,
  "decided_at" timestamp with time zone,
  "decision_note" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "voucher_batches_kind_valid" CHECK ("kind" in ('PERSONAL', 'PUBLIC')),
  CONSTRAINT "voucher_batches_status_valid" CHECK ("status" in ('PENDING_APPROVAL', 'ACTIVE', 'DISABLED', 'REJECTED')),
  CONSTRAINT "voucher_batches_audience_valid" CHECK ("audience" in ('ALL', 'NEW_CUSTOMER')),
  CONSTRAINT "voucher_batches_amount_valid" CHECK ("amount" >= 1000 AND "amount" <= 1000000),
  CONSTRAINT "voucher_batches_quota_valid" CHECK ("quota" >= 1 AND "quota" <= 5000),
  CONSTRAINT "voucher_batches_validity_valid" CHECK (("validity_days" IS NOT NULL AND "validity_days" >= 1) OR "valid_until" IS NOT NULL),
  CONSTRAINT "voucher_batches_public_code_valid" CHECK (("kind" = 'PUBLIC' AND "public_code" IS NOT NULL) OR ("kind" = 'PERSONAL' AND "public_code" IS NULL))
);--> statement-breakpoint
ALTER TABLE "voucher_batches" ADD CONSTRAINT "voucher_batches_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voucher_batches" ADD CONSTRAINT "voucher_batches_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "voucher_batches_public_code_unique" ON "voucher_batches" USING btree (upper("public_code")) WHERE "public_code" IS NOT NULL;--> statement-breakpoint
CREATE TABLE "vouchers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "batch_id" uuid NOT NULL,
  "code" text,
  "recipient_name" text,
  "recipient_whatsapp" text,
  "status" text DEFAULT 'AVAILABLE' NOT NULL,
  "claimed_by" uuid,
  "claimed_at" timestamp with time zone,
  "reward_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "vouchers_status_valid" CHECK ("status" in ('AVAILABLE', 'CLAIMED', 'DISABLED'))
);--> statement-breakpoint
ALTER TABLE "vouchers" ADD CONSTRAINT "vouchers_batch_id_voucher_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."voucher_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vouchers" ADD CONSTRAINT "vouchers_claimed_by_customers_id_fk" FOREIGN KEY ("claimed_by") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vouchers" ADD CONSTRAINT "vouchers_reward_id_rewards_id_fk" FOREIGN KEY ("reward_id") REFERENCES "public"."rewards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "vouchers_code_unique" ON "vouchers" USING btree ("code") WHERE "code" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "vouchers_batch_status_index" ON "vouchers" USING btree ("batch_id", "status");--> statement-breakpoint
CREATE INDEX "vouchers_claimed_by_index" ON "vouchers" USING btree ("claimed_by");--> statement-breakpoint
INSERT INTO "reward_rules" ("code", "name", "min_orders", "window_days", "reward_percent", "round_to", "status", "created_at", "updated_at")
SELECT 'VOUCHER_ONGKIR', 'Voucher Potongan Ongkir (Kode)', 1, 30, 0, 1000, 'INACTIVE', now(), now()
WHERE NOT EXISTS (SELECT 1 FROM "reward_rules" WHERE "code" = 'VOUCHER_ONGKIR');--> statement-breakpoint
INSERT INTO "permissions" ("code", "resource", "action", "scope") VALUES ('vouchers.manage', 'vouchers', 'manage', 'GLOBAL') ON CONFLICT ("code") DO NOTHING;--> statement-breakpoint
INSERT INTO "permissions" ("code", "resource", "action", "scope") VALUES ('vouchers.approve', 'vouchers', 'approve', 'GLOBAL') ON CONFLICT ("code") DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id" FROM "roles" r CROSS JOIN "permissions" p WHERE r."code" IN ('OWNER', 'FINANCE_ADMIN') AND p."code" = 'vouchers.manage' ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id" FROM "roles" r CROSS JOIN "permissions" p WHERE r."code" = 'OWNER' AND p."code" = 'vouchers.approve' ON CONFLICT DO NOTHING;

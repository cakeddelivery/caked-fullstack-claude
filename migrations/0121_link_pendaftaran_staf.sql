-- Link pendaftaran staf permanen (Cak Ed, 14 Des 2026): satu link tetap per peran (Admin OPS, HRD, Admin Keuangan) di panel Owner;
-- pendaftar masuk sebagai pelamar PENDING dan baru jadi akun setelah Owner menyetujui.
CREATE TABLE "staff_invite_links" (
	"role_code" text PRIMARY KEY NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"rotated_at" timestamp with time zone,
	CONSTRAINT "staff_invite_links_role_valid" CHECK ("staff_invite_links"."role_code" in ('OPS_ADMIN', 'HRD', 'FINANCE_ADMIN')),
	CONSTRAINT "staff_invite_links_token_unique" UNIQUE("token")
);--> statement-breakpoint
CREATE TABLE "staff_applications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"role_code" text NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"display_name" text NOT NULL,
	"whatsapp_number" text NOT NULL,
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"review_note" text,
	"user_id" uuid,
	CONSTRAINT "staff_applications_role_valid" CHECK ("staff_applications"."role_code" in ('OPS_ADMIN', 'HRD', 'FINANCE_ADMIN')),
	CONSTRAINT "staff_applications_status_valid" CHECK ("staff_applications"."status" in ('PENDING', 'APPROVED', 'REJECTED'))
);--> statement-breakpoint
ALTER TABLE "staff_applications" ADD CONSTRAINT "staff_applications_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_applications" ADD CONSTRAINT "staff_applications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "staff_applications_pending_phone" ON "staff_applications" USING btree ("whatsapp_number") WHERE "staff_applications"."status" = 'PENDING';--> statement-breakpoint
CREATE UNIQUE INDEX "staff_applications_pending_email" ON "staff_applications" USING btree (lower("email")) WHERE "staff_applications"."status" = 'PENDING';--> statement-breakpoint
CREATE INDEX "staff_applications_status_idx" ON "staff_applications" USING btree ("status","submitted_at");

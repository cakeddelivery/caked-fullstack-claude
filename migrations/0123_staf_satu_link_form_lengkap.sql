-- Revisi link pendaftaran staf (Cak Ed, 14 Des 2026): satu link untuk semua; pelamar memilih Jabatan sendiri, Owner memverifikasi dan boleh mengubah jabatan,
-- dan formulir dilengkapi alamat, tempat tanggal lahir, NIK, foto SIM, dan masa berlaku SIM.
ALTER TABLE "staff_invite_links" DROP CONSTRAINT "staff_invite_links_role_valid";--> statement-breakpoint
DELETE FROM "staff_invite_links";--> statement-breakpoint
ALTER TABLE "staff_invite_links" ADD CONSTRAINT "staff_invite_links_role_valid" CHECK ("staff_invite_links"."role_code" = 'STAFF');--> statement-breakpoint
ALTER TABLE "staff_applications" ADD COLUMN "address_text" text;--> statement-breakpoint
ALTER TABLE "staff_applications" ADD COLUMN "birth_place" text;--> statement-breakpoint
ALTER TABLE "staff_applications" ADD COLUMN "birth_date" text;--> statement-breakpoint
ALTER TABLE "staff_applications" ADD COLUMN "nik" text;--> statement-breakpoint
ALTER TABLE "staff_applications" ADD COLUMN "sim_asset_id" uuid;--> statement-breakpoint
ALTER TABLE "staff_applications" ADD COLUMN "sim_expires_on" text;--> statement-breakpoint
ALTER TABLE "staff_applications" ADD CONSTRAINT "staff_applications_sim_asset_id_file_assets_id_fk" FOREIGN KEY ("sim_asset_id") REFERENCES "public"."file_assets"("id") ON DELETE no action ON UPDATE no action;

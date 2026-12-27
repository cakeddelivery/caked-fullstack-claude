-- Absen staf hanya di kantor (Cak Ed, 27 Des 2026): posisi saat tombol ditekan dan jaraknya dari titik kantor.
-- Kosong untuk absen lama, untuk Owner, dan selama Lokasi Kantor belum diatur.
ALTER TABLE "staff_attendance" ADD COLUMN "latitude" double precision;--> statement-breakpoint
ALTER TABLE "staff_attendance" ADD COLUMN "longitude" double precision;--> statement-breakpoint
ALTER TABLE "staff_attendance" ADD COLUMN "accuracy_m" integer;--> statement-breakpoint
ALTER TABLE "staff_attendance" ADD COLUMN "distance_m" integer;

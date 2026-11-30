-- Akun Uji Coba (Cak Ed, 30 Nov 2026): driver yang dipakai Owner/Admin/HRD untuk uji coba order dilewatkan dari Validasi Region.
ALTER TABLE "drivers" ADD COLUMN IF NOT EXISTS "region_check_exempt" boolean DEFAULT false NOT NULL;

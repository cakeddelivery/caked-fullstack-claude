-- GPS HP dimatikan setelah ON BID (Cak Ed, 22 Des 2026): selama kolom ini terisi driver tidak mendapat dan tidak bisa membuat order baru.
-- Kosong lagi begitu aplikasi driver mengirim posisi atau driver OFF BID.
ALTER TABLE "drivers" ADD COLUMN "gps_off_at" timestamp with time zone;

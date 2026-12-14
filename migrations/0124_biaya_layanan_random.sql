-- Ed-Random: "Fee Khusus" diganti nama menjadi "Biaya Layanan" (Cak Ed, 14 Des 2026). Hanya nama bawaan yang diubah; nama buatan Admin tetap.
UPDATE "additional_charges" SET "name" = 'Biaya Layanan (Ed-Random)', "updated_at" = now() WHERE "code" = 'SPECIAL_FEE' AND "name" = 'Fee Khusus (Ed-Random)';

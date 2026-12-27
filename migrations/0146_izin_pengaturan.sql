-- Menu Pengaturan (Cak Ed, 27 Des 2026): Admin OPS tidak membuka pengaturan umum, HRD tidak membuka Tampilan Dan Sistem.
-- Master Mitra (mitra, tujuan, ongkir) dan hadiah Game Balap juga hanya diubah Owner dan HRD.
-- Izin didaftarkan langsung di sini karena staging tidak menjalankan seed. Tidak ada izin lama yang dicabut.
INSERT INTO "permissions" ("code", "resource", "action", "scope") VALUES
  ('settings.tariff.read', 'settings.tariff', 'read', 'GLOBAL'),
  ('settings.system.read', 'settings.system', 'read', 'GLOBAL'),
  ('partners.tariff.manage', 'partners.tariff', 'manage', 'GLOBAL'),
  ('game.config.manage', 'game.config', 'manage', 'GLOBAL') ON CONFLICT ("code") DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id" FROM "roles" r CROSS JOIN "permissions" p
WHERE (r."code" IN ('OWNER', 'FINANCE_ADMIN') AND p."code" IN ('settings.tariff.read', 'settings.system.read'))
   OR (r."code" IN ('OWNER', 'HRD') AND p."code" IN ('settings.tariff.read', 'partners.tariff.manage', 'game.config.manage')) ON CONFLICT DO NOTHING;

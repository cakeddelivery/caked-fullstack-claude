-- Game Balap (izin game.manage) hanya dibuat oleh seed, sedangkan staging tidak menjalankan seed, jadi halamannya ditolak untuk semua peran.
-- Hanya menambah yang belum ada: production, yang menjalankan seed tiap deploy, tidak berubah.
INSERT INTO "permissions" ("code", "resource", "action", "scope") VALUES ('game.manage', 'game', 'manage', 'GLOBAL') ON CONFLICT ("code") DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id" FROM "roles" r CROSS JOIN "permissions" p WHERE r."code" IN ('OWNER', 'HRD', 'OPS_ADMIN') AND p."code" = 'game.manage' ON CONFLICT DO NOTHING;

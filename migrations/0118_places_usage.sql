-- Saran alamat Google (Cak Ed, 8 Des 2026): monthly usage per key and SKU, so the Owner sees the quota and the server switches key or provider before it is used up.
CREATE TABLE "places_usage" (
  "key_hash" text NOT NULL,
  "period" text NOT NULL,
  "sku" text NOT NULL,
  "count" integer DEFAULT 0 NOT NULL,
  CONSTRAINT "places_usage_pk" PRIMARY KEY("key_hash","period","sku")
);

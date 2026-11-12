ALTER TABLE "operating_expenses" ADD COLUMN "accrual_date" text;--> statement-breakpoint
UPDATE "operating_expenses" SET "accrual_date" = to_char((to_date(substring("description" from 'periode ([0-9]{4}-[0-9]{2})') || '-01', 'YYYY-MM-DD') + interval '1 month - 1 day')::date, 'YYYY-MM-DD') WHERE "category" = 'Gaji' AND "description" ~ 'periode [0-9]{4}-[0-9]{2}';

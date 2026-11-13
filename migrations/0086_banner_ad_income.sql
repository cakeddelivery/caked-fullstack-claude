ALTER TABLE "other_incomes" DROP CONSTRAINT "other_incomes_kind_valid";--> statement-breakpoint
ALTER TABLE "other_incomes" ADD COLUMN "banner_submission_id" uuid;--> statement-breakpoint
ALTER TABLE "other_incomes" ADD CONSTRAINT "other_incomes_banner_submission_id_unique" UNIQUE("banner_submission_id");--> statement-breakpoint
ALTER TABLE "other_incomes" ADD CONSTRAINT "other_incomes_kind_valid" CHECK ("other_incomes"."kind" in ('MODAL', 'BUNGA_BANK', 'LAIN', 'IKLAN_BANNER'));

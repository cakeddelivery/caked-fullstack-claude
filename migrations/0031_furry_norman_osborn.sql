CREATE TABLE "merchant_product_option_choices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"option_group_id" uuid NOT NULL,
	"name" text NOT NULL,
	"price_delta" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "merchant_product_option_choices_status_valid" CHECK ("merchant_product_option_choices"."status" in ('ACTIVE', 'INACTIVE')),
	CONSTRAINT "merchant_product_option_choices_delta_valid" CHECK ("merchant_product_option_choices"."price_delta" >= 0)
);
--> statement-breakpoint
CREATE TABLE "merchant_product_option_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_product_id" uuid NOT NULL,
	"name" text NOT NULL,
	"selection_type" text NOT NULL,
	"required" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "merchant_product_option_groups_selection_type_valid" CHECK ("merchant_product_option_groups"."selection_type" in ('SINGLE', 'MULTIPLE'))
);
--> statement-breakpoint
ALTER TABLE "merchant_product_option_choices" ADD CONSTRAINT "merchant_product_option_choices_option_group_id_merchant_product_option_groups_id_fk" FOREIGN KEY ("option_group_id") REFERENCES "public"."merchant_product_option_groups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_product_option_groups" ADD CONSTRAINT "merchant_product_option_groups_merchant_product_id_merchant_products_id_fk" FOREIGN KEY ("merchant_product_id") REFERENCES "public"."merchant_products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "merchant_product_option_choices_group_index" ON "merchant_product_option_choices" USING btree ("option_group_id");--> statement-breakpoint
CREATE INDEX "merchant_product_option_groups_product_index" ON "merchant_product_option_groups" USING btree ("merchant_product_id");
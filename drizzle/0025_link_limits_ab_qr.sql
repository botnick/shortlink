DROP INDEX "click_rollups_dims_idx";--> statement-breakpoint
ALTER TABLE "click_rollups" ADD COLUMN "source" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "click_rollups" ADD COLUMN "variant" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "clicks" ADD COLUMN "source" text;--> statement-breakpoint
ALTER TABLE "clicks" ADD COLUMN "variant" text;--> statement-breakpoint
ALTER TABLE "links" ADD COLUMN "variants" jsonb;--> statement-breakpoint
ALTER TABLE "links" ADD COLUMN "starts_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "links" ADD COLUMN "max_clicks" integer;--> statement-breakpoint
ALTER TABLE "links" ADD COLUMN "fallback_url" text;--> statement-breakpoint
CREATE UNIQUE INDEX "click_rollups_dims_idx" ON "click_rollups" USING btree ("link_id","bucket","country","referrer_domain","browser","os","device_type","is_bot","source","variant");